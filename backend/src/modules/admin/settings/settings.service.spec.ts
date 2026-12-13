import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../database/prisma.service';
import { StorageService } from '../../storage/storage.service';
import { AuthRepository } from '../../auth/core/auth.repository';
import { SettingsRepository } from './settings.repository';
import { SettingsService } from './settings.service';

describe('SettingsService setup status', () => {
  it('returns only readiness state after setup is complete', async () => {
    const config = { get: jest.fn() } as unknown as ConfigService;
    const prisma = {
      $queryRaw: jest.fn(() => Promise.resolve([{ value: 1 }])),
    } as unknown as PrismaService;
    const repository = {
      get: jest.fn(() =>
        Promise.resolve({
          completed: true,
          completedAt: new Date().toISOString(),
        }),
      ),
    } as unknown as SettingsRepository;
    const getStorageSettings = jest.fn();
    const storageService = {
      getSettings: getStorageSettings,
    } as unknown as StorageService;
    const authRepository = {
      getSettings: jest.fn(),
    } as unknown as AuthRepository;
    const service = new SettingsService(
      config,
      prisma,
      repository,
      storageService,
      authRepository,
    );

    await expect(service.getSetupStatus()).resolves.toEqual({
      bootstrapCompleted: true,
      databaseAvailable: true,
      needsSetup: false,
    });
    expect(getStorageSettings).not.toHaveBeenCalled();
  });

  it('returns only public readiness state while setup access is unauthorized', async () => {
    const config = { get: jest.fn() } as unknown as ConfigService;
    const prisma = {
      $queryRaw: jest.fn(() => Promise.resolve([{ value: 1 }])),
    } as unknown as PrismaService;
    const repository = {
      get: jest.fn(() =>
        Promise.resolve({ completed: false, completedAt: null }),
      ),
    } as unknown as SettingsRepository;
    const getStorageSettings = jest.fn();
    const storageService = {
      getSettings: getStorageSettings,
    } as unknown as StorageService;
    const authRepository = {
      getSettings: jest.fn(),
    } as unknown as AuthRepository;
    const service = new SettingsService(
      config,
      prisma,
      repository,
      storageService,
      authRepository,
    );

    await expect(
      service.getSetupStatus({ authorized: false, configured: true }),
    ).resolves.toEqual({
      bootstrapCompleted: false,
      databaseAvailable: true,
      needsSetup: true,
      setupAccess: { authorized: false, configured: true },
    });
    expect(getStorageSettings).not.toHaveBeenCalled();
  });

  it('requires explicit confirmation before migrating to PostgreSQL', async () => {
    const config = { get: jest.fn() } as unknown as ConfigService;
    const migrateToPostgres = jest.fn();
    const prisma = {
      migrateToPostgres,
    } as unknown as PrismaService;
    const repository = {
      get: jest.fn(() =>
        Promise.resolve({ completed: false, completedAt: null }),
      ),
      set: jest.fn(),
    } as unknown as SettingsRepository;
    const storageService = {
      getSettings: jest.fn(),
    } as unknown as StorageService;
    const authRepository = {
      getSettings: jest.fn(),
    } as unknown as AuthRepository;
    const service = new SettingsService(
      config,
      prisma,
      repository,
      storageService,
      authRepository,
    );

    await expect(
      service.verifyDatabase({
        provider: 'postgresql',
        host: 'db.example.com',
        port: 5432,
        dbName: 'icedr',
        user: 'icedr',
        password: 'secret',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(migrateToPostgres).not.toHaveBeenCalled();
  });

  it('treats complete RP settings as configured without the legacy flag', () => {
    const service = createSettingsService();

    expect(
      service.passkeyConfigured({
        origin: 'https://drive.example.com',
        rpId: 'example.com',
        rpName: 'ICEDR',
      }),
    ).toBe(true);
  });

  it('validates RP ID and origin even when the legacy flag is disabled', async () => {
    const setSettings = jest.fn();
    const repository = {
      get: jest.fn(() =>
        Promise.resolve({
          enabled: false,
          origin: 'https://drive.example.com',
          rpId: 'unrelated.example.net',
          rpName: 'ICEDR',
        }),
      ),
      set: setSettings,
    } as unknown as SettingsRepository;
    const service = createSettingsService(repository);

    await expect(service.updatePasskeySettings({})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(setSettings).not.toHaveBeenCalled();
  });

  it.each([
    ['https://user@drive.example.com', 'drive.example.com'],
    ['https://drive.example.com/path', 'drive.example.com'],
    ['https://drive.example.com?tenant=1', 'drive.example.com'],
    ['https://drive.example.com#fragment', 'drive.example.com'],
    ['https://drive.example.com', 'other.example.com'],
    ['https://drive.example.com', 'com'],
    ['ftp://drive.example.com', 'drive.example.com'],
  ])(
    'rejects an unsafe Passkey origin %s with RP ID %s',
    async (origin, rpId) => {
      const setSettings = jest.fn();
      const repository = {
        get: jest.fn(() => Promise.resolve({ origin, rpId, rpName: 'ICEDR' })),
        set: setSettings,
      } as unknown as SettingsRepository;
      const service = createSettingsService(repository);

      await expect(service.updatePasskeySettings({})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(setSettings).not.toHaveBeenCalled();
    },
  );

  it('allows a valid parent-domain registrable suffix RP ID per WebAuthn spec', async () => {
    const setSettings = jest.fn((_parent, _meta, value) =>
      Promise.resolve(value),
    );
    const repository = {
      get: jest.fn(() =>
        Promise.resolve({
          origin: 'https://drive.example.com',
          rpId: 'example.com',
          rpName: 'ICEDR',
        }),
      ),
      set: setSettings,
    } as unknown as SettingsRepository;
    const service = createSettingsService(repository);

    await expect(service.updatePasskeySettings({})).resolves.toMatchObject({
      origin: 'https://drive.example.com',
      rpId: 'example.com',
    });
  });

  it('allows localhost development origin http://localhost:13000 and normalizes trailing slash', async () => {
    const setSettings = jest.fn((_parent, _meta, value) =>
      Promise.resolve(value),
    );
    const repository = {
      get: jest.fn(() =>
        Promise.resolve({
          origin: 'http://localhost:13000/',
          rpId: 'LOCALHOST.',
          rpName: 'ICEDR',
        }),
      ),
      set: setSettings,
    } as unknown as SettingsRepository;
    const service = createSettingsService(repository);

    await expect(service.updatePasskeySettings({})).resolves.toMatchObject({
      origin: 'http://localhost:13000',
      rpId: 'localhost',
    });
  });

  it.each([
    ['http://127.0.0.1:13000', '127.0.0.1'],
    ['http://[::1]:13000', '::1'],
    ['https://app.co.uk', 'co.uk'],
    ['https://team.github.io', 'github.io'],
  ])(
    'rejects non-compliant WebAuthn IP or public-suffix RP ID (%s / %s)',
    async (origin, rpId) => {
      const setSettings = jest.fn();
      const repository = {
        get: jest.fn(() => Promise.resolve({ origin, rpId, rpName: 'ICEDR' })),
        set: setSettings,
      } as unknown as SettingsRepository;
      const service = createSettingsService(repository);

      await expect(service.updatePasskeySettings({})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(setSettings).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['https://example.com'],
    ['-bad.example'],
    ['example..com'],
    Array.from({ length: 33 }, (_, index) => `domain${index}.example`),
  ])(
    'rejects invalid OAuth domain restrictions instead of dropping them: %s',
    async (...domains) => {
      const setSettings = jest.fn();
      const repository = {
        get: jest.fn().mockResolvedValue({ providers: [] }),
        set: setSettings,
      } as unknown as SettingsRepository;
      const service = createSettingsService(repository);
      await expect(
        service.createOAuthProvider({
          enabled: false,
          allowedEmailDomains: domains,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(setSettings).not.toHaveBeenCalled();
    },
  );

  it('validates nonempty URLs in drafts while allowing incomplete drafts', async () => {
    const setSettings = jest.fn((_parent, _meta, value) =>
      Promise.resolve(value),
    );
    const repository = {
      get: jest.fn().mockResolvedValue({ providers: [] }),
      set: setSettings,
    } as unknown as SettingsRepository;
    const service = createSettingsService(repository);
    await expect(
      service.createOAuthProvider({ enabled: false, issuerUrl: 'not-a-url' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(setSettings).not.toHaveBeenCalled();
    await expect(
      service.createOAuthProvider({
        enabled: false,
        issuerUrl: '',
        clientId: '',
      }),
    ).resolves.toMatchObject({ enabled: false, configured: false });
  });

  it('does not inherit the legacy environment secret when adding a public client', async () => {
    const previousSecret = process.env.ICA_OAUTH_CLIENT_SECRET;
    process.env.ICA_OAUTH_CLIENT_SECRET = 'legacy-provider-secret';
    try {
      const repository = {
        get: jest.fn().mockResolvedValue({ providers: [] }),
        set: jest.fn(),
      } as unknown as SettingsRepository;
      const service = createSettingsService(repository);
      await expect(
        service.createOAuthProvider({
          providerKey: 'oidc',
          clientId: 'public-client',
          issuerUrl: 'https://issuer.example',
          enabled: true,
        }),
      ).resolves.toMatchObject({ clientSecretConfigured: false });
    } finally {
      if (previousSecret === undefined)
        delete process.env.ICA_OAUTH_CLIENT_SECRET;
      else process.env.ICA_OAUTH_CLIENT_SECRET = previousSecret;
    }
  });

  it('rejects a stale OAuth store instead of overwriting a concurrent addition', async () => {
    const concurrentStore = {
      providers: [{ id: 'concurrent', enabled: false }],
    };
    const setSettings = jest.fn(
      async (
        _parent,
        _meta,
        value,
        validate?: (tx: never, previous: unknown) => Promise<void>,
      ) => {
        if (validate) await validate({} as never, concurrentStore);
        return value as unknown;
      },
    );
    const getSettings = jest.fn().mockResolvedValue({ providers: [] });
    const repository = {
      get: getSettings,
      set: setSettings,
    } as unknown as SettingsRepository;
    const service = createSettingsService(repository);
    await expect(
      service.createOAuthProvider({ id: 'new-provider', enabled: false }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(concurrentStore.providers).toEqual([
      { id: 'concurrent', enabled: false },
    ]);
    getSettings.mockResolvedValue(concurrentStore);
    await expect(
      service.createOAuthProvider({ id: 'new-provider', enabled: false }),
    ).resolves.toMatchObject({ id: 'new-provider' });
    const saved = setSettings.mock.lastCall?.[2] as {
      providers: Array<{ id: string }>;
    };
    expect(saved.providers.map((provider) => provider.id)).toEqual([
      'concurrent',
      'new-provider',
    ]);
  });

  it('prevents deleting the final active OAuth provider when it is the only login method', async () => {
    const provider = {
      id: 'provider-1',
      enabled: true,
      providerKey: 'google' as const,
      displayName: 'Google',
      providerProfile: 'oidc' as const,
      issuerUrl: 'https://accounts.google.com',
      authorizationUrl: '',
      tokenUrl: '',
      userinfoUrl: '',
      clientId: 'client-id',
      clientSecret: '',
      audience: '',
      scopes: 'openid email profile',
      redirectUri: 'https://drive.example.com/callback',
      allowSignup: true,
      linkByVerifiedEmail: true,
      requireVerifiedEmail: true,
      allowedEmailDomains: [],
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    };
    const setSettings = jest.fn();
    const repository = {
      get: jest.fn(() => Promise.resolve({ providers: [provider] })),
      set: setSettings,
    } as unknown as SettingsRepository;
    const authRepository = {
      getSettings: jest.fn(() =>
        Promise.resolve({
          localEnabled: false,
          oauthEnabled: true,
          passkeyEnabled: false,
          updatedAt: new Date(0).toISOString(),
        }),
      ),
    } as unknown as AuthRepository;
    const service = createSettingsService(repository, authRepository);

    await expect(service.deleteOAuthProvider(provider.id)).rejects.toThrow(
      'The last active OAuth provider cannot be removed while OAuth is the only enabled login method',
    );
    expect(setSettings).not.toHaveBeenCalled();
  });
});

describe('SettingsService mail settings RFC compliance', () => {
  it('normalizes legacy mail JSON records without securityMode or providerPreset', async () => {
    const repository = {
      get: jest.fn().mockResolvedValue({
        enabled: true,
        host: 'smtp.mx.cloudflare.net',
        port: 465,
        secure: true,
        username: 'api_token',
        password: '',
        fromName: 'ICEDR',
        fromEmail: 'noreply@example.com',
        replyTo: '',
        verifiedAt: null,
      }),
      set: jest.fn(),
    } as unknown as SettingsRepository;
    const service = createSettingsService(repository);

    const loaded = await service.getMailSettings();
    expect(loaded.securityMode).toBe('tls');
    expect(loaded.secure).toBe(true);
    expect(loaded.providerPreset).toBe('cloudflare-email');
    expect(loaded.authMethod).toBe('auto');
    expect(loaded.ehloDomain).toBe('');
    expect(loaded.envelopeFrom).toBe('');
  });

  it('rejects contradictory securityMode/secure flags, plaintext auth, and production public plaintext IPs', async () => {
    const repository = {
      get: jest.fn().mockResolvedValue({
        enabled: false,
        host: '',
        port: 587,
        securityMode: 'starttls',
        secure: false,
        username: '',
        password: '',
        fromName: 'ICEDR',
        fromEmail: '',
        replyTo: '',
        verifiedAt: null,
      }),
      set: jest.fn(),
    } as unknown as SettingsRepository;
    const prodConfig = {
      get: jest.fn((key: string) =>
        key === 'app.production' ? true : undefined,
      ),
    } as unknown as ConfigService;
    const service = new SettingsService(
      prodConfig,
      { $queryRaw: jest.fn() } as unknown as PrismaService,
      repository,
      { getSettings: jest.fn() } as unknown as StorageService,
      { getSettings: jest.fn() } as unknown as AuthRepository,
    );

    const expectBadRequestCode = async (
      action: Promise<unknown>,
      code: string,
    ) => {
      let caught: unknown;
      try {
        await action;
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BadRequestException);
      expect((caught as BadRequestException).getResponse()).toMatchObject({
        code,
      });
    };

    await expectBadRequestCode(
      service.previewMailSettings({
        enabled: true,
        host: 'smtp.mx.cloudflare.net',
        port: 465,
        securityMode: 'tls',
        secure: false,
        fromEmail: 'noreply@example.com',
      }),
      'MAIL_SECURITY_MODE_CONFLICT',
    );

    await expectBadRequestCode(
      service.previewMailSettings({
        enabled: true,
        host: '10.0.0.25',
        port: 25,
        securityMode: 'none',
        username: 'relay-user',
        password: 'secret',
        fromEmail: 'noreply@example.com',
      }),
      'MAIL_PLAINTEXT_AUTH_FORBIDDEN',
    );

    await expectBadRequestCode(
      service.previewMailSettings({
        enabled: true,
        host: '203.0.113.10',
        port: 25,
        securityMode: 'none',
        fromEmail: 'noreply@example.com',
      }),
      'MAIL_PLAINTEXT_PUBLIC_FORBIDDEN',
    );

    await expect(
      service.previewMailSettings({
        enabled: true,
        host: '10.0.0.25',
        port: 25,
        securityMode: 'none',
        fromEmail: 'noreply@example.com',
      }),
    ).resolves.toMatchObject({
      host: '10.0.0.25',
      port: 25,
      securityMode: 'none',
      secure: false,
    });
  });

  it('encrypts password and omits clearPassword when saving Cloudflare Email Service settings', async () => {
    let persisted: Record<string, unknown> | null = null;
    const repository = {
      get: jest.fn().mockResolvedValue({
        enabled: false,
        host: '',
        port: 587,
        securityMode: 'starttls',
        secure: false,
        username: '',
        password: '',
        fromName: 'ICEDR',
        fromEmail: '',
        replyTo: '',
        verifiedAt: null,
      }),
      set: jest.fn((_parent, _meta, value: Record<string, unknown>) => {
        persisted = value;
        return Promise.resolve(value);
      }),
    } as unknown as SettingsRepository;
    const service = createSettingsService(repository);

    const saved = await service.updateMailSettings({
      enabled: true,
      providerPreset: 'cloudflare-email',
      host: 'smtp.mx.cloudflare.net',
      port: 465,
      securityMode: 'tls',
      username: 'api_token',
      password: 'cf-api-token-value',
      ehloDomain: 'mail.example.com',
      fromName: 'ICEDR Mail',
      fromEmail: 'noreply@example.com',
      envelopeFrom: 'bounces@example.com',
    });

    expect(saved).toMatchObject({
      enabled: true,
      providerPreset: 'cloudflare-email',
      host: 'smtp.mx.cloudflare.net',
      port: 465,
      securityMode: 'tls',
      secure: true,
      username: 'api_token',
      ehloDomain: 'mail.example.com',
      envelopeFrom: 'bounces@example.com',
      configured: true,
      passwordConfigured: true,
    });
    expect(saved).not.toHaveProperty('password');
    expect(persisted).not.toBeNull();
    expect(persisted).not.toHaveProperty('clearPassword');
    expect(persisted?.['password']).not.toBe('cf-api-token-value');
  });
});

function createSettingsService(
  repository?: SettingsRepository,
  authRepository?: AuthRepository,
) {
  const config = {
    get: jest.fn((key: string) =>
      key === 'api.corsOrigin' ? 'https://drive.example.com' : undefined,
    ),
  } as unknown as ConfigService;
  const prisma = {
    $queryRaw: jest.fn(() => Promise.resolve([{ value: 1 }])),
  } as unknown as PrismaService;
  const settingsRepository =
    repository ??
    ({
      get: jest.fn(),
      set: jest.fn(),
    } as unknown as SettingsRepository);
  const storageService = {
    getSettings: jest.fn(),
  } as unknown as StorageService;
  const authSettingsRepository =
    authRepository ??
    ({
      getSettings: jest.fn(),
    } as unknown as AuthRepository);
  return new SettingsService(
    config,
    prisma,
    settingsRepository,
    storageService,
    authSettingsRepository,
  );
}
