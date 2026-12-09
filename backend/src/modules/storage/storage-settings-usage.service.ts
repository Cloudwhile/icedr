import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { constants as fsConstants } from 'fs';
import { access, stat, statfs } from 'fs/promises';
import { dirname, resolve } from 'path';
import {
  createRestrictedHttpAgent,
  createRestrictedHttpsAgent,
  createRestrictedUndiciDispatcher,
  validateOutboundHttpUrl,
} from '../../common/security/outbound-http-policy';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { createAuditEvent } from '../logs/audit-events';
import {
  normalizeStorageEndpoint,
  validateStorageEndpoint,
} from './storage-endpoint-policy';
import {
  assertS3ConfigurationRfcCompliant,
  DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES,
  detectStoragePresetFromEndpoint,
  getStorageProfileProviderLabel,
  normalizeHybridObjectThresholdBytes,
  normalizeStorageMode,
  normalizeStoragePreset,
  type StorageMode,
} from './storage-provider-presets';
import {
  assertQuotaHierarchyAgainstPolicy,
  assertSafePositiveQuota,
  assertWorkspaceDefaultUserQuotaHierarchy,
} from './storage-quota-policy';
import {
  addStorageBucket,
  buildFolderPathMap,
  normalizeStorageUsageScope,
  readFirstPrometheusMetric,
  resolveEffectiveQuotaBytes,
  resolveUsageQuotaSource,
  toStorageBuckets,
} from './storage-settings-usage.helper';
import {
  StoragePlacementSummaryResponse,
  StorageSettings,
  StorageSettingsResponse,
  StorageTestResponse,
  StorageUsageBreakdownResponse,
  StorageUsageResponse,
  UpdateStorageSettingsDto,
  UpdateUserStorageQuotaDto,
  UpdateWorkspaceQuotaDto,
} from './storage-settings.dto';
import { StorageSettingsRepository } from './storage-settings.repository';

export type ObjectStorageConnectionSettings = Pick<
  StorageSettings,
  | 'endpoint'
  | 'region'
  | 'bucket'
  | 'accessKeyId'
  | 'secretAccessKey'
  | 'forcePathStyle'
>;

type StoragePhysicalCapacity = {
  availableBytes: number | null;
  capacityBytes: number | null;
  checkedAt: string;
  known: boolean;
  quotaLimitBytes: number | null;
  reason: string | null;
};

@Injectable()
export class StorageSettingsUsageService {
  private readonly httpAgent = createRestrictedHttpAgent({
    keepAlive: true,
  });
  private readonly httpsAgent = createRestrictedHttpsAgent({
    keepAlive: true,
  });
  private readonly metricsDispatcher = createRestrictedUndiciDispatcher();

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly settingsRepository: StorageSettingsRepository,
  ) {}

  createClient(settings: ObjectStorageConnectionSettings) {
    this.assertConfigured(settings);
    this.assertEndpointSafe(settings.endpoint);
    return new S3Client({
      region: settings.region,
      endpoint: normalizeStorageEndpoint(settings.endpoint),
      forcePathStyle: settings.forcePathStyle,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      requestHandler: {
        connectionTimeout: 10_000,
        httpAgent: this.httpAgent,
        httpsAgent: this.httpsAgent,
        requestTimeout: 30_000,
        throwOnRequestTimeout: true,
      },
      credentials: {
        accessKeyId: settings.accessKeyId,
        secretAccessKey: settings.secretAccessKey,
      },
    });
  }

  async getProfile() {
    const settings = await this.getResolvedSettings();
    const physicalCapacity = await this.getPhysicalCapacity(settings);
    return {
      provider: getStorageProfileProviderLabel(settings),
      storageMode: settings.storageMode,
      storagePreset: settings.storagePreset,
      hybridObjectThresholdBytes: settings.hybridObjectThresholdBytes,
      bucket: settings.bucket,
      endpoint: settings.endpoint,
      region: settings.region,
      forcePathStyle: settings.forcePathStyle,
      configured: this.isConfigured(settings),
      localRoot: this.getLocalRoot(),
      physicalAvailableBytes: physicalCapacity.availableBytes,
      physicalCapacityBytes: physicalCapacity.capacityBytes,
      physicalCapacityKnown: physicalCapacity.known,
    };
  }

  async getSettings(): Promise<StorageSettingsResponse> {
    const settings = await this.getResolvedSettings();
    return this.withProfileState(
      settings,
      await this.getPhysicalCapacity(settings),
    );
  }

  async updateSettings(
    dto: UpdateStorageSettingsDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ): Promise<StorageSettingsResponse> {
    const { nextDraft, physicalCapacity } =
      await this.prepareSettingsUpdate(dto);
    const next = await this.settingsRepository.update(nextDraft);
    await this.recordAudit(
      'system.storage_settings_updated',
      'storage',
      {
        ...(auditMetadata ?? {}),
        ...(actorUserId ? { actorUserId } : {}),
        bucket: next.bucket,
        distributedStorageEnabled: next.distributedStorageEnabled,
        storageMode: next.storageMode,
        storagePreset: next.storagePreset,
        hybridObjectThresholdBytes: next.hybridObjectThresholdBytes,
        endpoint: next.endpoint,
        forcePathStyle: next.forcePathStyle,
        quotaBytes: next.quotaBytes,
        region: next.region,
      },
      { workspaceId: null },
    );
    return this.withProfileState(next, physicalCapacity);
  }

  async validateSettings(dto: UpdateStorageSettingsDto) {
    await this.prepareSettingsUpdate(dto);
  }

  private async prepareSettingsUpdate(dto: UpdateStorageSettingsDto) {
    assertSafePositiveQuota(dto.quotaBytes, 'Storage policy quota');
    const current = await this.getResolvedSettings({
      enableConfiguredObjectStorage: false,
    });
    const nextDraft = this.applySettingsUpdate(current, dto);
    if (nextDraft.distributedStorageEnabled && !this.isConfigured(nextDraft)) {
      throw new ServiceUnavailableException(
        'Object storage must be configured before enabling object or hybrid storage',
      );
    }
    if (nextDraft.endpoint) this.assertEndpointSafe(nextDraft.endpoint);

    const enablesObjectStorageFromLocal =
      current.storageMode === 'local' && nextDraft.storageMode !== 'local';
    const modifiesS3Connection =
      dto.storagePreset !== undefined ||
      dto.endpoint !== undefined ||
      dto.region !== undefined ||
      dto.bucket !== undefined ||
      dto.forcePathStyle !== undefined ||
      dto.accessKeyId !== undefined ||
      dto.secretAccessKey !== undefined ||
      Boolean(dto.clearSecretAccessKey);

    if (
      nextDraft.distributedStorageEnabled &&
      (enablesObjectStorageFromLocal || modifiesS3Connection)
    ) {
      this.assertBucketAndRegionValid(nextDraft);
    }

    await this.assertObjectReferencesProtected(current, nextDraft, dto);

    const physicalCapacity = await this.getPhysicalCapacity(nextDraft);
    this.assertStoragePolicyQuotaWithinCapacity(nextDraft, physicalCapacity);
    if (dto.quotaBytes !== undefined && nextDraft.quotaBytes !== null) {
      await assertQuotaHierarchyAgainstPolicy(this.prisma, {
        storagePolicyQuotaBytes: BigInt(nextDraft.quotaBytes),
      });
    }
    return { nextDraft, physicalCapacity };
  }

  private async assertObjectReferencesProtected(
    current: StorageSettings,
    nextDraft: StorageSettings,
    dto: UpdateStorageSettingsDto,
  ) {
    if (dto.confirmOrphanedObjects) return;
    if (!this.isConfigured(current)) return;

    const currentEndpoint = normalizeStorageEndpoint(current.endpoint);
    const nextEndpoint = normalizeStorageEndpoint(nextDraft.endpoint);
    const endpointChanged =
      Boolean(currentEndpoint) && nextEndpoint !== currentEndpoint;
    const bucketChanged =
      Boolean(current.bucket) && nextDraft.bucket !== current.bucket;
    const credentialsRemoved = !this.isConfigured(nextDraft);
    const breaksExistingObjectAccess =
      endpointChanged || bucketChanged || credentialsRemoved;

    if (!breaksExistingObjectAccess) return;

    const [activeMultipartCount, objectStats] = await Promise.all([
      this.countActiveUploadSessions('multipart'),
      this.getObjectBackendStats(),
    ]);

    if (activeMultipartCount > 0) {
      throw new ConflictException({
        activeCount: activeMultipartCount,
        code: 'STORAGE_ACTIVE_MULTIPART_UPLOADS',
        message:
          'Active object storage multipart uploads are in progress; wait for them to finish or explicitly confirm before changing object storage target',
      });
    }

    if (objectStats.totalCount > 0) {
      throw new ConflictException({
        code: 'STORAGE_S3_OBJECTS_EXIST',
        message:
          'Existing files or versions still reside in the current object storage bucket; migrate them first or explicitly confirm orphaned references',
        objectCount: objectStats.totalCount,
        totalBytes: objectStats.totalBytes,
      });
    }
  }

  async getPlacementSummary(
    workspaceId?: string,
  ): Promise<StoragePlacementSummaryResponse> {
    const settings = await this.getResolvedSettings();
    const threshold = BigInt(settings.hybridObjectThresholdBytes);
    const scopedNodeWhere: Prisma.FileNodeWhereInput = workspaceId
      ? { workspaceId }
      : {};
    const scopedVersionWhere: Prisma.FileVersionWhereInput = workspaceId
      ? { node: { workspaceId } }
      : {};

    const localNodeWhere: Prisma.FileNodeWhereInput = {
      ...scopedNodeWhere,
      objectKey: { startsWith: 'local/' },
      sizeBytes: { not: null },
    };
    const objectNodeWhere: Prisma.FileNodeWhereInput = {
      ...scopedNodeWhere,
      objectKey: { not: null },
      NOT: { objectKey: { startsWith: 'local/' } },
      sizeBytes: { not: null },
    };
    const localVersionWhere: Prisma.FileVersionWhereInput = {
      ...scopedVersionWhere,
      objectKey: { startsWith: 'local/' },
    };
    const objectVersionWhere: Prisma.FileVersionWhereInput = {
      ...scopedVersionWhere,
      NOT: { objectKey: { startsWith: 'local/' } },
    };

    const [
      localNodes,
      objectNodes,
      localVersions,
      objectVersions,
      rebalanceLocalNodesToObject,
      rebalanceLocalVersionsToObject,
      rebalanceObjectNodesToLocal,
      rebalanceObjectVersionsToLocal,
      activeLocalUploads,
      activeMultipartUploads,
    ] = await Promise.all([
      this.prisma.fileNode.aggregate({
        where: localNodeWhere,
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileNode.aggregate({
        where: objectNodeWhere,
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileVersion.aggregate({
        where: localVersionWhere,
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileVersion.aggregate({
        where: objectVersionWhere,
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileNode.aggregate({
        where: { ...localNodeWhere, sizeBytes: { gte: threshold } },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileVersion.aggregate({
        where: { ...localVersionWhere, sizeBytes: { gte: threshold } },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileNode.aggregate({
        where: { ...objectNodeWhere, sizeBytes: { lt: threshold } },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileVersion.aggregate({
        where: { ...objectVersionWhere, sizeBytes: { lt: threshold } },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.countActiveUploadSessions('local', workspaceId),
      this.countActiveUploadSessions('multipart', workspaceId),
    ]);

    const localFileCount = localNodes._count._all;
    const localFileBytes = Number(localNodes._sum.sizeBytes ?? 0);
    const localVersionCount = localVersions._count._all;
    const localVersionBytes = Number(localVersions._sum.sizeBytes ?? 0);
    const localTotalCount = localFileCount + localVersionCount;
    const localTotalBytes = localFileBytes + localVersionBytes;

    const objectFileCount = objectNodes._count._all;
    const objectFileBytes = Number(objectNodes._sum.sizeBytes ?? 0);
    const objectVersionCount = objectVersions._count._all;
    const objectVersionBytes = Number(objectVersions._sum.sizeBytes ?? 0);
    const objectTotalCount = objectFileCount + objectVersionCount;
    const objectTotalBytes = objectFileBytes + objectVersionBytes;

    const rebalanceToObjectCount =
      rebalanceLocalNodesToObject._count._all +
      rebalanceLocalVersionsToObject._count._all;
    const rebalanceToObjectBytes =
      Number(rebalanceLocalNodesToObject._sum.sizeBytes ?? 0) +
      Number(rebalanceLocalVersionsToObject._sum.sizeBytes ?? 0);
    const rebalanceToLocalCount =
      rebalanceObjectNodesToLocal._count._all +
      rebalanceObjectVersionsToLocal._count._all;
    const rebalanceToLocalBytes =
      Number(rebalanceObjectNodesToLocal._sum.sizeBytes ?? 0) +
      Number(rebalanceObjectVersionsToLocal._sum.sizeBytes ?? 0);

    return {
      storageMode: settings.storageMode,
      storagePreset: settings.storagePreset,
      hybridObjectThresholdBytes: settings.hybridObjectThresholdBytes,
      objectStorageConfigured: this.isConfigured(settings),
      local: {
        fileCount: localFileCount,
        fileBytes: localFileBytes,
        versionCount: localVersionCount,
        versionBytes: localVersionBytes,
        totalCount: localTotalCount,
        totalBytes: localTotalBytes,
      },
      object: {
        fileCount: objectFileCount,
        fileBytes: objectFileBytes,
        versionCount: objectVersionCount,
        versionBytes: objectVersionBytes,
        totalCount: objectTotalCount,
        totalBytes: objectTotalBytes,
      },
      activeUploads: {
        local: activeLocalUploads,
        multipart: activeMultipartUploads,
        total: activeLocalUploads + activeMultipartUploads,
      },
      eligibleForMigration: {
        localToObjectCount: localTotalCount,
        localToObjectBytes: localTotalBytes,
        objectToLocalCount: objectTotalCount,
        objectToLocalBytes: objectTotalBytes,
        rebalanceToObjectCount,
        rebalanceToObjectBytes,
        rebalanceToLocalCount,
        rebalanceToLocalBytes,
        rebalanceTotalCount: rebalanceToObjectCount + rebalanceToLocalCount,
        rebalanceTotalBytes: rebalanceToObjectBytes + rebalanceToLocalBytes,
      },
      checkedAt: new Date().toISOString(),
    };
  }

  async getLocalCapacitySnapshot() {
    return this.getLocalPhysicalCapacity(new Date().toISOString());
  }

  private async getObjectBackendStats() {
    if (
      typeof this.prisma.fileNode?.aggregate !== 'function' ||
      typeof this.prisma.fileVersion?.aggregate !== 'function'
    ) {
      return { totalCount: 0, totalBytes: 0 };
    }
    const [objectNodes, objectVersions] = await Promise.all([
      this.prisma.fileNode.aggregate({
        where: {
          objectKey: { not: null },
          NOT: { objectKey: { startsWith: 'local/' } },
          sizeBytes: { not: null },
        },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileVersion.aggregate({
        where: {
          NOT: { objectKey: { startsWith: 'local/' } },
        },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
    ]);
    return {
      totalCount: objectNodes._count._all + objectVersions._count._all,
      totalBytes:
        Number(objectNodes._sum.sizeBytes ?? 0) +
        Number(objectVersions._sum.sizeBytes ?? 0),
    };
  }

  private async countActiveUploadSessions(
    kind: 'local' | 'multipart',
    workspaceId?: string,
  ) {
    if (typeof this.prisma.uploadSession?.count !== 'function') {
      return 0;
    }
    return this.prisma.uploadSession.count({
      where: {
        status: { in: ['running', 'paused'] },
        ...(workspaceId ? { workspaceId } : {}),
        ...(kind === 'multipart'
          ? { multipartUploadId: { not: null } }
          : { multipartUploadId: null }),
      },
    });
  }

  async testSettings(
    dto: UpdateStorageSettingsDto,
  ): Promise<StorageTestResponse> {
    const settings = this.applySettingsUpdate(
      await this.getResolvedSettings(),
      dto,
    );
    this.assertEndpointSafe(settings.endpoint);
    this.assertBucketAndRegionValid(settings);
    const bucket = this.getBucket(settings);

    try {
      await this.createClient(settings).send(
        new HeadBucketCommand({ Bucket: bucket }),
      );
    } catch {
      throw new ServiceUnavailableException('Object storage connection failed');
    }

    return {
      ok: true,
      bucket,
      endpoint: settings.endpoint,
      region: settings.region,
      checkedAt: new Date().toISOString(),
    };
  }

  async getUsage(
    workspaceId: string,
    options: { spaceScope?: string; userId?: string } = {},
  ): Promise<StorageUsageResponse> {
    const spaceScope = normalizeStorageUsageScope(options.spaceScope);
    const ownerUserId =
      spaceScope === 'personal'
        ? options.userId?.trim() || undefined
        : undefined;
    const scopedFileWhere: Prisma.FileNodeWhereInput = {
      workspaceId,
      spaceScope,
      ...(ownerUserId ? { ownerUserId } : {}),
    };
    const [
      activeStats,
      trashStats,
      folderCount,
      versionStats,
      pooledNodeStats,
      pooledVersionStats,
      workspace,
      user,
    ] = await Promise.all([
      this.prisma.fileNode.aggregate({
        where: {
          archivedAt: null,
          sizeBytes: { not: null },
          ...scopedFileWhere,
        },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileNode.aggregate({
        where: {
          archivedAt: { not: null },
          sizeBytes: { not: null },
          ...scopedFileWhere,
        },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileNode.count({
        where: {
          archivedAt: null,
          sizeBytes: null,
          ...scopedFileWhere,
        },
      }),
      this.prisma.fileVersion.aggregate({
        where: { node: scopedFileWhere },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileNode.aggregate({
        where: {
          workspaceId,
          sizeBytes: { not: null },
        },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileVersion.aggregate({
        where: { node: { workspaceId } },
        _sum: { sizeBytes: true },
      }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId } }),
      ownerUserId
        ? this.prisma.user.findUnique({
            where: { id: ownerUserId },
            select: { storageQuotaBytes: true },
          })
        : Promise.resolve(null),
    ]);
    if (!workspace && workspaceId !== 'workspace-default') {
      throw new NotFoundException('Workspace not found');
    }
    const activeBytes = Number(activeStats._sum.sizeBytes ?? 0);
    const trashBytes = Number(trashStats._sum.sizeBytes ?? 0);
    const versionBytes = Number(versionStats._sum.sizeBytes ?? 0);
    const usedBytes = activeBytes + trashBytes + versionBytes;
    const workspacePooledUsedBytes =
      Number(pooledNodeStats._sum.sizeBytes ?? 0) +
      Number(pooledVersionStats._sum.sizeBytes ?? 0);
    const workspaceQuotaBytes =
      workspace?.quotaBytes !== null && workspace?.quotaBytes !== undefined
        ? Number(workspace.quotaBytes)
        : null;
    const defaultUserQuotaBytes =
      workspace?.defaultUserQuotaBytes !== null &&
      workspace?.defaultUserQuotaBytes !== undefined
        ? Number(workspace.defaultUserQuotaBytes)
        : null;
    const userQuotaBytes =
      user?.storageQuotaBytes !== null && user?.storageQuotaBytes !== undefined
        ? Number(user.storageQuotaBytes)
        : null;
    const storagePolicyQuotaBytes = await this.getConfiguredQuotaBytes();
    const workspaceEffectiveQuotaBytes = resolveEffectiveQuotaBytes(
      workspaceQuotaBytes,
      storagePolicyQuotaBytes,
    );
    const personalQuotaBytes = ownerUserId
      ? (userQuotaBytes ?? defaultUserQuotaBytes)
      : null;
    const quotaBytes = ownerUserId
      ? resolveEffectiveQuotaBytes(personalQuotaBytes, storagePolicyQuotaBytes)
      : workspaceEffectiveQuotaBytes;
    return {
      workspaceId,
      spaceScope,
      activeBytes,
      defaultUserQuotaBytes,
      usedBytes,
      fileCount: activeStats._count._all,
      folderCount,
      quotaBytes,
      quotaSource: resolveUsageQuotaSource({
        defaultUserQuotaBytes: ownerUserId ? defaultUserQuotaBytes : null,
        quotaBytes,
        storagePolicyQuotaBytes,
        userQuotaBytes: ownerUserId ? userQuotaBytes : null,
        workspaceQuotaBytes: ownerUserId ? null : workspaceQuotaBytes,
      }),
      storagePolicyQuotaBytes,
      trashBytes,
      trashFileCount: trashStats._count._all,
      usagePercent:
        quotaBytes && quotaBytes > 0
          ? Math.min(100, Math.round((usedBytes / quotaBytes) * 1000) / 10)
          : null,
      versionBytes,
      versionCount: versionStats._count._all,
      workspacePooledUsedBytes,
      workspaceQuotaBytes,
      updatedAt: new Date().toISOString(),
    };
  }

  async getConfiguredQuotaBytes() {
    return (await this.getResolvedSettings()).quotaBytes;
  }

  async getUsageBreakdown(
    workspaceId: string,
  ): Promise<StorageUsageBreakdownResponse> {
    const since = new Date();
    since.setUTCDate(since.getUTCDate() - 13);
    since.setUTCHours(0, 0, 0, 0);
    const activeFileWhere: Prisma.FileNodeWhereInput = {
      archivedAt: null,
      sizeBytes: { not: null },
      spaceScope: 'workspace',
      workspaceId,
    };
    const [userRows, typeRows, directoryRows, policyRows, policies, trendRows] =
      await Promise.all([
        this.prisma.fileNode.groupBy({
          by: ['ownerUserId', 'ownerName'],
          where: activeFileWhere,
          _count: { _all: true },
          _sum: { sizeBytes: true },
        }),
        this.prisma.fileNode.groupBy({
          by: ['kind'],
          where: activeFileWhere,
          _count: { _all: true },
          _sum: { sizeBytes: true },
        }),
        this.prisma.fileNode.groupBy({
          by: ['parentNodeId'],
          where: activeFileWhere,
          _count: { _all: true },
          _sum: { sizeBytes: true },
        }),
        typeof this.prisma.storagePolicy?.findMany === 'function'
          ? this.prisma.fileNode.groupBy({
              by: ['storagePolicyId'],
              where: activeFileWhere,
              _count: { _all: true },
              _sum: { sizeBytes: true },
            })
          : Promise.resolve(
              [] as Array<{
                _count: { _all: number };
                _sum: { sizeBytes: bigint | null };
                storagePolicyId: string | null;
              }>,
            ),
        typeof this.prisma.storagePolicy?.findMany === 'function'
          ? this.prisma.storagePolicy.findMany({
              select: { id: true, name: true },
            })
          : Promise.resolve([] as Array<{ id: string; name: string }>),
        this.getUsageTrendRows(workspaceId, since),
      ]);
    const policyNameById = new Map(
      policies.map((policy) => [policy.id, policy.name]),
    );
    const folderPathById = await this.fetchFolderPathMap(
      directoryRows
        .map((row) => row.parentNodeId)
        .filter((id): id is string => Boolean(id)),
    );
    const byUser = new Map<
      string,
      { bytes: number; count: number; label: string }
    >();
    const byPolicy = new Map<
      string,
      { bytes: number; count: number; label: string }
    >();
    const byType = new Map<
      string,
      { bytes: number; count: number; label: string }
    >();
    const byDirectory = new Map<
      string,
      { bytes: number; count: number; label: string }
    >();
    const trend = new Map<string, { bytes: number; count: number }>();
    for (let offset = 0; offset < 14; offset += 1) {
      const date = new Date(since);
      date.setUTCDate(since.getUTCDate() + offset);
      trend.set(date.toISOString().slice(0, 10), { bytes: 0, count: 0 });
    }

    const userIdByNormalizedName = new Map<string, string>();
    userRows.forEach((row) => {
      if (row.ownerUserId && row.ownerName?.trim()) {
        userIdByNormalizedName.set(
          row.ownerName.trim().toLowerCase(),
          row.ownerUserId,
        );
      }
    });

    userRows.forEach((row) => {
      const normalizedName = row.ownerName?.trim().toLowerCase() ?? '';
      const resolvedKey =
        row.ownerUserId ??
        (normalizedName ? userIdByNormalizedName.get(normalizedName) : null) ??
        (row.ownerName?.trim() || 'unknown');
      addStorageBucket(
        byUser,
        resolvedKey,
        row.ownerName || 'Unknown',
        Number(row._sum.sizeBytes ?? 0),
        row._count._all,
      );
    });
    policyRows.forEach((row) => {
      const policyId = row.storagePolicyId ?? 'sp_default_local';
      addStorageBucket(
        byPolicy,
        policyId,
        policyNameById.get(policyId) ?? policyId,
        Number(row._sum.sizeBytes ?? 0),
        row._count._all,
      );
    });
    typeRows.forEach((row) => {
      addStorageBucket(
        byType,
        row.kind || 'other',
        row.kind || 'other',
        Number(row._sum.sizeBytes ?? 0),
        row._count._all,
      );
    });
    directoryRows.forEach((row) => {
      const directoryId = row.parentNodeId ?? 'root';
      addStorageBucket(
        byDirectory,
        directoryId,
        folderPathById.get(directoryId) ?? '/',
        Number(row._sum.sizeBytes ?? 0),
        row._count._all,
      );
    });
    trendRows.forEach((row) => {
      const current = trend.get(row.date);
      if (current) {
        current.bytes = Number(row.bytes ?? 0);
        current.count = Number(row.count);
      }
    });

    return {
      byDirectory: toStorageBuckets(byDirectory),
      ...(byPolicy.size > 0 ? { byPolicy: toStorageBuckets(byPolicy) } : {}),
      byType: toStorageBuckets(byType),
      byUser: toStorageBuckets(byUser),
      trend: Array.from(trend.entries()).map(([date, point]) => ({
        date,
        ...point,
      })),
      updatedAt: new Date().toISOString(),
      workspaceId,
    };
  }

  async updateWorkspaceQuota(
    dto: UpdateWorkspaceQuotaDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    assertSafePositiveQuota(dto.quotaBytes, 'Workspace quota');
    assertSafePositiveQuota(dto.defaultUserQuotaBytes, 'Default user quota');
    await this.assertQuotaWithinPolicy(
      dto.quotaBytes,
      'Workspace quota exceeds the storage policy quota',
    );
    await this.assertQuotaWithinPolicy(
      dto.defaultUserQuotaBytes,
      'Default user quota exceeds the storage policy quota',
    );
    const existingWorkspace = await this.prisma.workspace.findUnique({
      where: { id: dto.workspaceId },
      select: { defaultUserQuotaBytes: true, quotaBytes: true },
    });
    if (!existingWorkspace) {
      throw new NotFoundException('Workspace was not found');
    }
    const nextWorkspaceQuota =
      dto.quotaBytes === undefined
        ? existingWorkspace.quotaBytes !== null
          ? Number(existingWorkspace.quotaBytes)
          : null
        : dto.quotaBytes;
    const nextDefaultUserQuota =
      dto.defaultUserQuotaBytes === undefined
        ? existingWorkspace.defaultUserQuotaBytes !== null
          ? Number(existingWorkspace.defaultUserQuotaBytes)
          : null
        : dto.defaultUserQuotaBytes;
    const storagePolicyQuotaBytes = await this.getConfiguredQuotaBytes();
    assertWorkspaceDefaultUserQuotaHierarchy({
      defaultUserQuotaBytes:
        nextDefaultUserQuota === null ? null : BigInt(nextDefaultUserQuota),
      storagePolicyQuotaBytes:
        storagePolicyQuotaBytes === null
          ? null
          : BigInt(storagePolicyQuotaBytes),
      workspaceQuotaBytes:
        nextWorkspaceQuota === null ? null : BigInt(nextWorkspaceQuota),
    });
    const updated = await this.prisma.workspace.update({
      where: { id: dto.workspaceId },
      data: {
        ...(dto.quotaBytes !== undefined
          ? {
              quotaBytes:
                dto.quotaBytes === null ? null : BigInt(dto.quotaBytes),
            }
          : {}),
        ...(dto.defaultUserQuotaBytes !== undefined
          ? {
              defaultUserQuotaBytes:
                dto.defaultUserQuotaBytes === null
                  ? null
                  : BigInt(dto.defaultUserQuotaBytes),
            }
          : {}),
        updatedAt: new Date(),
      },
      select: { defaultUserQuotaBytes: true, quotaBytes: true },
    });
    await this.recordAudit('file.quota_updated', dto.workspaceId, {
      ...(auditMetadata ?? {}),
      ...(actorUserId ? { actorUserId } : {}),
      defaultUserQuotaBytes:
        updated?.defaultUserQuotaBytes !== null &&
        updated?.defaultUserQuotaBytes !== undefined
          ? Number(updated.defaultUserQuotaBytes)
          : (dto.defaultUserQuotaBytes ?? null),
      quotaBytes:
        updated?.quotaBytes !== null && updated?.quotaBytes !== undefined
          ? Number(updated.quotaBytes)
          : (dto.quotaBytes ?? null),
    });
    return this.getUsage(dto.workspaceId);
  }

  async updateUserStorageQuota(
    dto: UpdateUserStorageQuotaDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    assertSafePositiveQuota(dto.quotaBytes, 'User quota');
    const email = dto.email?.trim().toLowerCase();
    const userId = dto.userId?.trim();
    const workspaceId = dto.workspaceId?.trim() || 'workspace-default';
    if (!email && !userId) {
      throw new BadRequestException('User id or email is required');
    }
    if (email && userId) {
      const existing = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { email: true },
      });
      if (!existing || existing.email.trim().toLowerCase() !== email) {
        throw new BadRequestException('User id and email do not match');
      }
    }
    await this.assertQuotaWithinPolicy(
      dto.quotaBytes,
      'User quota exceeds the storage policy quota',
    );
    if (dto.quotaBytes !== undefined && dto.quotaBytes !== null) {
      const workspace = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { quotaBytes: true },
      });
      if (!workspace && workspaceId !== 'workspace-default') {
        throw new NotFoundException('Workspace not found');
      }
      if (
        workspace?.quotaBytes !== null &&
        workspace?.quotaBytes !== undefined &&
        BigInt(dto.quotaBytes) > workspace.quotaBytes
      ) {
        throw new BadRequestException('User quota exceeds the workspace quota');
      }
    }
    const userWhere = userId ? { id: userId } : { email: email as string };
    const existingUser = await this.prisma.user.findUnique({
      where: userWhere,
      select: { id: true },
    });
    if (!existingUser) {
      throw new NotFoundException('User not found');
    }
    const user = await this.prisma.user.update({
      where: userWhere,
      data: {
        storageQuotaBytes:
          dto.quotaBytes === undefined || dto.quotaBytes === null
            ? null
            : BigInt(dto.quotaBytes),
        updatedAt: new Date(),
      },
      select: {
        email: true,
        id: true,
        storageQuotaBytes: true,
      },
    });
    await this.recordAudit('file.user_quota_updated', workspaceId, {
      ...(auditMetadata ?? {}),
      ...(actorUserId ? { actorUserId } : {}),
      quotaBytes:
        user.storageQuotaBytes !== null && user.storageQuotaBytes !== undefined
          ? Number(user.storageQuotaBytes)
          : null,
      userEmail: user.email,
      userId: user.id,
    });
    return {
      email: user.email,
      quotaBytes:
        user.storageQuotaBytes !== null && user.storageQuotaBytes !== undefined
          ? Number(user.storageQuotaBytes)
          : null,
      userId: user.id,
      updatedAt: new Date().toISOString(),
    };
  }

  async getStorageMode(): Promise<StorageMode> {
    return (await this.getResolvedSettings()).storageMode;
  }

  async shouldUseObjectStorageForSize(fileSizeBytes: number): Promise<boolean> {
    const settings = await this.getResolvedSettings();
    if (settings.storageMode === 'local') return false;
    if (settings.storageMode === 'object') return true;
    return fileSizeBytes >= settings.hybridObjectThresholdBytes;
  }

  async distributedStorageEnabled() {
    return (await this.getResolvedSettings()).distributedStorageEnabled;
  }

  async configured() {
    const settings = await this.getResolvedSettings();
    if (settings.storageMode === 'hybrid') {
      return this.isConfigured(settings) && Boolean(this.getLocalRoot());
    }
    return settings.distributedStorageEnabled
      ? this.isConfigured(settings)
      : Boolean(this.getLocalRoot());
  }

  async getResolvedSettings(
    options: { enableConfiguredObjectStorage?: boolean } = {},
  ) {
    return this.applyConfigFallbacks(await this.settingsRepository.get(), {
      enableConfiguredObjectStorage:
        options.enableConfiguredObjectStorage ?? true,
    });
  }

  getBucket(settings: ObjectStorageConnectionSettings) {
    const bucket = settings.bucket.trim();
    if (!bucket)
      throw new ServiceUnavailableException('Storage bucket is not configured');
    return bucket;
  }

  getLocalRoot() {
    return this.config.get<string>('storage.localRoot') ?? 'data/local-files';
  }

  async checkLocalWritable() {
    const existingRoot = await this.resolveExistingCapacityPath(
      resolve(this.getLocalRoot()),
    );
    await access(existingRoot, fsConstants.R_OK | fsConstants.W_OK);
  }

  isConfigured(settings: ObjectStorageConnectionSettings) {
    return Boolean(
      settings.bucket.trim() &&
      settings.endpoint.trim() &&
      settings.region.trim() &&
      settings.accessKeyId.trim() &&
      settings.secretAccessKey.trim(),
    );
  }

  private assertConfigured(settings: ObjectStorageConnectionSettings) {
    if (!this.isConfigured(settings)) {
      throw new ServiceUnavailableException('Object storage is not configured');
    }
  }

  private assertEndpointSafe(endpoint: string) {
    try {
      validateStorageEndpoint(endpoint);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error
          ? error.message
          : 'Object storage endpoint is invalid',
      );
    }
  }

  private withProfileState(
    settings: StorageSettings,
    physicalCapacity: StoragePhysicalCapacity,
  ): StorageSettingsResponse {
    const configDefaults = this.configStorageSettings();
    const envFallbackFields: string[] = [];
    if (!settings.storageProfileExplicit) {
      if (configDefaults.endpoint) envFallbackFields.push('endpoint');
      if (configDefaults.bucket) envFallbackFields.push('bucket');
      if (configDefaults.accessKeyId) envFallbackFields.push('accessKeyId');
      if (configDefaults.secretAccessKey) {
        envFallbackFields.push('secretAccessKey');
      }
      if (configDefaults.quotaBytes !== null) {
        envFallbackFields.push('quotaBytes');
      }
    }
    return {
      distributedStorageEnabled: settings.distributedStorageEnabled,
      storageMode: settings.storageMode,
      storagePreset: settings.storagePreset,
      hybridObjectThresholdBytes: settings.hybridObjectThresholdBytes,
      storageProfileExplicit: Boolean(settings.storageProfileExplicit),
      envFallbackFields,
      quotaBytes: settings.quotaBytes,
      endpoint: settings.endpoint,
      region: settings.region,
      bucket: settings.bucket,
      accessKeyId: settings.accessKeyId,
      forcePathStyle: settings.forcePathStyle,
      updatedAt: settings.updatedAt,
      physicalAvailableBytes: physicalCapacity.availableBytes,
      physicalCapacityBytes: physicalCapacity.capacityBytes,
      physicalCapacityCheckedAt: physicalCapacity.checkedAt,
      physicalCapacityKnown: physicalCapacity.known,
      physicalCapacityReason: physicalCapacity.reason,
      physicalQuotaLimitBytes: physicalCapacity.quotaLimitBytes,
      storageProvider: settings.storageMode,
      objectStorageConfigured: this.isConfigured(settings),
      secretAccessKeyConfigured: Boolean(settings.secretAccessKey.trim()),
      localRoot: this.getLocalRoot(),
    };
  }

  private applySettingsUpdate(
    current: StorageSettings,
    dto: UpdateStorageSettingsDto,
  ): StorageSettings {
    const storageMode: StorageMode =
      dto.storageMode !== undefined
        ? dto.storageMode
        : dto.distributedStorageEnabled !== undefined
          ? dto.distributedStorageEnabled
            ? current.storageMode === 'hybrid'
              ? 'hybrid'
              : 'object'
            : 'local'
          : current.storageMode;
    const nextEndpoint = dto.endpoint ?? current.endpoint;
    const storagePreset =
      dto.storagePreset !== undefined
        ? dto.storagePreset
        : dto.endpoint !== undefined &&
            dto.endpoint.trim() !== current.endpoint.trim() &&
            current.storagePreset === 'custom'
          ? detectStoragePresetFromEndpoint(nextEndpoint)
          : current.storagePreset;
    let hybridObjectThresholdBytes = current.hybridObjectThresholdBytes;
    if (dto.hybridObjectThresholdBytes !== undefined) {
      try {
        hybridObjectThresholdBytes = normalizeHybridObjectThresholdBytes(
          dto.hybridObjectThresholdBytes,
        );
      } catch (error) {
        throw new BadRequestException(
          error instanceof Error
            ? error.message
            : 'Hybrid storage object threshold is invalid',
        );
      }
    }
    return this.normalizeSettings({
      distributedStorageEnabled: storageMode !== 'local',
      storageMode,
      storagePreset,
      hybridObjectThresholdBytes,
      storageProfileExplicit: true,
      endpoint: nextEndpoint,
      region: dto.region ?? current.region,
      bucket: dto.bucket ?? current.bucket,
      accessKeyId: dto.accessKeyId ?? current.accessKeyId,
      secretAccessKey: dto.clearSecretAccessKey
        ? ''
        : dto.secretAccessKey === undefined || dto.secretAccessKey === ''
          ? current.secretAccessKey
          : dto.secretAccessKey,
      forcePathStyle: dto.forcePathStyle ?? current.forcePathStyle,
      quotaBytes:
        dto.quotaBytes === undefined ? current.quotaBytes : dto.quotaBytes,
      updatedAt: new Date().toISOString(),
    });
  }

  private applyConfigFallbacks(
    settings: StorageSettings,
    options: { enableConfiguredObjectStorage: boolean },
  ): StorageSettings {
    const configDefaults = this.configStorageSettings();
    const explicit = Boolean(settings.storageProfileExplicit);
    const mergedEndpoint = settings.endpoint || configDefaults.endpoint;
    const resolvedPreset =
      settings.storagePreset && settings.storagePreset !== 'custom'
        ? settings.storagePreset
        : configDefaults.storagePreset !== 'custom'
          ? configDefaults.storagePreset
          : detectStoragePresetFromEndpoint(mergedEndpoint);
    const next = this.normalizeSettings({
      ...settings,
      storageProfileExplicit: explicit,
      storagePreset: resolvedPreset,
      hybridObjectThresholdBytes:
        settings.hybridObjectThresholdBytes ||
        configDefaults.hybridObjectThresholdBytes,
      endpoint: mergedEndpoint,
      region: settings.region || configDefaults.region,
      bucket: settings.bucket || configDefaults.bucket,
      accessKeyId: settings.accessKeyId || configDefaults.accessKeyId,
      secretAccessKey:
        settings.secretAccessKey || configDefaults.secretAccessKey,
      forcePathStyle: settings.forcePathStyle ?? configDefaults.forcePathStyle,
      quotaBytes:
        settings.quotaBytes !== null
          ? settings.quotaBytes
          : !explicit
            ? configDefaults.quotaBytes
            : null,
    });
    const allowEnvAutoEnable =
      !explicit &&
      options.enableConfiguredObjectStorage &&
      this.isConfigured(configDefaults);
    const configuredObject = this.isConfigured(next);
    const requestedMode = normalizeStorageMode(
      settings.storageMode,
      settings.distributedStorageEnabled,
    );
    let effectiveMode: StorageMode = requestedMode;
    if (effectiveMode === 'local' && allowEnvAutoEnable) {
      effectiveMode =
        configDefaults.storageMode === 'hybrid' ? 'hybrid' : 'object';
    }
    if (effectiveMode !== 'local' && !configuredObject) {
      effectiveMode = 'local';
    }
    return {
      ...next,
      storageMode: effectiveMode,
      distributedStorageEnabled: effectiveMode !== 'local',
    };
  }

  private configStorageSettings(): StorageSettings {
    const endpoint = this.config.get<string>('storage.endpoint') ?? '';
    const envModeRaw = this.config.get<string>('storage.mode');
    const storageMode = normalizeStorageMode(envModeRaw, true);
    const envPresetRaw = this.config.get<string>('storage.preset');
    const storagePreset = normalizeStoragePreset(
      envPresetRaw && envPresetRaw !== 'custom' ? envPresetRaw : undefined,
      endpoint,
    );
    const envThreshold = this.config.get<number | null>(
      'storage.hybridObjectThresholdBytes',
    );
    return this.normalizeSettings({
      distributedStorageEnabled: storageMode !== 'local',
      storageMode,
      storagePreset,
      hybridObjectThresholdBytes:
        envThreshold && Number.isSafeInteger(envThreshold) && envThreshold > 0
          ? envThreshold
          : DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES,
      quotaBytes: this.config.get<number | null>('storage.quotaBytes') ?? null,
      endpoint,
      region: this.config.get<string>('storage.region') ?? 'us-east-1',
      bucket: this.config.get<string>('storage.bucket') ?? '',
      accessKeyId: this.config.get<string>('storage.accessKeyId') ?? '',
      secretAccessKey: this.config.get<string>('storage.secretAccessKey') ?? '',
      forcePathStyle:
        this.config.get<boolean>('storage.forcePathStyle') ?? true,
      updatedAt: new Date(0).toISOString(),
    });
  }

  private normalizeSettings(settings: StorageSettings): StorageSettings {
    const storageMode = normalizeStorageMode(
      settings.storageMode,
      settings.distributedStorageEnabled,
    );
    const endpoint = normalizeStorageEndpoint(settings.endpoint);
    const storagePreset = normalizeStoragePreset(
      settings.storagePreset,
      endpoint,
    );
    const hybridObjectThresholdBytes = normalizeHybridObjectThresholdBytes(
      settings.hybridObjectThresholdBytes,
    );
    return {
      ...settings,
      distributedStorageEnabled: storageMode !== 'local',
      storageMode,
      storagePreset,
      hybridObjectThresholdBytes,
      quotaBytes: this.normalizeQuotaBytes(settings.quotaBytes),
      endpoint,
      region: settings.region.trim() || 'us-east-1',
      bucket: settings.bucket.trim(),
      accessKeyId: settings.accessKeyId.trim(),
      secretAccessKey: settings.secretAccessKey.trim(),
    };
  }

  private assertBucketAndRegionValid(settings: {
    bucket: string;
    endpoint: string;
    forcePathStyle: boolean;
    region: string;
    storagePreset: StorageSettings['storagePreset'];
  }) {
    try {
      assertS3ConfigurationRfcCompliant(settings);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error
          ? error.message
          : 'Object storage configuration is invalid',
      );
    }
  }

  private normalizeQuotaBytes(quotaBytes: number | null | undefined) {
    if (quotaBytes === null || quotaBytes === undefined) return null;
    if (!Number.isFinite(quotaBytes) || quotaBytes <= 0) {
      throw new BadRequestException('Storage quota must be a positive number');
    }
    return Math.trunc(quotaBytes);
  }

  private async recordAudit(
    action: string,
    target: string,
    metadata: Record<string, unknown>,
    options: { workspaceId?: string | null } = {},
  ) {
    if (
      !this.prisma?.auditEvent ||
      typeof this.prisma.auditEvent.create !== 'function'
    ) {
      return;
    }
    const workspaceId =
      options.workspaceId !== undefined ? options.workspaceId : target;
    const actor =
      typeof metadata.actorUserId === 'string' && metadata.actorUserId.trim()
        ? 'account'
        : 'workspace';
    const event = createAuditEvent({
      action,
      actor,
      target,
      workspaceId,
      metadata,
    });
    await this.prisma.auditEvent.create({
      data: {
        id: event.id,
        action: event.action,
        actor: event.actor,
        target: event.target,
        workspaceId: event.workspaceId,
        shareToken: event.shareToken,
        nodeId: event.nodeId,
        metadata: event.metadata as Prisma.InputJsonValue,
      },
    });
  }

  private async getPhysicalCapacity(
    settings: StorageSettings,
  ): Promise<StoragePhysicalCapacity> {
    const checkedAt = new Date().toISOString();
    if (settings.storageMode === 'object') {
      return (
        (await this.getObjectStoragePhysicalCapacity(checkedAt)) ?? {
          availableBytes: null,
          capacityBytes: null,
          checkedAt,
          known: false,
          quotaLimitBytes: null,
          reason: 'object-storage-capacity-unavailable',
        }
      );
    }

    const localCapacity = await this.getLocalPhysicalCapacity(checkedAt);
    if (settings.storageMode === 'hybrid') {
      const objectCapacity =
        await this.getObjectStoragePhysicalCapacity(checkedAt);
      if (objectCapacity?.known && localCapacity.known) {
        return {
          availableBytes:
            (localCapacity.availableBytes ?? 0) +
            (objectCapacity.availableBytes ?? 0),
          capacityBytes:
            (localCapacity.capacityBytes ?? 0) +
            (objectCapacity.capacityBytes ?? 0),
          checkedAt,
          known: true,
          quotaLimitBytes:
            localCapacity.quotaLimitBytes !== null &&
            objectCapacity.quotaLimitBytes !== null
              ? localCapacity.quotaLimitBytes + objectCapacity.quotaLimitBytes
              : null,
          reason: null,
        };
      }
      // In hybrid mode, object capacity is elastic when metrics are absent; surface local disk capacity
      // without artificially capping policy quotas to the local disk size.
      return {
        ...localCapacity,
        quotaLimitBytes: null,
      };
    }

    return localCapacity;
  }

  private async getLocalPhysicalCapacity(
    checkedAt: string,
  ): Promise<StoragePhysicalCapacity> {
    try {
      const root = await this.resolveExistingCapacityPath(
        resolve(this.getLocalRoot()),
      );
      const stats = await statfs(root);
      const availableBytes = Number(stats.bavail) * Number(stats.bsize);
      const capacityBytes = Number(stats.blocks) * Number(stats.bsize);
      const usedBytes = await this.getLocalUsedBytes();
      return {
        availableBytes,
        capacityBytes,
        checkedAt,
        known:
          Number.isFinite(availableBytes) && Number.isFinite(capacityBytes),
        quotaLimitBytes:
          Number.isFinite(availableBytes) && Number.isFinite(capacityBytes)
            ? Math.min(capacityBytes, usedBytes + availableBytes)
            : Number.isFinite(availableBytes)
              ? usedBytes + availableBytes
              : null,
        reason: null,
      };
    } catch {
      return {
        availableBytes: null,
        capacityBytes: null,
        checkedAt,
        known: false,
        quotaLimitBytes: null,
        reason: 'local-capacity-unavailable',
      };
    }
  }

  private async getObjectStoragePhysicalCapacity(
    checkedAt: string,
  ): Promise<StoragePhysicalCapacity | null> {
    const metricsEndpoint = this.getMetricsEndpoint();
    if (!metricsEndpoint) return null;

    try {
      const metrics = await this.fetchObjectStorageMetrics(metricsEndpoint);
      const capacityBytes = readFirstPrometheusMetric(metrics, [
        'minio_cluster_capacity_usable_total_bytes',
        'minio_cluster_health_capacity_usable_total_bytes',
        'minio_cluster_capacity_raw_total_bytes',
        'minio_cluster_health_capacity_raw_total_bytes',
      ]);
      const availableBytes = readFirstPrometheusMetric(metrics, [
        'minio_cluster_capacity_usable_free_bytes',
        'minio_cluster_health_capacity_usable_free_bytes',
        'minio_cluster_capacity_raw_free_bytes',
        'minio_cluster_health_capacity_raw_free_bytes',
      ]);
      if (
        capacityBytes === null ||
        availableBytes === null ||
        capacityBytes <= 0
      ) {
        return null;
      }

      const boundedAvailableBytes = Math.min(
        Math.max(0, availableBytes),
        capacityBytes,
      );
      return {
        availableBytes: boundedAvailableBytes,
        capacityBytes,
        checkedAt,
        known: true,
        quotaLimitBytes: capacityBytes,
        reason: null,
      };
    } catch {
      return null;
    }
  }

  private getMetricsEndpoint() {
    const metricsEndpoint = this.config
      .get<string>('storage.metricsEndpoint')
      ?.trim();
    if (!metricsEndpoint) return null;

    try {
      return validateOutboundHttpUrl(metricsEndpoint, {
        label: 'Storage metrics endpoint',
        production: false,
      }).toString();
    } catch {
      return null;
    }
  }

  private async fetchObjectStorageMetrics(metricsEndpoint: string) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);
    const metricsBearerToken = this.config
      .get<string>('storage.metricsBearerToken')
      ?.trim();

    try {
      const response = await fetch(metricsEndpoint, {
        dispatcher: this.metricsDispatcher,
        headers: {
          Accept: 'text/plain',
          ...(metricsBearerToken
            ? { Authorization: `Bearer ${metricsBearerToken}` }
            : {}),
        },
        redirect: 'manual',
        signal: controller.signal,
      } as RequestInit);
      if (response.status >= 300 && response.status < 400) return '';
      if (!response.ok) return '';
      return response.text();
    } finally {
      clearTimeout(timeout);
    }
  }

  private async resolveExistingCapacityPath(path: string): Promise<string> {
    try {
      const pathStat = await stat(path);
      if (pathStat.isDirectory()) return path;
    } catch {
      const parent = dirname(path);
      if (parent !== path) return this.resolveExistingCapacityPath(parent);
    }
    return path;
  }

  private async getLocalUsedBytes() {
    const [fileStats, versionStats] = await Promise.all([
      this.prisma.fileNode.aggregate({
        where: {
          objectKey: { startsWith: 'local/' },
          sizeBytes: { not: null },
        },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileVersion.aggregate({
        where: {
          objectKey: { startsWith: 'local/' },
        },
        _sum: { sizeBytes: true },
      }),
    ]);
    return (
      Number(fileStats._sum.sizeBytes ?? 0) +
      Number(versionStats._sum.sizeBytes ?? 0)
    );
  }

  private assertStoragePolicyQuotaWithinCapacity(
    settings: StorageSettings,
    physicalCapacity: StoragePhysicalCapacity,
  ) {
    if (settings.quotaBytes === null) return;
    if (!physicalCapacity.known || physicalCapacity.quotaLimitBytes === null) {
      return;
    }
    if (settings.quotaBytes > physicalCapacity.quotaLimitBytes) {
      throw new BadRequestException(
        'Storage policy quota exceeds physical storage capacity',
      );
    }
  }

  private async assertQuotaWithinPolicy(
    quotaBytes: number | null | undefined,
    message: string,
  ) {
    if (quotaBytes === null || quotaBytes === undefined) return;
    const storagePolicyQuotaBytes = await this.getConfiguredQuotaBytes();
    if (
      storagePolicyQuotaBytes !== null &&
      quotaBytes > storagePolicyQuotaBytes
    ) {
      throw new BadRequestException(message);
    }
    if (storagePolicyQuotaBytes === null) {
      const settings = await this.getResolvedSettings();
      const physicalCapacity = await this.getPhysicalCapacity(settings);
      if (
        physicalCapacity.known &&
        physicalCapacity.quotaLimitBytes !== null &&
        quotaBytes > physicalCapacity.quotaLimitBytes
      ) {
        throw new BadRequestException({
          code: 'STORAGE_PHYSICAL_CAPACITY_EXCEEDED',
          message: 'Quota exceeds physical storage capacity',
        });
      }
    }
  }

  private getUsageTrendRows(workspaceId: string, since: Date) {
    if (this.prisma.isSqlite()) {
      return this.prisma.$queryRaw<
        Array<{
          bytes: bigint | number | null;
          count: bigint | number;
          date: string;
        }>
      >`
        select
          substr(created_at, 1, 10) as date,
          coalesce(sum(size_bytes), 0) as bytes,
          count(*) as count
        from file_nodes
        where workspace_id = ${workspaceId}
          and space_scope = 'workspace'
          and archived_at is null
          and size_bytes is not null
          and created_at >= ${since}
        group by substr(created_at, 1, 10)
      `;
    }

    return this.prisma.$queryRaw<
      Array<{ bytes: bigint | null; count: bigint; date: string }>
    >`
      select
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') as date,
        coalesce(sum(size_bytes), 0)::bigint as bytes,
        count(*)::bigint as count
      from file_nodes
      where workspace_id = ${workspaceId}
        and space_scope = 'workspace'
        and archived_at is null
        and size_bytes is not null
        and created_at >= ${since}
      group by to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')
    `;
  }

  private async fetchFolderPathMap(folderIds: string[]) {
    const rowById = new Map<
      string,
      { id: string; name: string; parentNodeId: string | null }
    >();
    let pendingIds = new Set([...new Set(folderIds)]);

    while (pendingIds.size > 0) {
      const rows = await this.prisma.fileNode.findMany({
        where: { id: { in: [...pendingIds] } },
        select: { id: true, name: true, parentNodeId: true },
      });
      pendingIds = new Set<string>();
      rows.forEach((row) => {
        rowById.set(row.id, row);
        if (row.parentNodeId && !rowById.has(row.parentNodeId)) {
          pendingIds.add(row.parentNodeId);
        }
      });
    }

    return buildFolderPathMap([...rowById.values()]);
  }
}
