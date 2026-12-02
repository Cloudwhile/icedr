import {
  BadRequestException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthController } from './auth.controller';
import { CURRENT_LEGAL_CONSENT_VERSION } from './auth.dto';
import { AuthRepository } from './auth.repository';
import { AuthService } from './auth.service';

jest.mock('../../../extensions/oauth/oauth-provider-adapters', () => ({
  __esModule: true,
  createOAuthProviderAdapter: jest.fn(),
  createOAuthRequestState: jest.fn(),
}));

jest.mock('openid-client', () => ({
  __esModule: true,
}));

function createBaseUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user_1',
    email: 'member@example.com',
    displayName: 'Member',
    role: 'member' as const,
    avatarUrl: null,
    locale: null,
    theme: null,
    timezone: null,
    emailVerified: false,
    emailVerifiedAt: null,
    legalConsentVersion: null,
    legalConsentAcceptedAt: null,
    createdAt: new Date(0).toISOString(),
    ...overrides,
  };
}

function createAuthServiceHarness(
  options: {
    localSignupEnabled?: boolean;
    mailConfigured?: boolean;
    user?: ReturnType<typeof createBaseUser>;
  } = {},
) {
  const user = options.user ?? createBaseUser();
  let emailChallenge: {
    id: string;
    userId: string;
    challenge: string;
    expiresAt: Date;
    usedAt: Date | null;
    attemptCount: number;
  } | null = null;

  const repository = {
    getSettings: jest.fn(() =>
      Promise.resolve({
        localEnabled: true,
        localSignupEnabled: options.localSignupEnabled ?? false,
        oauthEnabled: false,
        passkeyEnabled: false,
        minimumAuthenticationMethods: 1,
        updatedAt: new Date(0).toISOString(),
      }),
    ),
    findUserByEmail: jest.fn(() => Promise.resolve(null)),
    findAnyUserByEmail: jest.fn(() => Promise.resolve(null)),
    createUser: jest.fn((input: Record<string, unknown>) =>
      Promise.resolve({
        ...createBaseUser({
          email: input.email,
          displayName: input.displayName,
          emailVerified: Boolean(input.emailVerifiedAt),
          emailVerifiedAt: input.emailVerifiedAt
            ? (input.emailVerifiedAt as Date).toISOString()
            : null,
          legalConsentVersion: input.legalConsentVersion ?? null,
          legalConsentAcceptedAt: input.legalConsentAcceptedAt
            ? (input.legalConsentAcceptedAt as Date).toISOString()
            : null,
        }),
      }),
    ),
    createSession: jest.fn(() => Promise.resolve()),
    findSessionByTokenHash: jest.fn(() =>
      Promise.resolve({
        tokenHash: 'session-hash',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        user,
      }),
    ),
    updateUserProfile: jest.fn((_id: string, data: Record<string, unknown>) =>
      Promise.resolve({ ...user, ...data }),
    ),
    recordLegalConsent: jest.fn(
      (_id: string, version: string, acceptedAt: Date) =>
        Promise.resolve({
          ...user,
          legalConsentVersion: version,
          legalConsentAcceptedAt: acceptedAt.toISOString(),
        }),
    ),
    createEmailVerificationChallenge: jest.fn(
      (input: {
        userId: string;
        email: string;
        codeHash: string;
        expiresAt: Date;
      }) => {
        emailChallenge = {
          id: 'challenge_1',
          userId: input.userId,
          challenge: input.codeHash,
          expiresAt: input.expiresAt,
          usedAt: null,
          attemptCount: 0,
        };
        return Promise.resolve();
      },
    ),
    findLatestEmailVerificationChallenge: jest.fn(() =>
      Promise.resolve(emailChallenge),
    ),
    incrementEmailVerificationAttempts: jest.fn(() => {
      if (emailChallenge) {
        emailChallenge.attemptCount += 1;
        return Promise.resolve(emailChallenge.attemptCount);
      }
      return Promise.resolve(0);
    }),
    consumeEmailVerificationChallenge: jest.fn(() => {
      if (!emailChallenge || emailChallenge.usedAt) {
        return Promise.resolve(false);
      }
      emailChallenge.usedAt = new Date();
      return Promise.resolve(true);
    }),
    markEmailVerified: jest.fn((_id: string, verifiedAt: Date) =>
      Promise.resolve({
        ...user,
        emailVerified: true,
        emailVerifiedAt: verifiedAt.toISOString(),
      }),
    ),
    consumeRateLimit: jest.fn(() => Promise.resolve({ allowed: true })),
  };

  const settingsService = {
    getOAuthSettings: jest.fn(() => Promise.resolve({ enabled: false })),
    getPasskeySettings: jest.fn(() =>
      Promise.resolve({ origin: '', rpId: '', rpName: '' }),
    ),
    oauthConfigured: jest.fn(() => false),
    passkeyConfigured: jest.fn(() => false),
    mailConfigured: jest.fn(
      (mail: { enabled?: boolean; host?: string; fromAddress?: string }) =>
        Boolean(mail?.enabled && mail?.host && mail?.fromAddress),
    ),
    getMailSettings: jest.fn(() =>
      Promise.resolve(
        options.mailConfigured
          ? {
              enabled: true,
              host: 'smtp.example.com',
              port: 587,
              fromAddress: 'noreply@example.com',
            }
          : {
              enabled: false,
              host: '',
              port: 587,
              fromAddress: '',
            },
      ),
    ),
  };

  const mailService = {
    sendPasswordReset: jest.fn(() => Promise.resolve()),
    sendEmailVerificationCode: jest.fn(() => Promise.resolve()),
    sendSecurityNotification: jest.fn(() => Promise.resolve()),
  };

  const authAuditService = {
    record: jest.fn(() => Promise.resolve()),
    recordSuccess: jest.fn(() => Promise.resolve()),
  };

  const service = new AuthService(
    repository as never,
    settingsService as never,
    { get: jest.fn(() => undefined) } as never,
    mailService as never,
    authAuditService as never,
    { requireCompleted: jest.fn(() => Promise.resolve()) } as never,
  );

  return {
    service,
    repository,
    settingsService,
    mailService,
    authAuditService,
  };
}

describe('Wave 4 Auth security and verification flows', () => {
  it('blocks public local registration when localSignupEnabled is false', async () => {
    const { service, repository } = createAuthServiceHarness({
      localSignupEnabled: false,
    });

    await expect(
      service.register({
        email: 'new@example.com',
        password: 'password123',
        displayName: 'New User',
        legalConsentVersion: CURRENT_LEGAL_CONSENT_VERSION,
      }),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'AUTH_LOCAL_SIGNUP_DISABLED' },
    });
    expect(repository.createUser).not.toHaveBeenCalled();
  });

  it('requires current legalConsentVersion on public registration and creates unverified user', async () => {
    const { service, repository, authAuditService } = createAuthServiceHarness({
      localSignupEnabled: true,
    });

    await expect(
      service.register({
        email: 'new@example.com',
        password: 'password123',
        displayName: 'New User',
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'AUTH_LEGAL_CONSENT_REQUIRED' },
    });

    const session = await service.register({
      email: 'new@example.com',
      password: 'password123',
      displayName: 'New User',
      legalConsentVersion: CURRENT_LEGAL_CONSENT_VERSION,
    });

    expect(session.user.emailVerified).toBe(false);
    expect(session.user.legalConsentVersion).toBe(
      CURRENT_LEGAL_CONSENT_VERSION,
    );
    expect(repository.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        emailVerifiedAt: null,
        legalConsentVersion: CURRENT_LEGAL_CONSENT_VERSION,
        legalConsentAcceptedAt: expect.any(Date) as unknown,
      }),
    );
    expect(authAuditService.recordSuccess).toHaveBeenCalledWith(
      'auth.registered',
      expect.objectContaining({ email: 'new@example.com' }),
      expect.objectContaining({
        metadata: { legalConsentVersion: CURRENT_LEGAL_CONSENT_VERSION },
      }),
    );
  });

  it('records authenticated legal consent and audits the accepted version', async () => {
    const { service, repository, authAuditService } =
      createAuthServiceHarness();

    await expect(
      service.acceptLegalConsent({ version: '1999-01-01' }, 'Bearer tok'),
    ).rejects.toBeInstanceOf(BadRequestException);

    const updated = await service.acceptLegalConsent(
      { version: CURRENT_LEGAL_CONSENT_VERSION },
      'Bearer tok',
    );
    expect(updated.legalConsentVersion).toBe(CURRENT_LEGAL_CONSENT_VERSION);
    expect(repository.recordLegalConsent).toHaveBeenCalledWith(
      'user_1',
      CURRENT_LEGAL_CONSENT_VERSION,
      expect.any(Date),
    );
    expect(authAuditService.recordSuccess).toHaveBeenCalledWith(
      'auth.legal_consent_accepted',
      expect.objectContaining({ id: 'user_1' }),
      expect.objectContaining({
        metadata: { legalConsentVersion: CURRENT_LEGAL_CONSENT_VERSION },
      }),
    );
  });

  it('verifies user email with an SMTP 6-character OTP and fails fast when mail is unconfigured', async () => {
    const unconfigured = createAuthServiceHarness({ mailConfigured: false });
    await expect(
      unconfigured.service.requestEmailVerification({}, 'Bearer tok'),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: 'MAIL_NOT_CONFIGURED' },
    });

    const configured = createAuthServiceHarness({ mailConfigured: true });
    const req = await configured.service.requestEmailVerification(
      {},
      'Bearer tok',
    );
    expect(req.configured).toBe(true);
    expect(req.alreadyVerified).toBeFalsy();
    expect(
      configured.mailService.sendEmailVerificationCode,
    ).toHaveBeenCalledTimes(1);
    const sentPayload = (
      configured.mailService.sendEmailVerificationCode.mock
        .calls[0] as unknown[]
    )[0] as { code: string };

    const verified = await configured.service.confirmEmailVerification(
      { code: sentPayload.code },
      'Bearer tok',
    );
    expect(verified.emailVerified).toBe(true);
    expect(configured.repository.markEmailVerified).toHaveBeenCalledTimes(1);
    expect(configured.authAuditService.recordSuccess).toHaveBeenCalledWith(
      'auth.email_verified',
      expect.objectContaining({ id: 'user_1' }),
      expect.any(Object),
    );
  });

  it('fails fast with 503 MAIL_NOT_CONFIGURED on password reset when SMTP is unconfigured', async () => {
    const { service } = createAuthServiceHarness({ mailConfigured: false });

    await expect(
      service.requestPasswordReset({ email: 'member@example.com' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(
      service.requestPasswordReset({ email: 'member@example.com' }),
    ).rejects.toMatchObject({
      response: { code: 'MAIL_NOT_CONFIGURED' },
    });
  });

  it('allows owner role in requireAdminSession', async () => {
    const { service } = createAuthServiceHarness({
      user: createBaseUser({ role: 'owner' }),
    });
    const session = await service.requireAdminSession('Bearer tok');
    expect(session.user.role).toBe('owner');
  });

  it('restricts avatarUrl to bounded raster data URIs and rejects external URLs', async () => {
    const { service } = createAuthServiceHarness();
    const tinyPng = `data:image/png;base64,${Buffer.from('png').toString('base64')}`;

    await expect(
      service.updateCurrentUser({ avatarUrl: tinyPng }, 'Bearer tok'),
    ).resolves.toMatchObject({ avatarUrl: tinyPng });

    await expect(
      service.updateCurrentUser(
        { avatarUrl: 'https://tracker.example/pixel.png' },
        'Bearer tok',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.updateCurrentUser(
        { avatarUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
        'Bearer tok',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('unconditionally neutralizes unverified local credentials including passkeys on OAuth linking', async () => {
    const tx = {
      userIdentity: {
        upsert: jest.fn(() => Promise.resolve({ userId: 'user_1' })),
        deleteMany: jest.fn(() => Promise.resolve({ count: 1 })),
      },
      user: {
        findUnique: jest.fn(() =>
          Promise.resolve({
            email: 'victim@example.com',
            emailVerifiedAt: null,
            role: 'member',
          }),
        ),
        update: jest.fn(() => Promise.resolve({})),
      },
      authPasskey: {
        deleteMany: jest.fn(() => Promise.resolve({ count: 2 })),
      },
      authRecoveryCode: {
        deleteMany: jest.fn(() => Promise.resolve({ count: 8 })),
      },
      authSession: {
        deleteMany: jest.fn(() => Promise.resolve({ count: 3 })),
      },
      authStepUpToken: {
        deleteMany: jest.fn(() => Promise.resolve({ count: 1 })),
      },
      authOAuthExchangeCode: {
        deleteMany: jest.fn(() => Promise.resolve({ count: 1 })),
      },
      shareAccessSession: {
        deleteMany: jest.fn(() => Promise.resolve({ count: 1 })),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        (cb: (transaction: typeof tx) => Promise<unknown>) => cb(tx),
      ),
      isSqlite: jest.fn(() => false),
      $queryRawUnsafe: jest.fn(() =>
        Promise.resolve([
          {
            id: 'user_1',
            email: 'victim@example.com',
            display_name: 'Victim',
            role: 'member',
            avatar_url: null,
            locale: null,
            theme: null,
            timezone: null,
            email_verified_at: new Date(),
            legal_consent_version: null,
            legal_consent_accepted_at: null,
            created_at: new Date(0),
            updated_at: new Date(0),
          },
        ]),
      ),
    };
    const repo = new AuthRepository(prisma as never);

    const linked = await repo.linkOAuthIdentity({
      userId: 'user_1',
      provider: 'oidc:https://idp.example',
      subject: 'sub-1',
      emailSource: 'provider',
      emailVerified: true,
      neutralizeUnverifiedLocal: true,
    });

    expect(linked.emailVerified).toBe(true);
    expect(tx.userIdentity.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user_1', provider: 'local' },
    });
    expect(tx.authPasskey.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user_1' },
    });
    expect(tx.authRecoveryCode.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user_1' },
    });
    expect(tx.authSession.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user_1' },
    });
    expect(tx.authStepUpToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user_1' },
    });
    expect(tx.authOAuthExchangeCode.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user_1' },
    });
    expect(tx.shareAccessSession.deleteMany).toHaveBeenCalledWith({
      where: { identityType: 'ica', email: 'victim@example.com' },
    });
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user_1' },
        data: expect.objectContaining({
          emailVerifiedAt: expect.any(Date) as unknown,
        }) as unknown,
      }),
    );
  });

  it('redirects OAuth GET callback errors to frontend and clears cookies', async () => {
    const authService = {
      handleOAuthCallback: jest.fn(() =>
        Promise.reject(
          new UnauthorizedException({
            code: 'OAUTH_STATE_INVALID',
            message: 'OAuth state expired',
          }),
        ),
      ),
      resolveOAuthCallbackFlow: jest.fn(() => Promise.resolve('login')),
      buildOAuthFrontendErrorUrl: jest.fn(
        () => 'https://drive.example/login?oauthError=OAUTH_STATE_INVALID',
      ),
    };
    const controller = new AuthController(authService as never, {} as never);
    const append = jest.fn();
    const redirect = jest.fn();
    const request = {
      protocol: 'https',
      originalUrl: '/api/auth/oauth/callback?state=bad&error=access_denied',
      get: jest.fn(() => 'drive.example'),
      headers: {},
    } as unknown as Request;
    const response = {
      append,
      redirect,
    } as unknown as Response;

    await controller.oauthCallback(request, response);

    const setCookies = (append.mock.calls as Array<[unknown, unknown]>)
      .filter((call) => call[0] === 'Set-Cookie')
      .map((call) => String(call[1]));
    expect(
      setCookies.some(
        (header) =>
          header.startsWith('icedr_oauth_flow=;') &&
          header.includes('Max-Age=0'),
      ),
    ).toBe(true);
    expect(
      setCookies.some(
        (header) =>
          header.startsWith('icedr_oauth_exchange=;') &&
          header.includes('Max-Age=0'),
      ),
    ).toBe(true);
    expect(redirect).toHaveBeenCalledWith(
      302,
      'https://drive.example/login?oauthError=OAUTH_STATE_INVALID',
    );
  });
});
