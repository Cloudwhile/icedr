import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { isIP } from 'node:net';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  isBlockedOutboundAddress,
  isBlockedOutboundHostname,
} from '../common/security/outbound-http-policy';
import {
  decryptSecretValue,
  encryptSecretValue,
} from '../common/security/secret-cipher';

const DATABASE_PASSWORD_SECRET_CONTEXT = 'database.password';

export type DatabaseProvider = 'postgresql' | 'sqlite';

export type PostgresDatabaseSource = {
  provider: 'postgresql';
  host: string;
  port: number;
  dbName: string;
  user: string;
  password: string;
  source: 'env' | 'setup';
  verifiedAt: string | null;
};

export type SqliteDatabaseSource = {
  provider: 'sqlite';
  filePath: string;
  source: 'local';
  verifiedAt: string;
};

export type ActiveDatabaseSource =
  | PostgresDatabaseSource
  | SqliteDatabaseSource;

export type RemoteDatabaseInput = {
  host: string;
  port: number;
  dbName: string;
  user: string;
  password: string;
};

const workspaceRoot = resolve(__dirname, '..', '..', '..');
const dataRoot = process.env.ICEDR_DATA_DIR
  ? resolve(process.env.ICEDR_DATA_DIR)
  : join(workspaceRoot, 'data');
const persistedSourceFile = join(dataRoot, 'database-source.json');
const defaultSqliteFile = join(dataRoot, 'icedr.sqlite');

export function buildDatabaseUrl(config: ConfigService) {
  const source = resolveDatabaseSource(config);
  if (source.provider !== 'postgresql') {
    throw new Error('A PostgreSQL database has not been configured yet.');
  }
  return buildPostgresUrl(source);
}

export function resolveDatabaseSource(
  config: ConfigService,
): ActiveDatabaseSource {
  const envSource = readEnvPostgresSource(config);
  if (envSource) return envSource;

  const masterSecret = resolveMasterSecret(config);
  const persistedSource = readPersistedDatabaseSource(masterSecret);
  if (persistedSource) return persistedSource;

  return {
    provider: 'sqlite',
    filePath: resolveSqliteFilePath(),
    source: 'local',
    verifiedAt: new Date().toISOString(),
  };
}

export function readEnvPostgresSource(
  config: ConfigService,
): PostgresDatabaseSource | null {
  if (!config.get<boolean>('database.configured')) return null;

  return {
    provider: 'postgresql',
    host: config.get<string>('database.host') ?? '',
    port: config.get<number>('database.port') ?? 5432,
    dbName: config.get<string>('database.dbName') ?? '',
    user: config.get<string>('database.user') ?? '',
    password: config.get<string>('database.password') ?? '',
    source: 'env',
    verifiedAt: null,
  };
}

export function toPostgresDatabaseSource(
  input: RemoteDatabaseInput,
): PostgresDatabaseSource {
  return {
    provider: 'postgresql',
    host: input.host.trim(),
    port: input.port,
    dbName: input.dbName.trim(),
    user: input.user.trim(),
    password: input.password,
    source: 'setup',
    verifiedAt: new Date().toISOString(),
  };
}

export function normalizeSafePostgresHost(rawHost: string) {
  const trimmed = rawHost.trim();
  if (!trimmed) {
    throw new Error('PostgreSQL host is required');
  }
  if (/[\s@/?#\\,]/.test(trimmed) || hasControlCharacter(trimmed)) {
    throw new Error('PostgreSQL host contains invalid characters');
  }
  const bare = trimmed.replace(/^\[|\]$/g, '');
  if (!bare) {
    throw new Error('PostgreSQL host is required');
  }
  if (isBlockedOutboundHostname(bare) || isBlockedOutboundAddress(bare)) {
    throw new Error(
      'PostgreSQL host points to a blocked internal or metadata address',
    );
  }
  if (isIP(bare) === 6) {
    return `[${bare}]`;
  }
  if (trimmed.startsWith('[') || trimmed.endsWith(']')) {
    throw new Error('PostgreSQL host contains invalid brackets');
  }
  return bare;
}

export function buildPostgresUrl(source: RemoteDatabaseInput) {
  const host = normalizeSafePostgresHost(source.host);
  const port = source.port || 5432;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PostgreSQL port must be a valid TCP port');
  }
  const rawDbName = source.dbName.trim();
  if (!rawDbName) {
    throw new Error('PostgreSQL database name is required');
  }
  const dbName = encodeURIComponent(rawDbName);
  const user = encodeURIComponent(source.user.trim());
  const password = encodeURIComponent(source.password);
  return `postgresql://${user}:${password}@${host}:${port}/${dbName}`;
}

export function persistDatabaseSource(
  source: PostgresDatabaseSource,
  masterSecret?: string,
) {
  mkdirSync(dirname(persistedSourceFile), { recursive: true });
  const secret = resolveMasterSecret(undefined, masterSecret);
  const encryptedPassword = encryptSecretValue(
    source.password,
    secret,
    DATABASE_PASSWORD_SECRET_CONTEXT,
  );
  const payload = `${JSON.stringify(
    {
      provider: source.provider,
      host: source.host,
      port: source.port,
      dbName: source.dbName,
      user: source.user,
      password: encryptedPassword,
      verifiedAt: source.verifiedAt,
    },
    null,
    2,
  )}\n`;
  const tempFile = `${persistedSourceFile}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tempFile, payload, { encoding: 'utf8', mode: 0o600 });
    renameSync(tempFile, persistedSourceFile);
  } catch (error) {
    rmSync(tempFile, { force: true });
    throw error;
  }
}

export function readPersistedDatabaseSource(
  masterSecret?: string,
): PostgresDatabaseSource | null {
  if (!existsSync(persistedSourceFile)) return null;

  let parsed: Partial<PostgresDatabaseSource> | null;
  try {
    parsed = JSON.parse(
      readFileSync(persistedSourceFile, 'utf8'),
    ) as Partial<PostgresDatabaseSource> | null;
  } catch (error) {
    throw new Error(
      `Failed to parse persisted database configuration (${persistedSourceFile}); refusing to fall back to SQLite`,
      { cause: error },
    );
  }
  if (!parsed || parsed.provider !== 'postgresql') {
    throw new Error(
      `Persisted database configuration (${persistedSourceFile}) has an unsupported provider`,
    );
  }
  if (!parsed.host || !parsed.dbName || !parsed.user) {
    throw new Error(
      `Persisted database configuration (${persistedSourceFile}) is incomplete`,
    );
  }
  const secret = resolveMasterSecret(undefined, masterSecret);
  let password: string;
  try {
    password = decryptSecretValue(
      String(parsed.password ?? ''),
      secret,
      DATABASE_PASSWORD_SECRET_CONTEXT,
    );
  } catch (error) {
    throw new Error(
      `Failed to decrypt persisted database password (${persistedSourceFile})`,
      { cause: error },
    );
  }
  return {
    provider: 'postgresql',
    host: String(parsed.host),
    port: Number(parsed.port || 5432),
    dbName: String(parsed.dbName),
    user: String(parsed.user),
    password,
    source: 'setup',
    verifiedAt: parsed.verifiedAt ? String(parsed.verifiedAt) : null,
  };
}

function hasControlCharacter(value: string) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function resolveMasterSecret(config?: ConfigService, explicitSecret?: string) {
  return (
    explicitSecret?.trim() ||
    config?.get<string>('auth.securitySecret')?.trim() ||
    process.env.AUTH_SECURITY_SECRET?.trim() ||
    'icedr-dev-auth-security-secret'
  );
}

export function resolveSqliteFilePath() {
  const configured = process.env.SQLITE_DATABASE_PATH?.trim();
  if (!configured) return defaultSqliteFile;
  return isAbsolute(configured)
    ? configured
    : resolve(workspaceRoot, configured);
}

export function getSqlitePrismaUrl() {
  return `file:${resolveSqliteFilePath().replace(/\\/g, '/')}`;
}
