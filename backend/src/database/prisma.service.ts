import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaPg } from '@prisma/adapter-pg';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { PrismaClient } from '../generated/prisma/client';
import { PrismaClient as SqlitePrismaClient } from '../generated/prisma-sqlite/client';
import { createFileNodeStorageKeys } from '../common/security/file-name-policy';
import {
  ActiveDatabaseSource,
  PostgresDatabaseSource,
  buildPostgresUrl,
  persistDatabaseSource,
  resolveDatabaseSource,
  toPostgresDatabaseSource,
  type RemoteDatabaseInput,
} from './database-url';
import {
  configureSqlitePragmas,
  ensureSqliteFileIntegritySchema,
  ensureSqliteFileNodeNameIndex,
  ensureSqliteFileNodeParentIntegrity,
  ensureSqliteRuntimeSchema,
} from './sqlite-runtime-schema';

type ActivePrismaClient = PrismaClient | SqlitePrismaClient;

type FileNodeNameKeyRow = {
  archivedAt: Date | null;
  directoryKey: string;
  id: string;
  name: string;
  nameKey: string;
  ownerScopeKey: string;
  ownerUserId: string | null;
  parentNodeId: string | null;
  spaceScope: string;
  workspaceId: string;
};

type FileNodeNameKeyModel = {
  count?: (input: {
    where: {
      OR: Array<
        | { directoryKey: string }
        | { nameKey: string }
        | { ownerScopeKey: string }
      >;
    };
  }) => Promise<number>;
  findMany: (input: {
    select: Record<keyof FileNodeNameKeyRow, true>;
  }) => Promise<FileNodeNameKeyRow[]>;
  update: (input: {
    data: Pick<
      FileNodeNameKeyRow,
      'directoryKey' | 'nameKey' | 'ownerScopeKey'
    >;
    where: { id: string };
  }) => Promise<unknown>;
};

const postgresMigrationDeployTimeoutMilliseconds = 10 * 60 * 1000;

const copyModels = [
  'authSetting',
  'user',
  'userMeta',
  'userIdentity',
  'authSession',
  'authPasswordReset',
  'authPasskey',
  'authChallenge',
  'authRateLimit',
  'authStepUpToken',
  'authRecoveryCode',
  'authOAuthState',
  'authOAuthExchangeCode',
  'setting',
  'workspace',
  'workspaceMember',
  'filePolicySetting',
  'workspaceShareSetting',
  'storageSetting',
  'storagePolicy',
  'fileNode',
  'fileTag',
  'fileNodeTag',
  'fileVersion',
  'previewArtifact',
  'fileDownloadIntent',
  'uploadSession',
  'uploadSessionPart',
  'transferTask',
  'shareLink',
  'shareContentMember',
  'shareEmailCode',
  'shareAccessSession',
  'shareDownloadIntent',
  'auditEvent',
  'blobReconcileTask',
  'blobIntegrityTask',
  'blobIntegrityResult',
  'blobMigrationTask',
  'blobMigrationResult',
  'setupOperation',
] as const;

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly backendRoot = resolve(__dirname, '..', '..');
  private activeClient: ActivePrismaClient;
  private activeSource: ActiveDatabaseSource;

  constructor(private readonly config: ConfigService) {
    this.activeSource = resolveDatabaseSource(config);
    this.activeClient = this.createClient(this.activeSource);
  }

  async onModuleInit() {
    await this.activeClient.$connect();
    if (this.activeSource.provider === 'sqlite') {
      await configureSqlitePragmas(this.activeClient);
      await ensureSqliteRuntimeSchema(this.activeClient);
    }
    await this.ensureFileNodeNameKeys();
    if (this.activeSource.provider === 'sqlite') {
      await ensureSqliteFileNodeNameIndex(this.activeClient);
    }
  }

  async onModuleDestroy() {
    await this.activeClient.$disconnect();
  }

  getSource() {
    return this.activeSource;
  }

  isSqlite() {
    return this.activeSource.provider === 'sqlite';
  }

  async verifyRemote(input: RemoteDatabaseInput) {
    const source = toPostgresDatabaseSource(input);
    const client = this.createPostgresClient(source);
    await client.$connect();
    try {
      await client.$queryRaw`select 1`;
    } finally {
      await client.$disconnect();
    }
    return source;
  }

  async migrateToPostgres(input: RemoteDatabaseInput) {
    const source = await this.verifyRemote(input);
    await this.deployPostgresMigrations(source);

    const targetClient = this.createPostgresClient(source);
    await targetClient.$connect();
    try {
      await this.copyData(this.activeClient, targetClient);
    } catch (error) {
      await targetClient.$disconnect();
      throw error;
    }

    const previousClient = this.activeClient;
    this.activeClient = targetClient;
    this.activeSource = source;
    persistDatabaseSource(
      source,
      this.config.get<string>('auth.securitySecret'),
    );
    await previousClient.$disconnect();
    return source;
  }

  get authSetting(): PrismaClient['authSetting'] {
    return this.activeClient.authSetting as PrismaClient['authSetting'];
  }

  get user(): PrismaClient['user'] {
    return this.activeClient.user as PrismaClient['user'];
  }

  get userMeta(): PrismaClient['userMeta'] {
    return this.activeClient.userMeta as PrismaClient['userMeta'];
  }

  get userIdentity(): PrismaClient['userIdentity'] {
    return this.activeClient.userIdentity as PrismaClient['userIdentity'];
  }

  get authSession(): PrismaClient['authSession'] {
    return this.activeClient.authSession as PrismaClient['authSession'];
  }

  get authPasswordReset(): PrismaClient['authPasswordReset'] {
    return this.activeClient
      .authPasswordReset as PrismaClient['authPasswordReset'];
  }

  get authPasskey(): PrismaClient['authPasskey'] {
    return this.activeClient.authPasskey as PrismaClient['authPasskey'];
  }

  get authChallenge(): PrismaClient['authChallenge'] {
    return this.activeClient.authChallenge as PrismaClient['authChallenge'];
  }

  get authRateLimit(): PrismaClient['authRateLimit'] {
    return this.activeClient.authRateLimit as PrismaClient['authRateLimit'];
  }

  get authStepUpToken(): PrismaClient['authStepUpToken'] {
    return this.activeClient.authStepUpToken as PrismaClient['authStepUpToken'];
  }

  get authRecoveryCode(): PrismaClient['authRecoveryCode'] {
    return this.activeClient
      .authRecoveryCode as PrismaClient['authRecoveryCode'];
  }

  get authOAuthState(): PrismaClient['authOAuthState'] {
    return this.activeClient.authOAuthState as PrismaClient['authOAuthState'];
  }

  get authOAuthExchangeCode(): PrismaClient['authOAuthExchangeCode'] {
    return this.activeClient
      .authOAuthExchangeCode as PrismaClient['authOAuthExchangeCode'];
  }

  get setting(): PrismaClient['setting'] {
    return this.activeClient.setting as PrismaClient['setting'];
  }

  get setupOperation(): PrismaClient['setupOperation'] {
    return this.activeClient.setupOperation as PrismaClient['setupOperation'];
  }

  get workspace(): PrismaClient['workspace'] {
    return this.activeClient.workspace as PrismaClient['workspace'];
  }

  get workspaceMember(): PrismaClient['workspaceMember'] {
    return this.activeClient.workspaceMember as PrismaClient['workspaceMember'];
  }

  get filePolicySetting(): PrismaClient['filePolicySetting'] {
    return this.activeClient
      .filePolicySetting as PrismaClient['filePolicySetting'];
  }

  get workspaceShareSetting(): PrismaClient['workspaceShareSetting'] {
    return this.activeClient
      .workspaceShareSetting as PrismaClient['workspaceShareSetting'];
  }

  get fileNode(): PrismaClient['fileNode'] {
    return this.activeClient.fileNode as PrismaClient['fileNode'];
  }

  get fileTag(): PrismaClient['fileTag'] {
    return this.activeClient.fileTag as PrismaClient['fileTag'];
  }

  get fileNodeTag(): PrismaClient['fileNodeTag'] {
    return this.activeClient.fileNodeTag as PrismaClient['fileNodeTag'];
  }

  get fileVersion(): PrismaClient['fileVersion'] {
    return this.activeClient.fileVersion as PrismaClient['fileVersion'];
  }

  get previewArtifact(): PrismaClient['previewArtifact'] {
    return this.activeClient.previewArtifact as PrismaClient['previewArtifact'];
  }

  get fileDownloadIntent(): PrismaClient['fileDownloadIntent'] {
    return this.activeClient
      .fileDownloadIntent as PrismaClient['fileDownloadIntent'];
  }

  get uploadSession(): PrismaClient['uploadSession'] {
    return this.activeClient.uploadSession as PrismaClient['uploadSession'];
  }

  get uploadSessionPart(): PrismaClient['uploadSessionPart'] {
    return this.activeClient
      .uploadSessionPart as PrismaClient['uploadSessionPart'];
  }

  get storageSetting(): PrismaClient['storageSetting'] {
    return this.activeClient.storageSetting as PrismaClient['storageSetting'];
  }

  get storagePolicy(): PrismaClient['storagePolicy'] {
    return this.activeClient.storagePolicy as PrismaClient['storagePolicy'];
  }

  get transferTask(): PrismaClient['transferTask'] {
    return this.activeClient.transferTask as PrismaClient['transferTask'];
  }

  get shareLink(): PrismaClient['shareLink'] {
    return this.activeClient.shareLink as PrismaClient['shareLink'];
  }

  get shareContentMember(): PrismaClient['shareContentMember'] {
    return this.activeClient
      .shareContentMember as PrismaClient['shareContentMember'];
  }

  get shareEmailCode(): PrismaClient['shareEmailCode'] {
    return this.activeClient.shareEmailCode as PrismaClient['shareEmailCode'];
  }

  get shareAccessSession(): PrismaClient['shareAccessSession'] {
    return this.activeClient
      .shareAccessSession as PrismaClient['shareAccessSession'];
  }

  get shareDownloadIntent(): PrismaClient['shareDownloadIntent'] {
    return this.activeClient
      .shareDownloadIntent as PrismaClient['shareDownloadIntent'];
  }

  get auditEvent(): PrismaClient['auditEvent'] {
    return this.activeClient.auditEvent as PrismaClient['auditEvent'];
  }

  get blobReconcileTask(): PrismaClient['blobReconcileTask'] {
    return this.activeClient
      .blobReconcileTask as PrismaClient['blobReconcileTask'];
  }

  get blobIntegrityTask(): PrismaClient['blobIntegrityTask'] {
    return this.activeClient
      .blobIntegrityTask as PrismaClient['blobIntegrityTask'];
  }

  get blobIntegrityResult(): PrismaClient['blobIntegrityResult'] {
    return this.activeClient
      .blobIntegrityResult as PrismaClient['blobIntegrityResult'];
  }

  get blobMigrationTask(): PrismaClient['blobMigrationTask'] {
    return this.activeClient
      .blobMigrationTask as PrismaClient['blobMigrationTask'];
  }

  get blobMigrationResult(): PrismaClient['blobMigrationResult'] {
    return this.activeClient
      .blobMigrationResult as PrismaClient['blobMigrationResult'];
  }

  get $transaction(): PrismaClient['$transaction'] {
    return this.activeClient.$transaction.bind(
      this.activeClient,
    ) as PrismaClient['$transaction'];
  }

  get $queryRaw(): PrismaClient['$queryRaw'] {
    return this.activeClient.$queryRaw.bind(
      this.activeClient,
    ) as PrismaClient['$queryRaw'];
  }

  get $queryRawUnsafe(): PrismaClient['$queryRawUnsafe'] {
    return this.activeClient.$queryRawUnsafe.bind(
      this.activeClient,
    ) as PrismaClient['$queryRawUnsafe'];
  }

  get $executeRaw(): PrismaClient['$executeRaw'] {
    return this.activeClient.$executeRaw.bind(
      this.activeClient,
    ) as PrismaClient['$executeRaw'];
  }

  get $executeRawUnsafe(): PrismaClient['$executeRawUnsafe'] {
    return this.activeClient.$executeRawUnsafe.bind(
      this.activeClient,
    ) as PrismaClient['$executeRawUnsafe'];
  }

  get $connect(): PrismaClient['$connect'] {
    return this.activeClient.$connect.bind(this.activeClient);
  }

  get $disconnect(): PrismaClient['$disconnect'] {
    return this.activeClient.$disconnect.bind(this.activeClient);
  }

  private createClient(source: ActiveDatabaseSource): ActivePrismaClient {
    if (source.provider === 'sqlite') {
      mkdirSync(dirname(source.filePath), { recursive: true });
      const nativeBinding = process.env.BETTER_SQLITE3_NATIVE_BINDING?.trim();
      return new SqlitePrismaClient({
        adapter: new PrismaBetterSqlite3(
          {
            url: source.filePath,
            ...(nativeBinding ? { nativeBinding } : {}),
          },
          { timestampFormat: 'iso8601' },
        ),
      });
    }
    return this.createPostgresClient(source);
  }

  private createPostgresClient(source: PostgresDatabaseSource) {
    return new PrismaClient({
      adapter: new PrismaPg({
        connectionString: buildPostgresUrl(source),
      }),
    });
  }

  private ensureSqliteFileIntegritySchema() {
    return ensureSqliteFileIntegritySchema(this.activeClient);
  }

  private ensureSqliteFileNodeParentIntegrity() {
    return ensureSqliteFileNodeParentIntegrity(this.activeClient);
  }

  private async ensureFileNodeNameKeys() {
    const model = this.activeClient.fileNode as unknown as FileNodeNameKeyModel;
    if (typeof model.count === 'function') {
      const missingCount = await model.count({
        where: {
          OR: [{ directoryKey: '' }, { nameKey: '' }, { ownerScopeKey: '' }],
        },
      });
      if (missingCount === 0) return;
    }
    const rows = await model.findMany({
      select: {
        archivedAt: true,
        directoryKey: true,
        id: true,
        name: true,
        nameKey: true,
        ownerScopeKey: true,
        ownerUserId: true,
        parentNodeId: true,
        spaceScope: true,
        workspaceId: true,
      },
    });
    const canonicalRows = rows.map((row) => {
      try {
        return {
          row,
          storageKeys: createFileNodeStorageKeys({
            archived: Boolean(row.archivedAt),
            id: row.id,
            name: row.name,
            ownerUserId: row.ownerUserId,
            parentNodeId: row.parentNodeId,
            spaceScope: row.spaceScope,
          }),
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'invalid file name keys';
        throw new Error(`File node ${row.id} cannot be migrated: ${message}`);
      }
    });
    const activeKeys = new Map<string, string>();

    for (const { row, storageKeys } of canonicalRows) {
      if (row.archivedAt) continue;
      const uniqueKey = JSON.stringify([
        row.workspaceId,
        row.spaceScope,
        storageKeys.ownerScopeKey,
        storageKeys.directoryKey,
        storageKeys.nameKey,
      ]);
      const existingId = activeKeys.get(uniqueKey);
      if (existingId) {
        throw new Error(
          `Duplicate active file names must be resolved before startup: ${existingId}, ${row.id}`,
        );
      }
      activeKeys.set(uniqueKey, row.id);
    }

    const operations = canonicalRows
      .filter(
        ({ row, storageKeys }) =>
          row.directoryKey !== storageKeys.directoryKey ||
          row.ownerScopeKey !== storageKeys.ownerScopeKey ||
          row.nameKey !== storageKeys.nameKey,
      )
      .map(({ row, storageKeys }) =>
        model.update({
          where: { id: row.id },
          data: storageKeys,
        }),
      );
    if (operations.length > 0) {
      const transaction = this.activeClient.$transaction.bind(
        this.activeClient,
      ) as unknown as (operations: Promise<unknown>[]) => Promise<unknown>;
      await transaction(operations);
    }
  }

  private async deployPostgresMigrations(source: PostgresDatabaseSource) {
    const prismaPackage = require.resolve('prisma/package.json', {
      paths: [this.backendRoot],
    });
    const prismaCli = resolve(prismaPackage, '..', 'build', 'index.js');
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = spawn(
        process.execPath,
        [
          prismaCli,
          'migrate',
          'deploy',
          '--schema',
          '../database/schema.prisma',
          '--config',
          '../prisma.config.ts',
        ],
        {
          cwd: this.backendRoot,
          env: {
            ...process.env,
            DATABASE_URL: buildPostgresUrl(source),
          },
          windowsHide: true,
        },
      );
      let stdout = '';
      let stderr = '';
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (complete: () => void) => {
        if (settled) return;
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
        child.removeListener('error', onError);
        child.removeListener('close', onClose);
        complete();
      };
      const onError = (error: Error) => {
        finish(() => rejectPromise(error));
      };
      const onClose = (code: number | null) => {
        finish(() => {
          if (code === 0) {
            resolvePromise();
            return;
          }
          rejectPromise(
            new Error(
              stderr.trim() ||
                stdout.trim() ||
                'Failed to deploy PostgreSQL migrations',
            ),
          );
        });
      };
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on('data', (chunk: string) => {
        stderr += chunk;
      });
      child.once('error', onError);
      child.once('close', onClose);
      timer = setTimeout(() => {
        finish(() => {
          try {
            child.kill('SIGKILL');
          } catch (error) {
            rejectPromise(
              new Error('PostgreSQL migration deploy timed out', {
                cause: error,
              }),
            );
            return;
          }
          rejectPromise(new Error('PostgreSQL migration deploy timed out'));
        });
      }, postgresMigrationDeployTimeoutMilliseconds);
      timer.unref();
    });
  }

  private async copyData(source: ActivePrismaClient, target: PrismaClient) {
    const modelRows = new Map<(typeof copyModels)[number], unknown[]>();
    for (const model of copyModels) {
      const sourceModel = source[model] as unknown as {
        findMany: () => Promise<unknown[]>;
      };
      const rows = await sourceModel.findMany();
      if (rows.length === 0) continue;
      modelRows.set(
        model,
        model === 'fileNode' ? sortFileNodesTopologically(rows) : rows,
      );
    }

    const writeAll = async (
      tx: Pick<PrismaClient, (typeof copyModels)[number]>,
    ) => {
      // Remove migration-seeded canonical default workspace row before bulk copy so
      // SQLite -> PostgreSQL migration does not collide on workspaces_pkey.
      // FK ON DELETE RESTRICT ensures this fails safely if target already has data.
      const sourceWorkspaces = modelRows.get('workspace');
      const hasDefaultWorkspace = sourceWorkspaces?.some(
        (row) =>
          row &&
          typeof row === 'object' &&
          'id' in row &&
          (row as { id?: unknown }).id === 'workspace-default',
      );
      if (hasDefaultWorkspace) {
        const workspaceTarget = tx.workspace as unknown as {
          deleteMany?: (args: {
            where: { id: string };
          }) => Promise<{ count: number }>;
        };
        if (typeof workspaceTarget?.deleteMany === 'function') {
          await workspaceTarget.deleteMany({
            where: { id: 'workspace-default' },
          });
        }
      }

      for (const model of copyModels) {
        const rows = modelRows.get(model);
        if (!rows || rows.length === 0) continue;
        const targetModel = tx[model] as unknown as {
          createMany: (args: {
            data: unknown[];
            skipDuplicates: boolean;
          }) => Promise<{ count: number }>;
        };
        const result = await targetModel.createMany({
          data: rows,
          skipDuplicates: false,
        });
        if (result.count !== rows.length) {
          throw new Error(
            `Database migration copied ${result.count} of ${rows.length} ${model} rows`,
          );
        }
      }
    };

    if (typeof target.$transaction === 'function') {
      await target.$transaction((tx) => writeAll(tx), {
        maxWait: 30_000,
        timeout: 5 * 60 * 1000,
      });
    } else {
      await writeAll(target);
    }
  }
}

function sortFileNodesTopologically(rows: unknown[]): unknown[] {
  const byId = new Map<string, unknown>();
  const childrenByParent = new Map<string | null, unknown[]>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const record = row as { id?: unknown; parentNodeId?: unknown };
    if (typeof record.id === 'string') {
      byId.set(record.id, row);
    }
  }
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const record = row as { id?: unknown; parentNodeId?: unknown };
    const parentId =
      typeof record.parentNodeId === 'string' && byId.has(record.parentNodeId)
        ? record.parentNodeId
        : null;
    const list = childrenByParent.get(parentId) ?? [];
    list.push(row);
    childrenByParent.set(parentId, list);
  }
  const ordered: unknown[] = [];
  const visited = new Set<string>();
  const queue: unknown[] = [...(childrenByParent.get(null) ?? [])];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || typeof current !== 'object') continue;
    const id = (current as { id?: unknown }).id;
    if (typeof id === 'string') {
      if (visited.has(id)) continue;
      visited.add(id);
      ordered.push(current);
      const children = childrenByParent.get(id);
      if (children) queue.push(...children);
    } else {
      ordered.push(current);
    }
  }
  for (const row of rows) {
    if (!row || typeof row !== 'object') {
      ordered.push(row);
      continue;
    }
    const id = (row as { id?: unknown }).id;
    if (typeof id !== 'string' || !visited.has(id)) {
      ordered.push(row);
    }
  }
  return ordered;
}
