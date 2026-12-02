import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isEncryptedSecret } from '../common/security/secret-cipher';

describe('database-url', () => {
  const originalDataDir = process.env.ICEDR_DATA_DIR;
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'icedr-db-url-'));
    process.env.ICEDR_DATA_DIR = tempDir;
    jest.resetModules();
  });

  afterEach(() => {
    if (originalDataDir === undefined) {
      delete process.env.ICEDR_DATA_DIR;
    } else {
      process.env.ICEDR_DATA_DIR = originalDataDir;
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  function loadModule(): typeof import('./database-url') {
    return jest.requireActual<typeof import('./database-url')>(
      './database-url',
    );
  }

  it('encodes dbName, brackets IPv6 literals, and rejects URL injection or blocked metadata hosts', () => {
    const { buildPostgresUrl } = loadModule();

    expect(
      buildPostgresUrl({
        host: '::1',
        port: 5432,
        dbName: 'icedr?sslmode=disable',
        user: 'admin',
        password: 'p@ss/word',
      }),
    ).toBe(
      'postgresql://admin:p%40ss%2Fword@[::1]:5432/icedr%3Fsslmode%3Ddisable',
    );

    expect(() =>
      buildPostgresUrl({
        host: 'db.internal@evil.example',
        port: 5432,
        dbName: 'icedr',
        user: 'admin',
        password: 'secret',
      }),
    ).toThrow(/invalid characters/i);

    expect(() =>
      buildPostgresUrl({
        host: '169.254.169.254',
        port: 5432,
        dbName: 'icedr',
        user: 'admin',
        password: 'secret',
      }),
    ).toThrow(/blocked/i);

    expect(() =>
      buildPostgresUrl({
        host: 'metadata.google.internal',
        port: 5432,
        dbName: 'icedr',
        user: 'admin',
        password: 'secret',
      }),
    ).toThrow(/blocked/i);
  });

  it('encrypts persisted PostgreSQL passwords at rest and reads legacy plaintext passwords', () => {
    const { persistDatabaseSource, readPersistedDatabaseSource } = loadModule();
    const secret = 'test-master-secret-at-least-32-chars-long';

    persistDatabaseSource(
      {
        provider: 'postgresql',
        host: 'postgres.internal',
        port: 5432,
        dbName: 'icedr',
        user: 'icedr',
        password: 'super-secret-db-password',
        source: 'setup',
        verifiedAt: '2026-12-02T00:00:00.000Z',
      },
      secret,
    );

    const raw = JSON.parse(
      readFileSync(join(tempDir, 'database-source.json'), 'utf8'),
    ) as { password: string };
    expect(isEncryptedSecret(raw.password)).toBe(true);
    expect(raw.password).not.toContain('super-secret-db-password');

    const loaded = readPersistedDatabaseSource(secret);
    expect(loaded?.password).toBe('super-secret-db-password');

    // Legacy plaintext format remains readable for backward compatibility
    writeFileSync(
      join(tempDir, 'database-source.json'),
      JSON.stringify({
        provider: 'postgresql',
        host: 'postgres.internal',
        port: 5432,
        dbName: 'icedr',
        user: 'icedr',
        password: 'legacy-plaintext-password',
        verifiedAt: null,
      }),
      'utf8',
    );
    expect(readPersistedDatabaseSource(secret)?.password).toBe(
      'legacy-plaintext-password',
    );
  });

  it('throws loudly when database-source.json is corrupted instead of falling back to SQLite', () => {
    const { readPersistedDatabaseSource } = loadModule();
    writeFileSync(join(tempDir, 'database-source.json'), '{truncated', 'utf8');

    expect(() => readPersistedDatabaseSource('test-secret')).toThrow(
      /refusing to fall back to SQLite/i,
    );
  });
});
