import { ConfigService } from '@nestjs/config';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { PostgresDatabaseSource } from './database-url';
import { PrismaService } from './prisma.service';

jest.mock('node:child_process', () => {
  const actual =
    jest.requireActual<typeof import('node:child_process')>(
      'node:child_process',
    );
  return {
    ...actual,
    spawn: jest.fn(),
  };
});

const migrationDeployTimeoutMilliseconds = 10 * 60 * 1000;

type MockMigrationProcess = EventEmitter & {
  kill: jest.Mock<boolean, [NodeJS.Signals]>;
  stderr: PassThrough;
  stdout: PassThrough;
};

function config(values: Record<string, unknown>) {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

describe('PrismaService', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.mocked(spawn).mockReset();
  });

  it('uses SQLite when database connection fields are missing', async () => {
    const service = new PrismaService(
      config({
        'database.configured': false,
      }),
    );

    expect(service.isSqlite()).toBe(true);
    expect(typeof service.workspace.findMany).toBe('function');
    await service.onModuleDestroy();
  });

  it('creates a Prisma client when database config is complete', async () => {
    const service = new PrismaService(
      config({
        'database.configured': true,
        'database.host': 'localhost',
        'database.port': 5432,
        'database.dbName': 'icedr',
        'database.user': 'icedr',
        'database.password': 'secret',
      }),
    );

    expect(service.getSource().provider).toBe('postgresql');
    expect(typeof service.workspace.findMany).toBe('function');
    await service.onModuleDestroy();
  });

  it('kills a stalled PostgreSQL migration and rejects only with the timeout', async () => {
    jest.useFakeTimers();
    const service = createSqliteService();
    const child = createMigrationProcess((process) => {
      process.emit('close', 0);
    });
    jest.mocked(spawn).mockReturnValue(child as never);

    const deployment = deployPostgresMigrations(service);
    const rejection = expect(deployment).rejects.toThrow(
      'PostgreSQL migration deploy timed out',
    );
    await jest.advanceTimersByTimeAsync(migrationDeployTimeoutMilliseconds);

    await rejection;
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
    expect(child.listenerCount('close')).toBe(0);
    expect(child.listenerCount('error')).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('clears the migration timeout when the child exits successfully', async () => {
    jest.useFakeTimers();
    const service = createSqliteService();
    const child = createMigrationProcess();
    jest.mocked(spawn).mockReturnValue(child as never);

    const deployment = deployPostgresMigrations(service);
    child.emit('close', 0);

    await expect(deployment).resolves.toBeUndefined();
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(migrationDeployTimeoutMilliseconds);
    expect(child.kill).not.toHaveBeenCalled();
  });

  it('still rejects with the timeout when killing the child fails', async () => {
    jest.useFakeTimers();
    const service = createSqliteService();
    const child = createMigrationProcess();
    const killError = new Error('kill failed');
    child.kill.mockImplementation(() => {
      throw killError;
    });
    jest.mocked(spawn).mockReturnValue(child as never);

    const deployment = deployPostgresMigrations(service);
    const rejection = expect(deployment).rejects.toMatchObject({
      cause: killError,
      message: 'PostgreSQL migration deploy timed out',
    });
    await jest.advanceTimersByTimeAsync(migrationDeployTimeoutMilliseconds);

    await rejection;
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('clears the migration timeout when the child reports an error', async () => {
    jest.useFakeTimers();
    const service = createSqliteService();
    const child = createMigrationProcess();
    const migrationError = new Error('spawn failed');
    jest.mocked(spawn).mockReturnValue(child as never);

    const deployment = deployPostgresMigrations(service);
    child.emit('error', migrationError);

    await expect(deployment).rejects.toBe(migrationError);
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(migrationDeployTimeoutMilliseconds);
    expect(child.kill).not.toHaveBeenCalled();
  });

  it('patches missing SQLite runtime columns on startup', async () => {
    const service = new PrismaService(
      config({
        'database.configured': false,
      }),
    );
    const client = {
      $connect: jest.fn().mockResolvedValue(undefined),
      $disconnect: jest.fn().mockResolvedValue(undefined),
      $queryRawUnsafe: jest
        .fn()
        .mockResolvedValueOnce([{ name: 'id' }])
        .mockResolvedValueOnce([{ name: 'id' }]),
      $executeRawUnsafe: jest.fn().mockResolvedValue(undefined),
      $transaction: jest.fn(),
      fileNode: {
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
      },
    };

    Object.assign(service as unknown as { activeClient: typeof client }, {
      activeClient: client,
    });

    await service.onModuleInit();

    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'PRAGMA foreign_keys = ON',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'PRAGMA journal_mode = WAL',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'PRAGMA busy_timeout = 5000',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "auth_settings" ADD COLUMN "local_signup_enabled" INTEGER NOT NULL DEFAULT 0',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "users" ADD COLUMN "email_verified_at" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('SET "storage_profile_explicit" = 1'),
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_nodes" ADD COLUMN "space_scope" TEXT NOT NULL DEFAULT \'workspace\'',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "upload_sessions" ADD COLUMN "space_scope" TEXT NOT NULL DEFAULT \'workspace\'',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "upload_sessions" ADD COLUMN "requested_file_name" TEXT NOT NULL DEFAULT \'\'',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "upload_sessions" ADD COLUMN "conflict_target_node_id" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "upload_sessions" ADD COLUMN "conflict_target_object_key" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('SET "requested_file_name" = "file_name"'),
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_nodes" ADD COLUMN "name_key" TEXT NOT NULL DEFAULT \'\'',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_nodes" ADD COLUMN "checksum_algorithm" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_nodes" ADD COLUMN "checksum_value" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_nodes" ADD COLUMN "integrity_status" TEXT NOT NULL DEFAULT \'unknown\'',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_nodes" ADD COLUMN "last_verified_at" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_nodes" ADD COLUMN "verification_failure_code" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_nodes" ADD COLUMN "integrity_acknowledged_at" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_nodes" ADD COLUMN "integrity_acknowledged_by" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_versions" ADD COLUMN "checksum_algorithm" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_versions" ADD COLUMN "checksum_value" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_versions" ADD COLUMN "integrity_status" TEXT NOT NULL DEFAULT \'unknown\'',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_versions" ADD COLUMN "last_verified_at" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_versions" ADD COLUMN "verification_failure_code" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_versions" ADD COLUMN "integrity_acknowledged_at" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "file_versions" ADD COLUMN "integrity_acknowledged_by" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining(
        'CREATE TABLE IF NOT EXISTS "blob_integrity_tasks"',
      ),
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining(
        'CREATE TABLE IF NOT EXISTS "blob_integrity_results"',
      ),
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "blob_integrity_results" ADD COLUMN "acknowledged_at" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE "blob_integrity_results" ADD COLUMN "acknowledged_by" TEXT',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'CREATE UNIQUE INDEX IF NOT EXISTS "blob_integrity_tasks_lease_key_key" ON "blob_integrity_tasks"("lease_key")',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'CREATE INDEX IF NOT EXISTS "blob_integrity_tasks_status_created_at_idx" ON "blob_integrity_tasks"("status", "created_at")',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'CREATE INDEX IF NOT EXISTS "blob_integrity_tasks_status_lease_expires_at_idx" ON "blob_integrity_tasks"("status", "lease_expires_at")',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'CREATE UNIQUE INDEX IF NOT EXISTS "blob_integrity_results_task_target_key" ON "blob_integrity_results"("task_id", "target_key")',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'CREATE INDEX IF NOT EXISTS "file_nodes_workspace_id_space_scope_idx" ON "file_nodes"("workspace_id", "space_scope")',
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('CREATE TABLE IF NOT EXISTS "setup_operations"'),
    );
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'CREATE INDEX IF NOT EXISTS "setup_operations_status_claim_expires_at_idx" ON "setup_operations"("status", "claim_expires_at")',
    );
  });

  it('keeps existing SQLite runtime columns unchanged on startup', async () => {
    const service = new PrismaService(
      config({
        'database.configured': false,
      }),
    );
    const client = {
      $connect: jest.fn().mockResolvedValue(undefined),
      $disconnect: jest.fn().mockResolvedValue(undefined),
      $queryRawUnsafe: jest.fn((statement: string) => {
        const table = statement.match(/PRAGMA table_info\("([^"]+)"\)/)?.[1];
        const columns: Record<string, string[]> = {
          auth_settings: [
            'minimum_authentication_methods',
            'local_signup_enabled',
          ],
          users: [
            'email_verified_at',
            'legal_consent_version',
            'legal_consent_accepted_at',
          ],
          auth_passkeys: [
            'aaguid',
            'created_user_agent',
            'created_ip_hash',
            'last_used_user_agent',
            'last_used_ip_hash',
          ],
          auth_challenges: ['attempt_count', 'claimed_at', 'claim_token_hash'],
          auth_oauth_states: ['user_id', 'session_token_hash', 'purpose'],
          auth_oauth_exchange_codes: ['flow', 'session_token_hash', 'purpose'],
          file_nodes: [
            'space_scope',
            'directory_key',
            'owner_scope_key',
            'name_key',
            'checksum_algorithm',
            'checksum_value',
            'integrity_status',
            'last_verified_at',
            'verification_failure_code',
            'integrity_acknowledged_at',
            'integrity_acknowledged_by',
            'storage_policy_id',
            'mounted_storage_policy_id',
          ],
          file_versions: [
            'checksum_algorithm',
            'checksum_value',
            'integrity_status',
            'last_verified_at',
            'verification_failure_code',
            'integrity_acknowledged_at',
            'integrity_acknowledged_by',
            'storage_policy_id',
          ],
          blob_integrity_results: ['acknowledged_at', 'acknowledged_by'],
          upload_sessions: [
            'space_scope',
            'requested_file_name',
            'conflict_target_node_id',
            'conflict_target_object_key',
            'multipart_cleaned_at',
            'storage_policy_id',
          ],
          preview_artifacts: ['storage_policy_id'],
          workspaces: ['storage_policy_id'],
          blob_migration_tasks: ['source_policy_id', 'target_policy_id'],
          storage_settings: ['storage_profile_explicit'],
        };
        return Promise.resolve(
          (table ? columns[table] : undefined)?.map((name) => ({ name })) ?? [],
        );
      }),
      $executeRawUnsafe: jest.fn().mockResolvedValue(undefined),
      $transaction: jest.fn(),
      fileNode: {
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
      },
    };

    Object.assign(service as unknown as { activeClient: typeof client }, {
      activeClient: client,
    });

    await service.onModuleInit();

    const statements = client.$executeRawUnsafe.mock.calls.map(
      ([statement]) => statement as string,
    );
    expect(
      statements.some((statement) =>
        statement.startsWith('ALTER TABLE "file_nodes"'),
      ),
    ).toBe(false);
    expect(
      statements.some((statement) =>
        statement.startsWith('ALTER TABLE "upload_sessions"'),
      ),
    ).toBe(false);
    expect(
      statements.some((statement) =>
        statement.startsWith('ALTER TABLE "file_versions"'),
      ),
    ).toBe(false);
    expect(client.$executeRawUnsafe).toHaveBeenCalledWith(
      'CREATE INDEX IF NOT EXISTS "file_nodes_workspace_id_space_scope_idx" ON "file_nodes"("workspace_id", "space_scope")',
    );
  });

  it('refuses startup when legacy active names collapse to one canonical key', async () => {
    const service = new PrismaService(
      config({
        'database.configured': false,
      }),
    );
    const columns = [
      'minimum_authentication_methods',
      'aaguid',
      'created_user_agent',
      'created_ip_hash',
      'last_used_user_agent',
      'last_used_ip_hash',
      'attempt_count',
      'claimed_at',
      'claim_token_hash',
      'user_id',
      'session_token_hash',
      'purpose',
      'flow',
      'space_scope',
      'directory_key',
      'owner_scope_key',
      'name_key',
    ].map((name) => ({ name }));
    const update = jest.fn();
    const client = {
      $connect: jest.fn().mockResolvedValue(undefined),
      $disconnect: jest.fn().mockResolvedValue(undefined),
      $executeRawUnsafe: jest.fn().mockResolvedValue(undefined),
      $queryRawUnsafe: jest.fn().mockResolvedValue(columns),
      $transaction: jest.fn(),
      fileNode: {
        findMany: jest.fn().mockResolvedValue([
          {
            archivedAt: null,
            id: 'node-a',
            name: 'Résumé.pdf',
            nameKey: 'legacy:node-a',
            ownerScopeKey: '',
            ownerUserId: null,
            directoryKey: '',
            parentNodeId: null,
            spaceScope: 'workspace',
            workspaceId: 'workspace-default',
          },
          {
            archivedAt: null,
            id: 'node-b',
            name: 'résumé.pdf',
            nameKey: 'legacy:node-b',
            ownerScopeKey: '',
            ownerUserId: null,
            directoryKey: '',
            parentNodeId: null,
            spaceScope: 'workspace',
            workspaceId: 'workspace-default',
          },
        ]),
        update,
      },
    };

    Object.assign(service as unknown as { activeClient: typeof client }, {
      activeClient: client,
    });

    await expect(service.onModuleInit()).rejects.toThrow(
      /node-a.*node-b|node-b.*node-a/,
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('copies every database model without silently skipping conflicts', async () => {
    const service = new PrismaService(
      config({
        'database.configured': false,
      }),
    );
    const writes: Array<{
      model: string;
      skipDuplicates: boolean;
    }> = [];
    const source = new Proxy<Record<string, unknown>>(
      {},
      {
        get: () => ({
          findMany: jest.fn().mockResolvedValue([{ id: 'source-row' }]),
        }),
      },
    );
    const target = new Proxy<Record<string, unknown>>(
      {},
      {
        get: (_target, model) => ({
          createMany: jest.fn(
            (input: { data: unknown[]; skipDuplicates: boolean }) => {
              writes.push({
                model: String(model),
                skipDuplicates: input.skipDuplicates,
              });
              return Promise.resolve({ count: input.data.length });
            },
          ),
        }),
      },
    );
    const copyData = (
      service as unknown as {
        copyData: (
          sourceClient: Record<string, unknown>,
          targetClient: Record<string, unknown>,
        ) => Promise<void>;
      }
    ).copyData.bind(service);

    await copyData(source, target);

    expect(writes.length).toBeGreaterThan(1);
    expect(writes.some(({ model }) => model === 'fileNode')).toBe(true);
    expect(writes.some(({ model }) => model === 'setupOperation')).toBe(true);
    // Copy the latest lease last before heartbeat and release switch to PostgreSQL.
    expect(writes[writes.length - 1]?.model).toBe('setupOperation');
    expect(writes.every(({ skipDuplicates }) => !skipDuplicates)).toBe(true);
  });

  it('fails database migration when the copied row count does not match', async () => {
    const service = new PrismaService(
      config({
        'database.configured': false,
      }),
    );
    const source = new Proxy<Record<string, unknown>>(
      {},
      {
        get: (_target, model) => ({
          findMany: jest
            .fn()
            .mockResolvedValue(
              model === 'authSetting' ? [{ id: 'a' }, { id: 'b' }] : [],
            ),
        }),
      },
    );
    const target = new Proxy<Record<string, unknown>>(
      {},
      {
        get: () => ({
          createMany: jest.fn().mockResolvedValue({ count: 1 }),
        }),
      },
    );
    const copyData = (
      service as unknown as {
        copyData: (
          sourceClient: Record<string, unknown>,
          targetClient: Record<string, unknown>,
        ) => Promise<void>;
      }
    ).copyData.bind(service);

    await expect(copyData(source, target)).rejects.toThrow(
      'Database migration copied 1 of 2 authSetting rows',
    );
  });

  it('clears migration-seeded workspace-default before copying SQLite workspaces to PostgreSQL', async () => {
    const service = createSqliteService();
    const seededWorkspaces = new Map<string, Record<string, unknown>>([
      ['workspace-default', { id: 'workspace-default', name: 'Seeded' }],
    ]);
    const source = new Proxy<Record<string, unknown>>(
      {},
      {
        get: (_target, model) => ({
          findMany: jest
            .fn()
            .mockResolvedValue(
              model === 'workspace'
                ? [{ id: 'workspace-default', name: 'SQLite Workspace' }]
                : [],
            ),
        }),
      },
    );
    const target = new Proxy<Record<string, unknown>>(
      {},
      {
        get: (_target, model) => ({
          deleteMany:
            model === 'workspace'
              ? jest.fn(({ where }: { where: { id: string } }) => {
                  const existed = seededWorkspaces.delete(where.id);
                  return Promise.resolve({ count: existed ? 1 : 0 });
                })
              : undefined,
          createMany: jest.fn(
            ({ data }: { data: Array<{ id?: string; name?: string }> }) => {
              if (model === 'workspace') {
                for (const row of data) {
                  if (row.id && seededWorkspaces.has(row.id)) {
                    return Promise.reject(
                      new Error('P2002 Unique constraint failed on workspaces'),
                    );
                  }
                  if (row.id) seededWorkspaces.set(row.id, row);
                }
              }
              return Promise.resolve({ count: data.length });
            },
          ),
        }),
      },
    );
    const copyData = (
      service as unknown as {
        copyData: (
          sourceClient: Record<string, unknown>,
          targetClient: Record<string, unknown>,
        ) => Promise<void>;
      }
    ).copyData.bind(service);

    await expect(copyData(source, target)).resolves.toBeUndefined();
    expect(seededWorkspaces.get('workspace-default')).toEqual({
      id: 'workspace-default',
      name: 'SQLite Workspace',
    });
  });
});

function createSqliteService() {
  return new PrismaService(
    config({
      'database.configured': false,
    }),
  );
}

function createMigrationProcess(
  onKill?: (process: MockMigrationProcess) => void,
) {
  const child = new EventEmitter() as MockMigrationProcess;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = jest.fn((signal: NodeJS.Signals) => {
    void signal;
    onKill?.(child);
    return true;
  });
  return child;
}

function deployPostgresMigrations(service: PrismaService) {
  const source: PostgresDatabaseSource = {
    provider: 'postgresql',
    host: 'database.example',
    port: 5432,
    dbName: 'icedr',
    user: 'icedr',
    password: 'secret',
    source: 'setup',
    verifiedAt: '2026-07-26T00:00:00.000Z',
  };
  return (
    service as unknown as {
      deployPostgresMigrations: (
        target: PostgresDatabaseSource,
      ) => Promise<void>;
    }
  ).deployPostgresMigrations(source);
}
