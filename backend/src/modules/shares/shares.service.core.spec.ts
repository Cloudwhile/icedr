import {
  BadRequestException,
  GoneException,
  NotFoundException,
} from '@nestjs/common';
import type { SharePolicyDto } from './shares.dto';
import {
  createDto,
  createNode,
  createSharesServiceHarness,
  type SharesServiceHarness,
} from './shares.service.spec-harness';

describe('SharesService core', () => {
  let abuseProtection: SharesServiceHarness['abuseProtection'];
  let configValues: SharesServiceHarness['configValues'];
  let expectRateLimited: SharesServiceHarness['expectRateLimited'];
  let expectShareError: SharesServiceHarness['expectShareError'];
  let fileNodesService: SharesServiceHarness['fileNodesService'];
  let repository: SharesServiceHarness['repository'];
  let service: SharesServiceHarness['service'];
  let workspacesService: SharesServiceHarness['workspacesService'];

  beforeEach(() => {
    ({
      abuseProtection,
      configValues,
      expectRateLimited,
      expectShareError,
      fileNodesService,
      repository,
      service,
      workspacesService,
    } = createSharesServiceHarness());
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('creates shares with non-deterministic secure tokens', async () => {
    const first = await service.createShare(createDto());
    const second = await service.createShare(createDto());

    expect(first.token).toMatch(/^s_/);
    expect(second.token).toMatch(/^s_/);
    expect(first.token).not.toEqual(second.token);
    expect(first.token).not.toContain('roadmap');
    expect(first.url).toBe(`http://localhost:13000/share/s/${first.token}`);
  });

  it('finds a share by token after creation', async () => {
    const created = await service.createShare(createDto());
    const found = await service.getShare(created.token);

    expect(found).toMatchObject({
      token: created.token,
      title: 'ICEDR Roadmap.docx',
      rootItemIds: ['roadmap'],
      allowedItemIds: ['roadmap'],
    });
  });

  it('throws not found for missing shares', async () => {
    const error = await expectShareError(
      service.getShare('missing', { ip: '203.0.113.30' }),
      'SHARE_NOT_FOUND',
    );
    expect(error).toBeInstanceOf(NotFoundException);

    const denied = repository.auditEvents.find(
      (event) => event.action === 'share.access_denied',
    );
    expect(denied?.target).not.toContain('missing');
    expect(denied?.metadata.ip).toBe('203.0.113.30');
    expect(denied?.metadata.reason).toBe('not_found');
    expect(denied?.metadata.shareTokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('revokes shares and rejects later visitor lookup', async () => {
    const created = await service.createShare(createDto());
    const revoked = await service.revokeShare(created.token);

    expect(revoked.revokedAt).toEqual(expect.any(String));
    const error = await expectShareError(
      service.getShare(created.token),
      'SHARE_REVOKED',
    );
    expect(error).toBeInstanceOf(GoneException);
  });

  it('rejects expired shares', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-01T00:00:00.000Z'));
    const created = await service.createShare({
      ...createDto(),
      expiresDays: 1,
    });
    jest.setSystemTime(new Date('2026-07-03T00:00:00.000Z'));

    const error = await expectShareError(
      service.getShare(created.token),
      'SHARE_EXPIRED',
    );
    expect(error).toBeInstanceOf(GoneException);
  });

  it('records create, view, and revoke audit events', async () => {
    const created = await service.createShare(createDto());
    await service.getShare(created.token);
    await service.revokeShare(created.token);

    await expect(repository.countAuditEvents('share.created')).resolves.toBe(1);
    await expect(repository.countAuditEvents('share.viewed')).resolves.toBe(1);
    await expect(repository.countAuditEvents('share.revoked')).resolves.toBe(1);
  });

  it('rate limits repeated share views and records abnormal access', async () => {
    configValues['share.rateLimit.viewMax'] = 1;
    configValues['share.rateLimit.viewWindowSeconds'] = 60;
    const created = await service.createShare(createDto());
    const visitor = { ip: '203.0.113.10', userAgent: 'Spec Browser' };

    await service.getShare(created.token, visitor);
    await expectRateLimited(service.getShare(created.token, visitor));

    const rateLimitedAudit = repository.auditEvents.find(
      (event) => event.action === 'share.rate_limited',
    );
    expect(rateLimitedAudit?.metadata).toMatchObject({
      ip: '203.0.113.10',
      rateLimit: {
        limit: 1,
        scope: 'view',
        windowSeconds: 60,
      },
    });
  });

  it('validates share nodes, workspace, hierarchy, and personal ownership', async () => {
    await expect(
      service.createShare(
        {
          ...createDto(),
          mode: 'folder',
          title: 'Product',
          rootItemIds: ['folder-product'],
          allowedItemIds: ['folder-product', 'product-brief'],
          dynamicRootId: 'folder-product',
        },
        {},
        { actorRole: 'member', actorUserId: 'user-a' },
      ),
    ).resolves.toMatchObject({
      rootItemIds: ['folder-product'],
      allowedItemIds: ['folder-product', 'product-brief'],
    });

    await expect(
      service.createShare(
        {
          ...createDto(),
          rootItemIds: ['roadmap'],
          allowedItemIds: ['roadmap', 'folder-product'],
        },
        {},
        { actorRole: 'member', actorUserId: 'user-a' },
      ),
    ).rejects.toThrow('outside the selected share roots');
    await expect(
      service.createShare(
        {
          ...createDto(),
          rootItemIds: ['personal-b'],
          allowedItemIds: ['personal-b'],
        },
        {},
        { actorRole: 'member', actorUserId: 'user-a' },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.createShare(
        { ...createDto(), workspaceId: 'workspace-other' },
        {},
        { actorRole: 'member', actorUserId: 'user-a' },
      ),
    ).rejects.toThrow('another workspace');
  });

  it('applies abuse limits before rejecting a reached share view quota', async () => {
    const consume = jest.spyOn(abuseProtection, 'consume');
    const created = await service.createShare({
      ...createDto(),
      policy: { ...createDto().policy, maxViews: 1 },
    });
    const visitor = { ip: '203.0.113.40', userAgent: 'Spec Browser' };

    await service.getShare(created.token, visitor);
    const error = await expectShareError(
      service.getShare(created.token, visitor),
      'SHARE_VIEW_LIMIT_REACHED',
    );
    expect(error.getStatus()).toBe(410);
    expect(error.message).toBe('Share view limit has been reached');

    expect(consume).toHaveBeenCalledTimes(2);
  });

  it('enforces workspace maximum share expiry on creation', async () => {
    jest.spyOn(workspacesService, 'getShareSettings').mockResolvedValueOnce({
      workspaceId: 'workspace-default',
      anonymousAccess: 'email-required',
      emailRule: 'any',
      allowedDomains: [],
      defaultExpiresDays: 7,
      maxExpiresDays: 10,
      allowPermanent: false,
      audit: {
        ip: true,
        userAgent: true,
        downloads: true,
        anomaly: false,
        alerts: false,
      },
      updatedAt: new Date(0).toISOString(),
    });

    await expect(
      service.createShare({
        ...createDto(),
        expiresDays: 12,
      }),
    ).rejects.toThrow('Share expiry exceeds workspace maximum');
  });

  it('enforces workspace allowed email domains on creation', async () => {
    jest.spyOn(workspacesService, 'getShareSettings').mockResolvedValueOnce({
      workspaceId: 'workspace-default',
      anonymousAccess: 'blocked',
      emailRule: 'domains',
      allowedDomains: ['company.com'],
      defaultExpiresDays: 7,
      maxExpiresDays: 30,
      allowPermanent: false,
      audit: {
        ip: true,
        userAgent: true,
        downloads: true,
        anomaly: false,
        alerts: false,
      },
      updatedAt: new Date(0).toISOString(),
    });

    await expect(
      service.createShare({
        ...createDto(),
        policy: { ...createDto().policy, allowedDomain: 'partner.com' },
      }),
    ).rejects.toThrow('Share email domain is not allowed');
  });

  it('rejects archived file nodes inside a share scope', async () => {
    jest.spyOn(fileNodesService, 'getFileNode').mockResolvedValueOnce(
      createNode({
        id: 'roadmap',
        workspaceId: 'workspace-default',
        parentNodeId: null,
        name: 'ICEDR Roadmap.docx',
        kind: 'doc',
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        sizeBytes: 284 * 1024,
        objectKey: 'seed/workspace-default/roadmap.docx',
        owner: 'Mina',
        starred: false,
        archivedAt: new Date().toISOString(),
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      }),
    );
    await expect(service.createShare(createDto())).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('renews active or expired shares and writes share.renewed audit events', async () => {
    const created = await service.createShare(
      { ...createDto(), expiresDays: 3 },
      {},
      { actorRole: 'member', actorUserId: 'user-mina' },
    );
    const beforeExpiresMs = Date.parse(created.expiresAt ?? '');
    expect(Number.isFinite(beforeExpiresMs)).toBe(true);

    const renewed = await service.renewShare(
      created.token,
      7,
      { actorUserId: 'user-mina' },
      { actorRole: 'member', actorUserId: 'user-mina' },
    );

    const afterExpiresMs = Date.parse(renewed.expiresAt ?? '');
    expect(afterExpiresMs).toBeGreaterThan(beforeExpiresMs + 6 * 86_400_000);
    expect(
      repository.auditEvents.some(
        (event) =>
          event.action === 'share.renewed' && event.target === created.token,
      ),
    ).toBe(true);
  });

  it('batch revokes owned shares while reporting unauthorized tokens in failed', async () => {
    const mine = await service.createShare(
      createDto(),
      {},
      { actorRole: 'member', actorUserId: 'user-mina' },
    );
    const others = await service.createShare(
      createDto(),
      {},
      { actorRole: 'member', actorUserId: 'user-other' },
    );

    const result = await service.batchRevokeShares(
      [mine.token, others.token, 's_missing'],
      { actorUserId: 'user-mina' },
      { actorRole: 'member', actorUserId: 'user-mina' },
    );

    expect(result.revokedCount).toBe(1);
    expect(result.revoked[0]?.token).toBe(mine.token);
    expect(result.failed).toEqual([others.token, 's_missing']);
  });

  it('strips untrusted policy.expiresAt and policy.renewedAt on share creation', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-01T00:00:00.000Z'));
    const created = await service.createShare({
      ...createDto(),
      expiresDays: 3,
      policy: {
        ...createDto().policy,
        expiresAt: '2099-01-01T00:00:00.000Z',
        renewedAt: '2099-01-01T00:00:00.000Z',
      } as unknown as SharePolicyDto,
    });

    expect(created.policy.expiresAt).toBeUndefined();
    expect(created.policy.renewedAt).toBeUndefined();
    expect(created.expiresAt).toBe('2026-07-04T00:00:00.000Z');
  });

  it('propagates workspace settings lookup errors during renewShare', async () => {
    const created = await service.createShare(
      createDto(),
      {},
      { actorRole: 'admin', actorUserId: 'admin-1' },
    );
    jest
      .spyOn(workspacesService, 'getShareSettings')
      .mockRejectedValueOnce(new Error('database unavailable'));

    await expect(
      service.renewShare(
        created.token,
        0,
        {},
        { actorRole: 'admin', actorUserId: 'admin-1' },
      ),
    ).rejects.toThrow('database unavailable');
  });

  it('restores visitor view and download access after renewing an expired share and tracks stats in management details', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-01T00:00:00.000Z'));
    const created = await service.createShare(
      { ...createDto(), expiresDays: 1 },
      {},
      { actorRole: 'member', actorUserId: 'user-mina' },
    );

    jest.setSystemTime(new Date('2026-07-03T00:00:00.000Z'));
    await expectShareError(service.getShare(created.token), 'SHARE_EXPIRED');

    await service.renewShare(
      created.token,
      5,
      { actorUserId: 'user-mina' },
      { actorRole: 'member', actorUserId: 'user-mina' },
    );

    const viewed = await service.getShare(created.token);
    expect(viewed.token).toBe(created.token);

    const intent = await service.createDownloadIntent(
      created.token,
      'roadmap',
      undefined,
      { ip: '203.0.113.15' },
    );
    const download = await service.downloadSharedNode(
      created.token,
      'roadmap',
      intent.downloadId,
      { ip: '203.0.113.15' },
    );
    expect(download.statusCode).toBe(200);

    const managed = await service.getManagedShare(created.token, {
      actorRole: 'member',
      actorUserId: 'user-mina',
    });
    expect(managed).toMatchObject({
      downloadCount: 1,
      status: 'active',
      visitCount: 1,
    });
  });

  it('applies tightened workspace share expiry policy and actual creator filtering to listShares and getManagedShare', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-01T00:00:00.000Z'));
    repository.setCreatorDisplayName('user-alex', 'Alex Chen');

    const shareByAlex = await service.createShare(
      { ...createDto(), expiresDays: 20 },
      {},
      { actorRole: 'admin', actorUserId: 'user-alex' },
    );

    // Filter by actual creator ("Alex Chen") even though file owner is "Mina"
    const byCreator = await service.listShares(
      'workspace-default',
      { actorRole: 'admin', actorUserId: 'user-alex' },
      { owner: 'alex' },
    );
    expect(byCreator.map((item) => item.token)).toEqual([shareByAlex.token]);
    expect(byCreator[0]?.owner).toBe('Mina');
    expect(byCreator[0]?.creatorName).toBe('Alex Chen');

    // Admin tightens maxExpiresDays to 3 days, and 4 days pass -> expired by policy
    jest.spyOn(workspacesService, 'getShareSettings').mockResolvedValue({
      workspaceId: 'workspace-default',
      anonymousAccess: 'public',
      emailRule: 'any',
      allowedDomains: [],
      defaultExpiresDays: 3,
      maxExpiresDays: 3,
      allowPermanent: false,
      audit: {
        ip: true,
        userAgent: true,
        downloads: true,
        anomaly: false,
        alerts: false,
      },
      updatedAt: new Date().toISOString(),
    });
    jest.setSystemTime(new Date('2026-07-05T00:00:00.000Z'));

    const expiredList = await service.listShares(
      'workspace-default',
      { actorRole: 'admin', actorUserId: 'user-alex' },
      { status: 'expired' },
    );
    expect(expiredList.map((item) => item.token)).toContain(shareByAlex.token);
    expect(expiredList[0]?.status).toBe('expired');

    const managed = await service.getManagedShare(shareByAlex.token, {
      actorRole: 'admin',
      actorUserId: 'user-alex',
    });
    expect(managed.status).toBe('expired');
  });

  it('does not persist renew or revoke state when audit recording throws', async () => {
    const created = await service.createShare(
      { ...createDto(), expiresDays: 3 },
      {},
      { actorRole: 'member', actorUserId: 'user-mina' },
    );
    const originalExpiresAt = created.expiresAt;

    jest
      .spyOn(repository, 'recordAudit')
      .mockRejectedValueOnce(new Error('audit write failed'));
    await expect(
      service.renewShare(
        created.token,
        7,
        {},
        { actorRole: 'member', actorUserId: 'user-mina' },
      ),
    ).rejects.toThrow('audit write failed');
    expect(repository.findByToken(created.token)?.expiresAt).toBe(
      originalExpiresAt,
    );

    jest
      .spyOn(repository, 'recordAudit')
      .mockRejectedValueOnce(new Error('audit write failed'));
    await expect(
      service.revokeShare(
        created.token,
        {},
        { actorRole: 'member', actorUserId: 'user-mina' },
      ),
    ).rejects.toThrow('audit write failed');
    expect(repository.findByToken(created.token)?.revokedAt).toBeNull();
  });

  it('returns committed renewal without failing if share content hydration would throw', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-01T00:00:00.000Z'));
    const created = await service.createShare(
      { ...createDto(), expiresDays: 2 },
      {},
      { actorRole: 'member', actorUserId: 'user-mina' },
    );
    const shareContent = (
      service as unknown as {
        shareContent: { withContent: (...args: unknown[]) => Promise<unknown> };
      }
    ).shareContent;
    const withContentSpy = jest
      .spyOn(shareContent, 'withContent')
      .mockRejectedValueOnce(new Error('content read failed'));

    const renewed = await service.renewShare(
      created.token,
      3,
      {},
      { actorRole: 'member', actorUserId: 'user-mina' },
    );

    expect(withContentSpy).not.toHaveBeenCalled();
    expect(renewed.expiresAt).toBe('2026-07-06T00:00:00.000Z');
  });

  it('preserves committed batch revocations and continues when one token rolls back', async () => {
    const shareA = await service.createShare(
      createDto(),
      {},
      { actorRole: 'member', actorUserId: 'user-mina' },
    );
    const shareB = await service.createShare(
      createDto(),
      {},
      { actorRole: 'member', actorUserId: 'user-mina' },
    );
    const shareC = await service.createShare(
      createDto(),
      {},
      { actorRole: 'member', actorUserId: 'user-mina' },
    );

    const originalRecordAudit = repository.recordAudit.bind(repository);
    jest
      .spyOn(repository, 'recordAudit')
      .mockImplementation(async (action, token, metadata) => {
        if (action === 'share.revoked' && token === shareB.token) {
          throw new Error('transient audit failure');
        }
        return originalRecordAudit(action, token, metadata);
      });

    const result = await service.batchRevokeShares(
      [shareA.token, shareB.token, shareC.token],
      { actorUserId: 'user-mina' },
      { actorRole: 'member', actorUserId: 'user-mina' },
    );

    expect(result.revokedCount).toBe(2);
    expect(result.revoked.map((item) => item.token)).toEqual([
      shareA.token,
      shareC.token,
    ]);
    expect(result.failedCount).toBe(1);
    expect(result.failed).toEqual([shareB.token]);
    expect(repository.findByToken(shareB.token)?.revokedAt).toBeNull();
  });

  it('serializes concurrent revokeWithAudit and renewWithAudit on the same token in the spec harness', async () => {
    const created = await service.createShare(
      { ...createDto(), expiresDays: 3 },
      {},
      { actorRole: 'member', actorUserId: 'user-mina' },
    );
    const originalRecordAudit = repository.recordAudit.bind(repository);
    jest
      .spyOn(repository, 'recordAudit')
      .mockImplementation(async (action, token, metadata) => {
        await Promise.resolve();
        return originalRecordAudit(action, token, metadata);
      });

    const [revokeResult, renewResult] = await Promise.all([
      repository.revokeWithAudit(created.token, {}),
      repository.renewWithAudit(created.token, { extendDays: 5 }),
    ]);

    expect(revokeResult?.newlyRevoked).toBe(true);
    expect(renewResult.status).toBe('revoked');
    expect(repository.findByToken(created.token)?.revokedAt).not.toBeNull();
  });
});
