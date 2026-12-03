import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  aggregateCallsIncludeNodeWhere,
  aggregateCallsIncludeWhere,
  baseStorageSettings,
  configuredStorageValues,
  createStorageTestContext,
} from './storage-settings-usage.spec-helper';

describe('StorageSettingsUsageService', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('rejects switching to distributed storage until object storage is configured', async () => {
    const { service, settingsRepository, update } = createStorageTestContext({
      'storage.localRoot': 'backend/.tmp/storage-service-spec-local-files',
    });
    jest.spyOn(settingsRepository, 'get').mockResolvedValueOnce({
      ...baseStorageSettings(),
      distributedStorageEnabled: false,
    });

    await expect(
      service.updateSettings({ distributedStorageEnabled: true }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(update).not.toHaveBeenCalled();
  });

  it('preserves local file records when switching new uploads to distributed storage', async () => {
    const { deleteMany, service, settingsRepository } =
      createStorageTestContext();
    jest.spyOn(settingsRepository, 'get').mockResolvedValueOnce({
      ...baseStorageSettings(),
      distributedStorageEnabled: false,
    });

    await service.updateSettings({ distributedStorageEnabled: true });

    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('returns resolved object storage settings without exposing the secret', async () => {
    const { service } = createStorageTestContext();

    const settings = await service.getSettings();

    expect(settings).toMatchObject({
      distributedStorageEnabled: true,
      endpoint: 'http://localhost:9000',
      region: 'us-east-1',
      bucket: 'icedr-drive',
      accessKeyId: 'icedr',
      forcePathStyle: true,
      objectStorageConfigured: true,
      secretAccessKeyConfigured: true,
    });
    expect(settings).not.toHaveProperty('secretAccessKey');
  });

  it('reports object storage capacity from MinIO metrics', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      text: () =>
        Promise.resolve(`
# HELP minio_cluster_capacity_usable_total_bytes Total usable capacity
minio_cluster_capacity_usable_total_bytes 1000
# HELP minio_cluster_capacity_usable_free_bytes Free usable capacity
minio_cluster_capacity_usable_free_bytes 250
`),
    } as Response);
    const { service } = createStorageTestContext({
      ...configuredStorageValues,
      'storage.metricsBearerToken': 'metrics-token',
      'storage.metricsEndpoint':
        'http://localhost:9000/minio/metrics/v3/cluster/health',
    });

    const settings = await service.getSettings();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];

    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:9000/minio/metrics/v3/cluster/health',
      expect.any(Object),
    );
    expect(init.headers).toMatchObject({
      Accept: 'text/plain',
      Authorization: 'Bearer metrics-token',
    });
    expect(settings).toMatchObject({
      physicalAvailableBytes: 250,
      physicalCapacityBytes: 1000,
      physicalCapacityKnown: true,
      physicalQuotaLimitBytes: 1000,
      physicalCapacityReason: null,
    });
  });

  it('updates object storage connection settings', async () => {
    const { service, update } = createStorageTestContext();

    const settings = await service.updateSettings({
      distributedStorageEnabled: true,
      endpoint: 'https://s3.example.com',
      region: 'auto',
      bucket: 'icedr-prod',
      accessKeyId: 'prod-key',
      secretAccessKey: 'prod-secret',
      forcePathStyle: false,
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        distributedStorageEnabled: true,
        endpoint: 'https://s3.example.com',
        region: 'auto',
        bucket: 'icedr-prod',
        accessKeyId: 'prod-key',
        secretAccessKey: 'prod-secret',
        forcePathStyle: false,
      }),
    );
    expect(settings).toMatchObject({
      endpoint: 'https://s3.example.com',
      bucket: 'icedr-prod',
      objectStorageConfigured: true,
      secretAccessKeyConfigured: true,
    });
  });

  it('updates the storage policy quota from storage settings', async () => {
    const { service, update } = createStorageTestContext();

    const settings = await service.updateSettings({
      quotaBytes: 1024 * 1024 * 1024,
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        quotaBytes: 1024 * 1024 * 1024,
      }),
    );
    expect(settings.quotaBytes).toBe(1024 * 1024 * 1024);
  });

  it('rejects local storage policy quotas above the current filesystem capacity', async () => {
    const { service, update } = createStorageTestContext({
      ...configuredStorageValues,
      'storage.localRoot': '.',
    });

    await expect(
      service.updateSettings({
        distributedStorageEnabled: false,
        quotaBytes: Number.MAX_SAFE_INTEGER,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it('returns storage policy quota in usage responses', async () => {
    const { service, settingsRepository } = createStorageTestContext();
    jest.spyOn(settingsRepository, 'get').mockResolvedValue({
      ...baseStorageSettings(),
      quotaBytes: 2048,
    });

    const usage = await service.getUsage('workspace-default');

    expect(usage.quotaBytes).toBe(2048);
    expect(usage.quotaSource).toBe('policy');
    expect(usage.storagePolicyQuotaBytes).toBe(2048);
  });

  it('uses the lower quota when workspace quota is above the storage policy quota', async () => {
    const { prisma, service, settingsRepository } = createStorageTestContext();
    jest.spyOn(settingsRepository, 'get').mockResolvedValue({
      ...baseStorageSettings(),
      quotaBytes: 1000,
    });
    jest.spyOn(prisma.workspace, 'findUnique').mockResolvedValue({
      createdAt: new Date(),
      defaultUserQuotaBytes: null,
      id: 'workspace-default',
      memberCount: 1,
      name: 'Default Workspace',
      quotaBytes: 2000n,
      rootNodeId: 'root',
      updatedAt: new Date(),
    });

    const usage = await service.getUsage('workspace-default');

    expect(usage.quotaBytes).toBe(1000);
    expect(usage.quotaSource).toBe('policy');
    expect(usage.storagePolicyQuotaBytes).toBe(1000);
  });

  it('reads personal storage usage with the current user quota', async () => {
    const {
      fileNodeAggregate,
      fileVersionAggregate,
      prisma,
      service,
      settingsRepository,
    } = createStorageTestContext();
    jest.spyOn(settingsRepository, 'get').mockResolvedValue({
      ...baseStorageSettings(),
      quotaBytes: 2048,
    });
    jest.spyOn(prisma.workspace, 'findUnique').mockResolvedValue({
      createdAt: new Date(),
      defaultUserQuotaBytes: 1536n,
      id: 'workspace-default',
      memberCount: 1,
      name: 'Default Workspace',
      quotaBytes: 1800n,
      rootNodeId: 'root',
      updatedAt: new Date(),
    });
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({
      storageQuotaBytes: 1024n,
    } as never);

    const usage = await service.getUsage('workspace-default', {
      spaceScope: 'personal',
      userId: 'user-1',
    });

    expect(usage.quotaBytes).toBe(1024);
    expect(usage.quotaSource).toBe('user');
    expect(
      aggregateCallsIncludeWhere(fileNodeAggregate.mock.calls, {
        ownerUserId: 'user-1',
        spaceScope: 'personal',
      }),
    ).toBe(true);
    expect(
      aggregateCallsIncludeNodeWhere(fileVersionAggregate.mock.calls, {
        ownerUserId: 'user-1',
        spaceScope: 'personal',
      }),
    ).toBe(true);
  });

  it('keeps personal quotas independent from workspace quotas', async () => {
    const { prisma, service, settingsRepository } = createStorageTestContext();
    jest.spyOn(settingsRepository, 'get').mockResolvedValue({
      ...baseStorageSettings(),
      quotaBytes: 4096,
    });
    jest.spyOn(prisma.workspace, 'findUnique').mockResolvedValue({
      createdAt: new Date(),
      defaultUserQuotaBytes: 3000n,
      id: 'workspace-default',
      memberCount: 1,
      name: 'Default Workspace',
      quotaBytes: 1200n,
      rootNodeId: 'root',
      updatedAt: new Date(),
    });
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({
      storageQuotaBytes: null,
    } as never);

    const usage = await service.getUsage('workspace-default', {
      spaceScope: 'personal',
      userId: 'user-1',
    });

    expect(usage.quotaBytes).toBe(3000);
    expect(usage.quotaSource).toBe('defaultUser');
  });

  it('rejects workspace quotas above the storage policy quota', async () => {
    const { service, settingsRepository, workspaceUpdate } =
      createStorageTestContext();
    jest.spyOn(settingsRepository, 'get').mockResolvedValue({
      ...baseStorageSettings(),
      quotaBytes: 1000,
    });

    await expect(
      service.updateWorkspaceQuota({
        quotaBytes: 2000,
        workspaceId: 'workspace-default',
      }),
    ).rejects.toThrow('Workspace quota exceeds the storage policy quota');
    expect(workspaceUpdate).not.toHaveBeenCalled();
  });

  it('preserves stored S3 secretAccessKey when empty string is sent unless clearSecretAccessKey is true', async () => {
    const { service, settingsRepository, update } = createStorageTestContext();
    jest.spyOn(settingsRepository, 'get').mockResolvedValue({
      ...baseStorageSettings(),
      endpoint: 'https://s3.example.com',
      bucket: 'icedr-prod',
      accessKeyId: 'prod-key',
      secretAccessKey: 'stored-secret',
      storageProfileExplicit: true,
    });

    await service.updateSettings({ secretAccessKey: '' });
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ secretAccessKey: 'stored-secret' }),
    );

    await service.updateSettings({
      clearSecretAccessKey: true,
      distributedStorageEnabled: false,
    });
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ secretAccessKey: '' }),
    );
  });

  it('rejects lowering storage policy quota below an existing workspace quota via updateSettings', async () => {
    const { prisma, service, update } = createStorageTestContext();
    (prisma.workspace as unknown as { findMany: jest.Mock }).findMany = jest
      .fn()
      .mockResolvedValue([
        {
          id: 'workspace-default',
          quotaBytes: 5000n,
          defaultUserQuotaBytes: null,
        },
      ]);

    await expect(service.updateSettings({ quotaBytes: 2000 })).rejects.toThrow(
      'Storage policy quota cannot be lower than an existing workspace quota',
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('allows quota-only and hybrid-threshold updates on upgraded legacy dotted HTTPS buckets without strict RFC block', async () => {
    const { service, settingsRepository, update } = createStorageTestContext();
    jest.spyOn(settingsRepository, 'get').mockResolvedValue({
      ...baseStorageSettings(),
      accessKeyId: 'legacy-ak',
      bucket: 'legacy.dotted.bucket',
      endpoint: 'https://s3.us-east-1.amazonaws.com',
      forcePathStyle: false,
      region: 'us-east-1',
      secretAccessKey: 'legacy-sk',
      storageMode: 'object',
      storagePreset: 'aws',
      storageProfileExplicit: true,
    });

    await expect(
      service.updateSettings({
        hybridObjectThresholdBytes: 5 * 1024 * 1024,
        quotaBytes: 1024 * 1024 * 1024,
      }),
    ).resolves.toMatchObject({
      hybridObjectThresholdBytes: 5 * 1024 * 1024,
      quotaBytes: 1024 * 1024 * 1024,
    });
    expect(update).toHaveBeenCalledTimes(1);

    // Modifying S3 bucket still enforces RFC 6125 virtual-host HTTPS rule
    await expect(
      service.updateSettings({ bucket: 'another.dotted.bucket' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('blocks changing S3 bucket or clearing credentials when S3 objects exist unless confirmOrphanedObjects is true', async () => {
    const { fileNodeAggregate, service, settingsRepository, update } =
      createStorageTestContext();
    jest.spyOn(settingsRepository, 'get').mockResolvedValue({
      ...baseStorageSettings(),
      accessKeyId: 'prod-key',
      bucket: 'icedr-prod',
      endpoint: 'https://s3.example.com',
      forcePathStyle: false,
      region: 'us-east-1',
      secretAccessKey: 'prod-secret',
      storageMode: 'object',
      storagePreset: 'custom',
      storageProfileExplicit: true,
    });
    fileNodeAggregate.mockResolvedValue({
      _count: { _all: 4 },
      _sum: { sizeBytes: 4096n },
    });

    await expect(
      service.updateSettings({ bucket: 'icedr-next' }),
    ).rejects.toMatchObject({
      response: {
        code: 'STORAGE_S3_OBJECTS_EXIST',
        objectCount: 4,
        totalBytes: 4096,
      },
    });
    expect(update).not.toHaveBeenCalled();

    await expect(
      service.updateSettings({
        bucket: 'icedr-next',
        confirmOrphanedObjects: true,
      }),
    ).resolves.toMatchObject({ bucket: 'icedr-next' });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('blocks changing S3 target while active multipart upload sessions exist unless explicitly confirmed', async () => {
    const { prisma, service, settingsRepository, update } =
      createStorageTestContext();
    jest.spyOn(settingsRepository, 'get').mockResolvedValue({
      ...baseStorageSettings(),
      accessKeyId: 'prod-key',
      bucket: 'icedr-prod',
      endpoint: 'https://s3.example.com',
      forcePathStyle: false,
      region: 'us-east-1',
      secretAccessKey: 'prod-secret',
      storageMode: 'object',
      storagePreset: 'custom',
      storageProfileExplicit: true,
    });
    (prisma.uploadSession.count as jest.Mock).mockResolvedValueOnce(2);

    await expect(
      service.updateSettings({ endpoint: 'https://s3-other.example.com' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });

  it('computes local physical capacity using only local/ object keys rather than remote S3 bytes', async () => {
    const { fileNodeAggregate, fileVersionAggregate, service } =
      createStorageTestContext({
        ...configuredStorageValues,
        'storage.localRoot': '.',
      });
    jest.spyOn(service, 'getSettings');

    await service.updateSettings({
      distributedStorageEnabled: false,
      storageMode: 'local',
    });

    expect(
      fileNodeAggregate.mock.calls.some(
        (call) =>
          (call[0] as { where?: { objectKey?: { startsWith?: string } } })
            ?.where?.objectKey?.startsWith === 'local/',
      ),
    ).toBe(true);
    expect(
      fileVersionAggregate.mock.calls.some(
        (call) =>
          (call[0] as { where?: { objectKey?: { startsWith?: string } } })
            ?.where?.objectKey?.startsWith === 'local/',
      ),
    ).toBe(true);
  });
});
