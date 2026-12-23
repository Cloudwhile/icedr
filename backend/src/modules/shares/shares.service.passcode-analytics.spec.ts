import {
  createDto,
  createSharesServiceHarness,
  type SharesServiceHarness,
} from './shares.service.spec-harness';

describe('SharesService passcode authentication and share analytics', () => {
  let expectShareError: SharesServiceHarness['expectShareError'];
  let repository: SharesServiceHarness['repository'];
  let service: SharesServiceHarness['service'];

  beforeEach(() => {
    ({ expectShareError, repository, service } = createSharesServiceHarness());
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('hashes share passcodes at creation, strips secrets from all payloads, and gates content behind passcode verification and wait timer', async () => {
    jest.useFakeTimers();
    const created = await service.createShare({
      ...createDto(),
      policy: {
        ...createDto().policy,
        passcode: 'Ice2026!',
        waitValue: 20,
        speedValue: 256,
        maxViews: 5,
        maxDownloads: 3,
      },
    });

    expect(created.policy).not.toHaveProperty('passcode');
    expect(created.policy).not.toHaveProperty('passcodeHash');
    expect(created.policy).not.toHaveProperty('passcodeSalt');
    expect(created.downloadPolicy).toMatchObject({
      requiresAccessSession: true,
      requiresPasscode: true,
    });

    const management = await service.getManagedShare(created.token, {
      actorRole: 'admin',
      actorUserId: 'admin-1',
    });
    expect(management.policy).not.toHaveProperty('passcode');
    expect(management.policy).not.toHaveProperty('passcodeHash');
    expect(management.policy).not.toHaveProperty('passcodeSalt');

    // Locked public payload hides shared member tree and does not consume views
    const locked = await service.getShare(created.token);
    expect(locked.rootItemIds).toEqual([]);
    expect(locked).not.toHaveProperty('items');
    await expect(repository.countAuditEvents('share.viewed')).resolves.toBe(0);

    // Anonymous access session and bare accountUser cannot bypass passcode gate
    await expectShareError(
      service.createAnonymousAccessSession(created.token),
      'SHARE_PASSCODE_REQUIRED',
    );
    const stillLockedWithAccount = await service.getShare(
      created.token,
      {},
      {
        accountUser: {
          id: 'user-1',
          avatarUrl: null,
          displayName: 'Signed-in User',
          email: 'user@example.com',
          emailVerified: true,
        },
        actor: 'account',
      },
    );
    expect(stillLockedWithAccount).not.toHaveProperty('items');

    // Wrong passcode fails with SHARE_PASSCODE_INVALID and records audit event
    await expectShareError(
      service.verifyPasscodeAccessSession(
        created.token,
        { passcode: 'wrong-code' },
        {
          ip: '203.0.113.40',
          userAgent: 'jest-visitor',
        },
      ),
      'SHARE_PASSCODE_INVALID',
    );
    await expect(
      repository.countShareAuditEvents(
        created.token,
        'share.access_code_failed',
      ),
    ).resolves.toBe(1);

    // Correct passcode creates passcode access session and unlocks items
    const passcodeSession = await service.verifyPasscodeAccessSession(
      created.token,
      { passcode: 'Ice2026!' },
      {
        ip: '203.0.113.40',
        userAgent: 'jest-visitor',
      },
    );
    expect(passcodeSession).toMatchObject({
      identityType: 'passcode',
      waitSeconds: 20,
      speedLimit: { value: 256, unit: 'KiB/s' },
    });

    // Server enforces waitSeconds=20 before unlocking share content
    const stillWaiting = await service.getShare(
      created.token,
      { ip: '203.0.113.40', userAgent: 'jest-visitor' },
      {
        accessSessionId: passcodeSession.sessionId,
      },
    );
    expect(stillWaiting).not.toHaveProperty('items');

    jest.advanceTimersByTime(20_000);
    const unlocked = await service.getShare(
      created.token,
      { ip: '203.0.113.40', userAgent: 'jest-visitor' },
      {
        accessSessionId: passcodeSession.sessionId,
      },
    );
    expect('items' in unlocked && unlocked.items[0]?.id).toBe('roadmap');
  });

  it('upgrades a passcode-verified session to ICA bypass perks when the visitor is also signed into a verified ICEDR account', async () => {
    const created = await service.createShare({
      ...createDto(),
      policy: {
        ...createDto().policy,
        passcode: 'FastPass9',
        waitValue: 45,
        speedValue: 128,
      },
    });

    const session = await service.verifyPasscodeAccessSession(
      created.token,
      { passcode: 'FastPass9' },
      { ip: '203.0.113.55', userAgent: 'jest-ica' },
      {
        id: 'ica-member',
        avatarUrl: null,
        displayName: 'ICA Member',
        email: 'member@icedr.test',
        emailVerified: true,
      },
    );

    expect(session.identityType).toBe('ica');
    expect(session.waitSeconds).toBe(0);
    expect(session.speedLimit).toBeNull();
    expect(session.policyDecision).toMatchObject({
      bypassSpeedLimit: true,
      bypassWait: true,
    });
  });

  it('aggregates funnel conversion, quota meters, identity breakdown, 7-day trend, and security incidents in getShareAnalytics', async () => {
    const created = await service.createShare({
      ...createDto(),
      policy: {
        ...createDto().policy,
        passcode: 'Analytic8',
        maxViews: 10,
        maxDownloads: 4,
      },
    });

    await expectShareError(
      service.verifyPasscodeAccessSession(created.token, {
        passcode: 'bad-pass',
      }),
      'SHARE_PASSCODE_INVALID',
    );

    const session = await service.verifyPasscodeAccessSession(created.token, {
      passcode: 'Analytic8',
    });
    await service.getShare(
      created.token,
      {},
      { accessSessionId: session.sessionId },
    );
    await service.createPreviewIntent(
      created.token,
      'roadmap',
      session.sessionId,
    );

    const downloadIntent = await service.createDownloadIntent(
      created.token,
      'roadmap',
      session.sessionId,
    );
    await expect(
      service.downloadSharedNode(
        created.token,
        'roadmap',
        downloadIntent.downloadId,
      ),
    ).resolves.toMatchObject({ method: 'stream' });

    const analytics = await service.getShareAnalytics(created.token, {
      actorRole: 'admin',
      actorUserId: 'admin-1',
    });

    expect(analytics).toMatchObject({
      token: created.token,
      funnel: {
        views: 1,
        previews: 1,
        downloads: 1,
        sessionsCreated: 1,
        conversionRatePercent: 100,
      },
      quotas: {
        maxViews: 10,
        usedViews: 1,
        remainingViews: 9,
        maxDownloads: 4,
        usedDownloads: 1,
        remainingDownloads: 3,
      },
      identityBreakdown: {
        anonymous: 0,
        passcode: 1,
        email: 0,
        ica: 0,
      },
      protections: {
        requiresPasscode: true,
        requiresEmailVerification: false,
      },
      security: {
        codeFailedCount: 1,
        deniedCount: 1,
        rateLimitedCount: 0,
        riskLevel: 'normal',
      },
    });
    expect(analytics.dailyActivity).toHaveLength(7);
    expect(analytics.dailyActivity.at(-1)).toMatchObject({
      views: 1,
      previews: 1,
      downloads: 1,
    });
  });
});
