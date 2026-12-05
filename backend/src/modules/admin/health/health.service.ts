import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createConnection } from 'net';
import { PrismaService } from '../../../database/prisma.service';
import { QueueService } from '../../downloads/queue/queue.service';
import { StorageService } from '../../storage/storage.service';
import { MailService } from '../mail/mail.service';
import { SettingsService } from '../settings/settings.service';
import type {
  AdminHealthCheck,
  AdminHealthCheckId,
  AdminHealthReasonCode,
  AdminHealthResponse,
  AdminHealthStatus,
} from './health.dto';

const maximumCompletedReconcileAgeMs = 7 * 24 * 60 * 60 * 1000;
const optionalHealthCheckIds = new Set<AdminHealthCheckId>([
  'mail',
  'queue',
  'reconcile',
]);

type CheckOutcome = {
  status: AdminHealthStatus;
  reason: string | null;
  reasonCode?: AdminHealthReasonCode | null;
};

@Injectable()
export class HealthService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queue: QueueService,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
  ) {}

  async getHealth() {
    const databaseReachable = await this.checkDatabaseReachable();
    const storageConfigured = await this.storage.configured();
    const ok = databaseReachable && storageConfigured;

    return {
      status: ok ? 'ok' : 'degraded',
      service: 'icedr-api',
    };
  }

  async getAdminHealth(): Promise<AdminHealthResponse> {
    const checks = await Promise.all([
      this.runCheck('application', '/admin/status', () =>
        Promise.resolve({ status: 'ok', reason: null, reasonCode: null }),
      ),
      this.runCheck(
        'database',
        '/admin/status',
        async () => {
          await this.prisma.$queryRaw`select 1`;
          return { status: 'ok', reason: null, reasonCode: null };
        },
        'Database connection failed',
        'DATABASE_CONNECTION_FAILED',
      ),
      this.runCheck(
        'storage',
        '/admin/system/storage',
        () => this.checkStorage(),
        'Storage profile check failed',
        'STORAGE_PROFILE_CHECK_FAILED',
      ),
      this.runCheck(
        'mail',
        '/admin/system/platform#mail',
        () => this.checkMail(),
        'Mail configuration check failed',
        'MAIL_CHECK_FAILED',
      ),
      this.runCheck(
        'queue',
        '/admin/status',
        () => this.checkQueue(),
        'Queue connection failed',
        'QUEUE_CHECK_FAILED',
      ),
      this.runCheck(
        'reconcile',
        '/admin/system/lifecycle#reconcile',
        () => this.checkReconcile(),
        'Reconciliation status check failed',
        'RECONCILE_CHECK_FAILED',
      ),
    ]);
    return {
      status: this.aggregateStatus(checks),
      checkedAt: new Date().toISOString(),
      checks,
    };
  }

  private async checkDatabaseReachable() {
    try {
      await this.prisma.$queryRaw`select 1`;
      return true;
    } catch {
      return false;
    }
  }

  private async checkStorage(): Promise<CheckOutcome> {
    if (typeof this.storage.listPolicies === 'function') {
      try {
        const list = await this.storage.listPolicies();
        const activePolicies = list.policies.filter(
          (item) => item.enabled && item.configured,
        );
        if (activePolicies.length === 0) {
          return {
            status: 'error',
            reason: 'No active storage policy is configured',
            reasonCode: 'STORAGE_NOT_CONFIGURED',
          };
        }
        const defaultPolicy =
          activePolicies.find((item) => item.isDefault) ?? activePolicies[0];
        if (defaultPolicy && typeof this.storage.testPolicy === 'function') {
          await this.storage.testPolicy({ policyId: defaultPolicy.id });
        }
        return { status: 'ok', reason: null, reasonCode: null };
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.includes('Storage policies service is unavailable')
        ) {
          // Fall through to legacy check in isolated unit tests
        } else {
          throw error;
        }
      }
    }
    const [configured, settings] = await Promise.all([
      this.storage.configured(),
      this.storage.getSettings(),
    ]);
    if (!configured) {
      return {
        status: 'error',
        reason: 'Storage is not configured',
        reasonCode: 'STORAGE_NOT_CONFIGURED',
      };
    }
    if (settings.storageProvider === 'object') {
      await this.storage.testSettings({});
      return { status: 'ok', reason: null, reasonCode: null };
    }
    if (settings.storageProvider === 'hybrid') {
      await this.storage.testSettings({});
      if (typeof this.storage.checkLocalWritable === 'function') {
        await this.storage.checkLocalWritable();
      }
      if (!settings.physicalCapacityKnown) {
        return {
          status: 'warning',
          reason:
            settings.physicalCapacityReason ??
            'Local storage capacity could not be determined',
          reasonCode: 'STORAGE_CAPACITY_UNKNOWN',
        };
      }
      return { status: 'ok', reason: null, reasonCode: null };
    }
    if (
      settings.storageProvider === 'local' &&
      typeof this.storage.checkLocalWritable === 'function'
    ) {
      await this.storage.checkLocalWritable();
    }
    if (
      settings.storageProvider === 'local' &&
      !settings.physicalCapacityKnown
    ) {
      return {
        status: 'warning',
        reason:
          settings.physicalCapacityReason ??
          'Local storage capacity could not be determined',
        reasonCode: 'STORAGE_CAPACITY_UNKNOWN',
      };
    }
    return { status: 'ok', reason: null, reasonCode: null };
  }

  private async checkMail(): Promise<CheckOutcome> {
    const mail = this.settings.toMailResponse(
      await this.settings.getMailSettings(),
    );
    if (!mail.enabled) {
      return {
        status: 'unknown',
        reason: 'Mail delivery is disabled',
        reasonCode: 'MAIL_DISABLED',
      };
    }
    if (!mail.configured) {
      return {
        status: 'warning',
        reason: 'Mail settings are incomplete',
        reasonCode: 'MAIL_INCOMPLETE',
      };
    }
    if (!mail.verifiedAt) {
      return {
        status: 'warning',
        reason: 'Mail settings have not been verified',
        reasonCode: 'MAIL_UNVERIFIED',
      };
    }
    await this.mail.verifyCurrentTransport();
    return { status: 'ok', reason: null, reasonCode: null };
  }

  private async checkQueue(): Promise<CheckOutcome> {
    const profile = this.queue.getProfile();
    if (!profile.configured) {
      return {
        status: 'unknown',
        reason: 'Queue is not configured',
        reasonCode: 'QUEUE_NOT_CONFIGURED',
      };
    }
    const host = this.config.get<string>('redis.host')?.trim();
    const port = Number(this.config.get<number>('redis.port'));
    const username = this.config.get<string>('redis.user')?.trim() || null;
    const password = this.config.get<string>('redis.password')?.trim() || null;
    if (!host || !Number.isInteger(port) || port < 1 || port > 65_535) {
      return {
        status: 'warning',
        reason: 'Queue endpoint is incomplete',
        reasonCode: 'QUEUE_INCOMPLETE',
      };
    }
    await this.pingRedis(host, port, password, username);
    return { status: 'ok', reason: null, reasonCode: null };
  }

  private async checkReconcile(): Promise<CheckOutcome> {
    const task = await this.prisma.blobReconcileTask.findFirst({
      orderBy: { startedAt: 'desc' },
      select: {
        id: true,
        status: true,
        failureCode: true,
        startedAt: true,
        finishedAt: true,
      },
    });
    if (!task) {
      return {
        status: 'unknown',
        reason: 'No reconciliation task has been run',
        reasonCode: 'RECONCILE_NEVER_RUN',
      };
    }
    if (task.status === 'failed') {
      return {
        status: 'error',
        reason: task.failureCode
          ? `Last reconciliation failed (${task.failureCode})`
          : 'Last reconciliation failed',
        reasonCode: 'RECONCILE_FAILED',
      };
    }
    if (task.status === 'running') {
      return {
        status: 'warning',
        reason: 'Reconciliation is running',
        reasonCode: 'RECONCILE_RUNNING',
      };
    }
    if (task.status === 'completed') {
      const completedAt = task.finishedAt ?? task.startedAt;
      if (
        !Number.isFinite(completedAt.getTime()) ||
        Date.now() - completedAt.getTime() > maximumCompletedReconcileAgeMs
      ) {
        return {
          status: 'warning',
          reason: 'Last reconciliation is older than seven days',
          reasonCode: 'RECONCILE_STALE',
        };
      }
      return { status: 'ok', reason: null, reasonCode: null };
    }
    return {
      status: 'unknown',
      reason: 'Reconciliation returned an unknown status',
      reasonCode: 'RECONCILE_UNKNOWN',
    };
  }

  private pingRedis(
    host: string,
    port: number,
    password: string | null,
    username: string | null = null,
  ) {
    return new Promise<void>((resolve, reject) => {
      const socket = createConnection({ host, port });
      let buffer = '';
      let awaitingAuth = Boolean(password);
      const encodeResp = (args: string[]) =>
        `*${args.length}\r\n${args
          .map((arg) => `$${Buffer.byteLength(arg, 'utf8')}\r\n${arg}\r\n`)
          .join('')}`;
      const finish = (error?: Error) => {
        clearTimeout(timer);
        socket.removeAllListeners();
        if (error) {
          socket.destroy();
          reject(error);
        } else {
          socket.end();
          resolve();
        }
      };
      const timer = setTimeout(() => {
        finish(new Error('Queue ping timed out'));
      }, 1_500);

      socket.once('connect', () => {
        if (password && username) {
          socket.write(encodeResp(['AUTH', username, password]));
        } else if (password) {
          socket.write(encodeResp(['AUTH', password]));
        } else {
          socket.write(encodeResp(['PING']));
        }
      });
      socket.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        const lineEnd = buffer.indexOf('\r\n');
        if (lineEnd === -1) return;
        const line = buffer.slice(0, lineEnd);
        buffer = buffer.slice(lineEnd + 2);
        if (line.startsWith('-')) {
          finish(new Error('Queue server rejected health check'));
          return;
        }
        if (awaitingAuth) {
          if (!line.startsWith('+OK')) {
            finish(new Error('Queue authentication failed'));
            return;
          }
          awaitingAuth = false;
          socket.write(encodeResp(['PING']));
          return;
        }
        if (line === '+PONG') {
          finish();
        } else {
          finish(new Error('Unexpected queue ping response'));
        }
      });
      socket.once('error', (error) => {
        finish(error);
      });
      socket.once('end', () => {
        finish(new Error('Queue connection closed before PONG'));
      });
    });
  }

  private async runCheck(
    id: AdminHealthCheckId,
    settingsPath: string | null,
    check: () => Promise<CheckOutcome>,
    failureReason = 'Health check failed',
    failureReasonCode: AdminHealthReasonCode = 'CHECK_FAILED',
  ): Promise<AdminHealthCheck> {
    const startedAt = Date.now();
    try {
      const outcome = await check();
      return {
        id,
        ...outcome,
        reasonCode: outcome.reasonCode ?? null,
        checkedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        settingsPath,
      };
    } catch {
      return {
        id,
        status: 'error',
        checkedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        reason: failureReason,
        reasonCode: failureReasonCode,
        settingsPath,
      };
    }
  }

  private aggregateStatus(checks: AdminHealthCheck[]): AdminHealthStatus {
    if (checks.some((check) => check.status === 'error')) return 'error';
    if (checks.some((check) => check.status === 'warning')) return 'warning';
    if (checks.every((check) => check.status === 'unknown')) return 'unknown';
    if (
      checks.some(
        (check) =>
          check.status === 'unknown' && !optionalHealthCheckIds.has(check.id),
      )
    ) {
      return 'warning';
    }
    return 'ok';
  }
}
