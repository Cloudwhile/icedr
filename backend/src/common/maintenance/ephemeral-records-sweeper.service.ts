import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const INITIAL_SWEEP_DELAY_MS = 2 * 60 * 1000;
const RATE_LIMIT_RETENTION_MS = 24 * 60 * 60 * 1000;
const STALE_RUNNING_TRANSFER_MS = 5 * 60 * 1000;

@Injectable()
export class EphemeralRecordsSweeperService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(EphemeralRecordsSweeperService.name);
  private initialTimer: ReturnType<typeof setTimeout> | null = null;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (
      process.env.NODE_ENV === 'test' ||
      Boolean(process.env.JEST_WORKER_ID)
    ) {
      return;
    }
    this.initialTimer = setTimeout(() => {
      this.initialTimer = null;
      void this.sweepOnce();
    }, INITIAL_SWEEP_DELAY_MS);
    this.initialTimer.unref();

    this.intervalTimer = setInterval(() => {
      void this.sweepOnce();
    }, SWEEP_INTERVAL_MS);
    this.intervalTimer.unref();
  }

  onModuleDestroy() {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  async sweepOnce(now = new Date()): Promise<Record<string, number>> {
    if (this.running) return {};
    this.running = true;
    const rateLimitCutoff = new Date(now.getTime() - RATE_LIMIT_RETENTION_MS);
    const deleted: Record<string, number> = {};

    const tasks: Array<[string, () => Promise<{ count: number }>]> = [
      [
        'authSession',
        () =>
          this.prisma.authSession.deleteMany({
            where: { expiresAt: { lt: now } },
          }),
      ],
      [
        'authChallenge',
        () =>
          this.prisma.authChallenge.deleteMany({
            where: { expiresAt: { lt: now } },
          }),
      ],
      [
        'authStepUpToken',
        () =>
          this.prisma.authStepUpToken.deleteMany({
            where: { expiresAt: { lt: now } },
          }),
      ],
      [
        'authOAuthState',
        () =>
          this.prisma.authOAuthState.deleteMany({
            where: { expiresAt: { lt: now } },
          }),
      ],
      [
        'authOAuthExchangeCode',
        () =>
          this.prisma.authOAuthExchangeCode.deleteMany({
            where: { expiresAt: { lt: now } },
          }),
      ],
      [
        'authPasswordReset',
        () =>
          this.prisma.authPasswordReset.deleteMany({
            where: { expiresAt: { lt: now } },
          }),
      ],
      [
        'authRateLimit',
        () =>
          this.prisma.authRateLimit.deleteMany({
            where: { updatedAt: { lt: rateLimitCutoff } },
          }),
      ],
      [
        'fileDownloadIntent',
        () =>
          this.prisma.fileDownloadIntent.deleteMany({
            where: { expiresAt: { lt: now } },
          }),
      ],
      [
        'previewArtifact',
        () =>
          this.prisma.previewArtifact.deleteMany({
            where: { expiresAt: { lt: now } },
          }),
      ],
      [
        'shareAccessSession',
        () =>
          this.prisma.shareAccessSession.deleteMany({
            where: { expiresAt: { lt: now } },
          }),
      ],
      [
        'shareEmailCode',
        () =>
          this.prisma.shareEmailCode.deleteMany({
            where: { expiresAt: { lt: now } },
          }),
      ],
      [
        'shareDownloadIntent',
        () =>
          this.prisma.shareDownloadIntent.deleteMany({
            where: { expiresAt: { lt: now } },
          }),
      ],
      [
        'staleRunningTransferTask',
        () =>
          typeof this.prisma.transferTask?.updateMany === 'function'
            ? this.prisma.transferTask.updateMany({
                where: {
                  status: 'running',
                  updatedAt: {
                    lt: new Date(now.getTime() - STALE_RUNNING_TRANSFER_MS),
                  },
                },
                data: {
                  status: 'failed',
                  failureCode: 'UPLOAD_FAILED',
                  updatedAt: now,
                },
              })
            : Promise.resolve({ count: 0 }),
      ],
      [
        'expiredUploadSession',
        () =>
          typeof this.prisma.uploadSession?.updateMany === 'function'
            ? this.prisma.uploadSession.updateMany({
                where: {
                  status: { in: ['running', 'paused', 'failed'] },
                  expiresAt: { lt: now },
                },
                data: {
                  status: 'expired',
                  failureCode: 'UPLOAD_EXPIRED',
                  updatedAt: now,
                },
              })
            : Promise.resolve({ count: 0 }),
      ],
    ];

    try {
      for (const [name, run] of tasks) {
        try {
          const result = await run();
          deleted[name] = result.count;
        } catch (error) {
          this.logger.debug(
            `Ephemeral sweep skipped ${name}: ${error instanceof Error ? error.message : 'unknown error'}`,
          );
        }
      }
      const totalDeleted = Object.values(deleted).reduce(
        (sum, count) => sum + count,
        0,
      );
      if (totalDeleted > 0) {
        this.logger.log(
          `Ephemeral records sweep deleted ${totalDeleted} expired rows`,
        );
      }
      return deleted;
    } finally {
      this.running = false;
    }
  }
}
