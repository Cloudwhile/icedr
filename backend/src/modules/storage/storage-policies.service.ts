import { HeadBucketCommand } from '@aws-sdk/client-s3';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { constants as fsConstants } from 'fs';
import { access, mkdir } from 'fs/promises';
import { relative, resolve, sep } from 'path';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { createAuditEvent } from '../logs/audit-events';
import { normalizeStorageEndpoint } from './storage-endpoint-policy';
import {
  ActivateStoragePolicyDto,
  CreateStoragePolicyDto,
  type ResolvedStoragePolicySummary,
  type StorageFolderMountItem,
  type StorageMountListResponse,
  type StorageMountSource,
  type StoragePolicyListResponse,
  type StoragePolicyRecord,
  type StoragePolicyResponse,
  type StoragePolicyStatus,
  type StoragePolicyTestResponse,
  TestStoragePolicyDto,
  UpdateStorageMountDto,
  UpdateStoragePolicyDto,
} from './storage-policies.dto';
import {
  DEFAULT_LOCAL_STORAGE_POLICY_ID,
  StoragePoliciesRepository,
} from './storage-policies.repository';
import {
  assertObjectPolicyRfcCompliant,
  defaultForcePathStyleForProvider,
  defaultRegionForProvider,
  mergeStoragePolicyUpdate,
  normalizeLocalPolicySubpath,
  normalizeStoragePolicyDraft,
  probeLocalDirectoryCapacity,
} from './storage-policy-validation';
import {
  assertQuotaHierarchyAgainstPolicy,
  assertSafePositiveQuota,
} from './storage-quota-policy';
import { StorageSettingsUsageService } from './storage-settings-usage.service';

@Injectable()
export class StoragePoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: StoragePoliciesRepository,
    private readonly settingsUsage: StorageSettingsUsageService,
  ) {}

  async listPolicies(): Promise<StoragePolicyListResponse> {
    const [
      policies,
      fileGroups,
      versionGroups,
      folderMountGroups,
      wsMountGroups,
    ] = await Promise.all([
      this.repository.listAll(),
      this.prisma.fileNode.groupBy({
        by: ['storagePolicyId'],
        where: {
          archivedAt: null,
          sizeBytes: { not: null },
          storagePolicyId: { not: null },
        },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileVersion.groupBy({
        by: ['storagePolicyId'],
        where: { storagePolicyId: { not: null } },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.fileNode.groupBy({
        by: ['mountedStoragePolicyId'],
        where: {
          archivedAt: null,
          kind: 'folder',
          mountedStoragePolicyId: { not: null },
        },
        _count: { _all: true },
      }),
      this.prisma.workspace.groupBy({
        by: ['storagePolicyId'],
        where: { storagePolicyId: { not: null } },
        _count: { _all: true },
      }),
    ]);

    const usageMap = new Map<string, { bytes: number; files: number }>();
    for (const row of fileGroups) {
      if (!row.storagePolicyId) continue;
      const cur = usageMap.get(row.storagePolicyId) ?? { bytes: 0, files: 0 };
      cur.files += row._count._all;
      cur.bytes += Number(row._sum.sizeBytes ?? 0);
      usageMap.set(row.storagePolicyId, cur);
    }
    for (const row of versionGroups) {
      if (!row.storagePolicyId) continue;
      const cur = usageMap.get(row.storagePolicyId) ?? { bytes: 0, files: 0 };
      cur.bytes += Number(row._sum.sizeBytes ?? 0);
      usageMap.set(row.storagePolicyId, cur);
    }

    const mountMap = new Map<string, number>();
    for (const row of folderMountGroups) {
      if (!row.mountedStoragePolicyId) continue;
      mountMap.set(
        row.mountedStoragePolicyId,
        (mountMap.get(row.mountedStoragePolicyId) ?? 0) + row._count._all,
      );
    }
    for (const row of wsMountGroups) {
      if (!row.storagePolicyId) continue;
      mountMap.set(
        row.storagePolicyId,
        (mountMap.get(row.storagePolicyId) ?? 0) + row._count._all,
      );
    }

    const items = await Promise.all(
      policies.map((policy) =>
        this.toResponse(
          policy,
          usageMap.get(policy.id) ?? { bytes: 0, files: 0 },
          mountMap.get(policy.id) ?? 0,
        ),
      ),
    );

    const defaultPolicy = items.find((item) => item.isDefault) ?? null;
    return {
      policies: items,
      summary: {
        total: items.length,
        active: items.filter((item) => item.enabled && item.configured).length,
        draft: items.filter((item) => !item.configured).length,
        mounted: items.reduce((sum, item) => sum + item.mountCount, 0),
        defaultPolicyId: defaultPolicy?.id ?? null,
      },
    };
  }

  async getPolicyResponse(id: string): Promise<StoragePolicyResponse> {
    const list = await this.listPolicies();
    const found = list.policies.find((item) => item.id === id);
    if (!found) throw new NotFoundException('Storage policy not found');
    return found;
  }

  async findPolicyRecord(id: string): Promise<StoragePolicyRecord | null> {
    return this.repository.findById(id);
  }

  async listPolicyRecords(): Promise<StoragePolicyRecord[]> {
    return this.repository.listAll();
  }

  async hasConfiguredObjectPolicy(): Promise<boolean> {
    const policies = await this.repository.listAll();
    return policies.some(
      (policy) =>
        policy.providerType !== 'local' &&
        policy.enabled &&
        this.isPolicyConfigured(policy),
    );
  }

  async createPolicy(
    dto: CreateStoragePolicyDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ): Promise<StoragePolicyResponse> {
    assertSafePositiveQuota(dto.quotaBytes, 'Storage policy quota');
    const normalized = normalizeStoragePolicyDraft({
      name: dto.name,
      providerType: dto.providerType,
      enabled: Boolean(dto.enabled),
      isDefault: Boolean(dto.isDefault),
      localSubpath: dto.localSubpath ?? '',
      endpoint: dto.endpoint ?? '',
      region: dto.region ?? defaultRegionForProvider(dto.providerType),
      bucket: dto.bucket ?? '',
      accessKeyId: dto.accessKeyId ?? '',
      secretAccessKey: dto.secretAccessKey ?? '',
      forcePathStyle:
        dto.forcePathStyle ??
        defaultForcePathStyleForProvider(dto.providerType),
      quotaBytes: dto.quotaBytes ?? null,
    });

    this.validatePolicyRecord(normalized, {
      requireComplete: normalized.enabled || normalized.isDefault,
    });

    if (normalized.providerType === 'local' && normalized.localSubpath) {
      await this.assertLocalSubpathUnique(normalized.localSubpath);
    }

    if (normalized.isDefault && normalized.quotaBytes !== null) {
      await assertQuotaHierarchyAgainstPolicy(this.prisma, {
        storagePolicyQuotaBytes: BigInt(normalized.quotaBytes),
      });
    }

    const created = await this.repository.create(normalized);
    await this.syncLegacyMirrorIfDefault(created);
    await this.recordAudit('system.storage_policy_created', created.name, {
      ...(auditMetadata ?? {}),
      ...(actorUserId ? { actorUserId } : {}),
      policyId: created.id,
      isDefault: created.isDefault,
      enabled: created.enabled,
      name: created.name,
      providerType: created.providerType,
    });
    return this.getPolicyResponse(created.id);
  }

  async updatePolicy(
    id: string,
    dto: UpdateStoragePolicyDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ): Promise<StoragePolicyResponse> {
    assertSafePositiveQuota(dto.quotaBytes, 'Storage policy quota');
    const existing = await this.repository.findById(id);
    if (!existing) throw new NotFoundException('Storage policy not found');

    const candidate = mergeStoragePolicyUpdate(existing, dto);
    this.validatePolicyRecord(candidate, {
      requireComplete: candidate.enabled || candidate.isDefault,
    });

    if (
      candidate.providerType === 'local' &&
      candidate.localSubpath &&
      candidate.localSubpath !== existing.localSubpath
    ) {
      await this.assertLocalSubpathUnique(candidate.localSubpath, id);
    }

    if (
      id === DEFAULT_LOCAL_STORAGE_POLICY_ID &&
      (candidate.providerType !== 'local' || candidate.localSubpath !== '')
    ) {
      throw new BadRequestException(
        'Built-in default local storage policy root path cannot be changed; create a new local policy for an isolated subdirectory',
      );
    }

    if (candidate.isDefault && candidate.quotaBytes !== null) {
      await assertQuotaHierarchyAgainstPolicy(this.prisma, {
        storagePolicyQuotaBytes: BigInt(candidate.quotaBytes),
      });
    }

    const updated = await this.repository.update(id, (current) => {
      const merged = mergeStoragePolicyUpdate(current, dto);
      this.validatePolicyRecord(merged, {
        requireComplete: merged.enabled || merged.isDefault,
      });
      return merged;
    });
    await this.syncLegacyMirrorIfDefault(updated);
    await this.recordAudit('system.storage_policy_updated', updated.name, {
      ...(auditMetadata ?? {}),
      ...(actorUserId ? { actorUserId } : {}),
      policyId: updated.id,
      isDefault: updated.isDefault,
      enabled: updated.enabled,
      name: updated.name,
      providerType: updated.providerType,
    });
    return this.getPolicyResponse(updated.id);
  }

  async activatePolicy(
    id: string,
    dto: ActivateStoragePolicyDto = {},
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ): Promise<StoragePolicyResponse> {
    const existing = await this.repository.findById(id);
    if (!existing) throw new NotFoundException('Storage policy not found');
    const next = {
      ...existing,
      enabled: true,
      isDefault: dto.setAsDefault ? true : existing.isDefault,
    };
    this.validatePolicyRecord(next, { requireComplete: true });
    if (next.isDefault && next.quotaBytes !== null) {
      await assertQuotaHierarchyAgainstPolicy(this.prisma, {
        storagePolicyQuotaBytes: BigInt(next.quotaBytes),
      });
    }
    const updated = await this.repository.update(id, (current) => ({
      name: current.name,
      providerType: current.providerType,
      enabled: true,
      isDefault: dto.setAsDefault ? true : current.isDefault,
      localSubpath: current.localSubpath,
      endpoint: current.endpoint,
      region: current.region,
      bucket: current.bucket,
      accessKeyId: current.accessKeyId,
      secretAccessKey: current.secretAccessKey,
      forcePathStyle: current.forcePathStyle,
      quotaBytes: current.quotaBytes,
    }));
    await this.syncLegacyMirrorIfDefault(updated);
    await this.recordAudit('system.storage_policy_activated', updated.name, {
      ...(auditMetadata ?? {}),
      ...(actorUserId ? { actorUserId } : {}),
      policyId: updated.id,
      name: updated.name,
      isDefault: updated.isDefault,
      providerType: updated.providerType,
    });
    return this.getPolicyResponse(updated.id);
  }

  async deletePolicy(
    id: string,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    if (id === DEFAULT_LOCAL_STORAGE_POLICY_ID) {
      throw new ConflictException({
        code: 'STORAGE_BUILTIN_POLICY_PROTECTED',
        message: 'Built-in local storage policy cannot be deleted',
      });
    }
    const deleted = await this.repository.delete(id);
    await this.recordAudit('system.storage_policy_deleted', deleted.name, {
      ...(auditMetadata ?? {}),
      ...(actorUserId ? { actorUserId } : {}),
      policyId: id,
      name: deleted.name,
      providerType: deleted.providerType,
    });
    return { deleted: true, id };
  }

  async testPolicy(
    dto: TestStoragePolicyDto,
  ): Promise<StoragePolicyTestResponse> {
    const base = dto.policyId
      ? await this.repository.findById(dto.policyId)
      : null;
    const providerType = dto.providerType ?? base?.providerType ?? 'custom';
    const candidate = normalizeStoragePolicyDraft({
      name: dto.name ?? base?.name ?? 'Test Policy',
      providerType,
      enabled: true,
      isDefault: false,
      localSubpath: dto.localSubpath ?? base?.localSubpath ?? '',
      endpoint: dto.endpoint ?? base?.endpoint ?? '',
      region:
        dto.region ?? base?.region ?? defaultRegionForProvider(providerType),
      bucket: dto.bucket ?? base?.bucket ?? '',
      accessKeyId: dto.accessKeyId ?? base?.accessKeyId ?? '',
      secretAccessKey: dto.clearSecretAccessKey
        ? ''
        : dto.secretAccessKey?.trim()
          ? dto.secretAccessKey.trim()
          : (base?.secretAccessKey ?? ''),
      forcePathStyle:
        dto.forcePathStyle ??
        base?.forcePathStyle ??
        defaultForcePathStyleForProvider(providerType),
      quotaBytes: dto.quotaBytes ?? base?.quotaBytes ?? null,
    });

    this.validatePolicyRecord(candidate, { requireComplete: true });

    if (candidate.providerType === 'local') {
      const targetDir = this.resolveLocalPolicyRoot(candidate.localSubpath);
      await mkdir(targetDir, { recursive: true });
      await access(targetDir, fsConstants.R_OK | fsConstants.W_OK);
      return {
        ok: true,
        providerType: 'local',
        target: candidate.localSubpath
          ? `${this.settingsUsage.getLocalRoot()}/${candidate.localSubpath}`
          : this.settingsUsage.getLocalRoot(),
        checkedAt: new Date().toISOString(),
      };
    }

    const client = this.settingsUsage.createClient({
      endpoint: candidate.endpoint,
      region: candidate.region,
      bucket: candidate.bucket,
      accessKeyId: candidate.accessKeyId,
      secretAccessKey: candidate.secretAccessKey,
      forcePathStyle: candidate.forcePathStyle,
    });
    try {
      await client.send(new HeadBucketCommand({ Bucket: candidate.bucket }));
    } catch {
      throw new ServiceUnavailableException(
        'Object storage connection test failed; verify endpoint, bucket, region, and credentials',
      );
    }
    return {
      ok: true,
      providerType: candidate.providerType,
      target: `${normalizeStorageEndpoint(candidate.endpoint)}/${candidate.bucket}`,
      checkedAt: new Date().toISOString(),
    };
  }

  async listMounts(
    workspaceId = 'workspace-default',
  ): Promise<StorageMountListResponse> {
    const [workspace, policiesList, mountedFolders] = await Promise.all([
      this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { id: true, storagePolicyId: true },
      }),
      this.listPolicies(),
      this.prisma.fileNode.findMany({
        where: {
          workspaceId,
          spaceScope: 'workspace',
          archivedAt: null,
          kind: 'folder',
          mountedStoragePolicyId: { not: null },
        },
        select: {
          id: true,
          name: true,
          parentNodeId: true,
          workspaceId: true,
          mountedStoragePolicyId: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: 'desc' },
      }),
    ]);
    if (!workspace) {
      throw new NotFoundException('Workspace not found');
    }

    const policyById = new Map(
      policiesList.policies.map((item) => [item.id, item]),
    );
    const defaultPolicy =
      policiesList.policies.find((item) => item.isDefault) ??
      policiesList.policies.find((item) => item.enabled && item.configured) ??
      null;
    const explicitWsPolicy = workspace.storagePolicyId
      ? (policyById.get(workspace.storagePolicyId) ?? null)
      : null;
    const effectiveWsPolicy =
      explicitWsPolicy &&
      explicitWsPolicy.enabled &&
      explicitWsPolicy.configured
        ? explicitWsPolicy
        : defaultPolicy;

    const pathMap = await this.buildFolderPaths(
      workspaceId,
      mountedFolders.map((item) => item.id),
    );
    const folderMounts: StorageFolderMountItem[] = mountedFolders
      .map((folder) => {
        const policyId = folder.mountedStoragePolicyId;
        if (!policyId) return null;
        const policy = policyById.get(policyId);
        return {
          nodeId: folder.id,
          name: folder.name,
          path: pathMap.get(folder.id) ?? `/${folder.name}`,
          workspaceId: folder.workspaceId,
          policyId,
          policyName: policy?.name ?? policyId,
          providerType: policy?.providerType ?? 'custom',
          policyEnabled: Boolean(policy?.enabled && policy?.configured),
          updatedAt: folder.updatedAt.toISOString(),
        };
      })
      .filter((item): item is StorageFolderMountItem => item !== null)
      .sort((left, right) => left.path.localeCompare(right.path));

    return {
      workspaceId,
      globalDefaultPolicy: defaultPolicy
        ? {
            id: defaultPolicy.id,
            name: defaultPolicy.name,
            providerType: defaultPolicy.providerType,
            status: defaultPolicy.status,
          }
        : null,
      workspacePolicyId: workspace.storagePolicyId ?? null,
      effectiveWorkspacePolicy: effectiveWsPolicy
        ? {
            id: effectiveWsPolicy.id,
            name: effectiveWsPolicy.name,
            providerType: effectiveWsPolicy.providerType,
            status: effectiveWsPolicy.status,
          }
        : null,
      folderMounts,
    };
  }

  async setWorkspaceMount(
    workspaceId: string,
    dto: UpdateStorageMountDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, name: true },
    });
    if (!workspace) throw new NotFoundException('Workspace not found');

    const policyId = dto.policyId?.trim() || null;
    if (policyId) {
      await this.requireMountablePolicy(policyId);
    }

    await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        storagePolicyId: policyId,
        updatedAt: new Date(),
      },
    });
    await this.recordAudit(
      'system.workspace_storage_mount_updated',
      workspace.name || workspaceId,
      {
        ...(auditMetadata ?? {}),
        ...(actorUserId ? { actorUserId } : {}),
        name: workspace.name || workspaceId,
        policyId,
      },
      workspaceId,
    );
    return this.listMounts(workspaceId);
  }

  async setFolderMount(
    nodeId: string,
    dto: UpdateStorageMountDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ): Promise<ResolvedStoragePolicySummary> {
    const folder = await this.prisma.fileNode.findUnique({
      where: { id: nodeId },
      select: {
        id: true,
        name: true,
        kind: true,
        spaceScope: true,
        archivedAt: true,
        workspaceId: true,
      },
    });
    if (
      !folder ||
      folder.archivedAt ||
      (folder.spaceScope ?? 'workspace') !== 'workspace'
    ) {
      throw new NotFoundException('Folder not found');
    }
    if (folder.kind !== 'folder') {
      throw new BadRequestException(
        'Storage policy mounts can only be bound to folders',
      );
    }

    const policyId = dto.policyId?.trim() || null;
    if (policyId) {
      await this.requireMountablePolicy(policyId);
    }

    await this.prisma.fileNode.update({
      where: { id: nodeId },
      data: {
        mountedStoragePolicyId: policyId,
        updatedAt: new Date(),
      },
    });
    await this.recordAudit(
      'file.folder_storage_mount_updated',
      folder.name,
      {
        ...(auditMetadata ?? {}),
        ...(actorUserId ? { actorUserId } : {}),
        nodeName: folder.name,
        policyId,
      },
      folder.workspaceId,
      nodeId,
    );
    return this.resolveEffectiveSummaryForNode(folder.workspaceId, nodeId);
  }

  async resolveEffectiveWritePolicy(input: {
    workspaceId: string;
    parentNodeId?: string | null;
  }): Promise<{
    policy: StoragePolicyRecord;
    source: StorageMountSource;
    mountedNodeId: string | null;
    explicitPolicyId: string | null;
  }> {
    const policies = await this.repository.listAll();
    const activeById = new Map(
      policies
        .filter((policy) => policy.enabled && this.isPolicyConfigured(policy))
        .map((policy) => [policy.id, policy]),
    );

    let explicitPolicyId: string | null = null;
    let cursorId = input.parentNodeId?.trim() || null;
    let depth = 0;
    while (cursorId && depth < 64) {
      const node = await this.prisma.fileNode.findUnique({
        where: { id: cursorId },
        select: {
          id: true,
          parentNodeId: true,
          mountedStoragePolicyId: true,
          workspaceId: true,
        },
      });
      if (!node || node.workspaceId !== input.workspaceId) break;
      if (depth === 0) {
        explicitPolicyId = node.mountedStoragePolicyId ?? null;
      }
      if (node.mountedStoragePolicyId) {
        const matched = activeById.get(node.mountedStoragePolicyId);
        if (matched) {
          return {
            policy: matched,
            source: depth === 0 ? 'folder' : 'ancestor',
            mountedNodeId: node.id,
            explicitPolicyId,
          };
        }
      }
      cursorId = node.parentNodeId;
      depth += 1;
    }

    const workspace = await this.prisma.workspace.findUnique({
      where: { id: input.workspaceId },
      select: { storagePolicyId: true },
    });
    if (workspace?.storagePolicyId) {
      const matched = activeById.get(workspace.storagePolicyId);
      if (matched) {
        return {
          policy: matched,
          source: 'workspace',
          mountedNodeId: null,
          explicitPolicyId,
        };
      }
    }

    const fallback =
      policies.find(
        (item) =>
          item.isDefault && item.enabled && this.isPolicyConfigured(item),
      ) ??
      policies.find((item) => item.enabled && this.isPolicyConfigured(item)) ??
      (await this.repository.getDefaultPolicy());

    return {
      policy: fallback,
      source: 'global',
      mountedNodeId: null,
      explicitPolicyId,
    };
  }

  async resolveEffectiveSummaryForNode(
    workspaceId: string,
    nodeId: string | null,
    access?: { actorUserId?: string; enforceNodeAccess?: boolean },
  ): Promise<ResolvedStoragePolicySummary> {
    if (nodeId && access?.enforceNodeAccess) {
      const node = await this.prisma.fileNode.findUnique({
        where: { id: nodeId },
        select: {
          id: true,
          workspaceId: true,
          spaceScope: true,
          ownerUserId: true,
        },
      });
      if (!node || node.workspaceId !== workspaceId) {
        throw new NotFoundException('File node not found');
      }
      if (
        node.spaceScope === 'personal' &&
        node.ownerUserId !== access.actorUserId
      ) {
        throw new NotFoundException('File node not found');
      }
    }
    const resolved = await this.resolveEffectiveWritePolicy({
      workspaceId,
      parentNodeId: nodeId,
    });
    return {
      policyId: resolved.policy.id,
      policyName: resolved.policy.name,
      providerType: resolved.policy.providerType,
      source: resolved.source,
      mountedNodeId: resolved.mountedNodeId,
      explicitPolicyId: resolved.explicitPolicyId,
    };
  }

  async resolvePolicyForBlob(input: {
    policyId?: string | null;
    objectKey: string;
  }): Promise<StoragePolicyRecord | null> {
    if (input.policyId?.trim()) {
      const direct = await this.repository.findById(input.policyId.trim());
      if (direct) return direct;
    }

    const key = input.objectKey.trim();
    if (!key) return null;

    const [nodeMatch, versionMatch, sessionMatch, previewMatch] =
      await Promise.all([
        this.prisma.fileNode.findFirst({
          where: { objectKey: key, storagePolicyId: { not: null } },
          select: { storagePolicyId: true },
        }),
        this.prisma.fileVersion.findFirst({
          where: { objectKey: key, storagePolicyId: { not: null } },
          select: { storagePolicyId: true },
        }),
        this.prisma.uploadSession.findFirst({
          where: { objectKey: key, storagePolicyId: { not: null } },
          select: { storagePolicyId: true },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.previewArtifact.findFirst({
          where: {
            OR: [{ previewObjectKey: key }, { sourceObjectKey: key }],
            storagePolicyId: { not: null },
          },
          select: { storagePolicyId: true },
        }),
      ]);

    const discoveredId =
      nodeMatch?.storagePolicyId ??
      versionMatch?.storagePolicyId ??
      sessionMatch?.storagePolicyId ??
      previewMatch?.storagePolicyId ??
      null;
    if (discoveredId) {
      const policy = await this.repository.findById(discoveredId);
      if (policy) return policy;
    }

    if (key.startsWith('local/')) {
      return this.repository.findById(DEFAULT_LOCAL_STORAGE_POLICY_ID);
    }

    const all = await this.repository.listAll();
    return (
      all.find(
        (item) =>
          item.providerType !== 'local' &&
          item.isDefault &&
          this.isPolicyConfigured(item),
      ) ??
      all.find(
        (item) =>
          item.providerType !== 'local' && this.isPolicyConfigured(item),
      ) ??
      null
    );
  }

  resolveLocalPolicyRoot(localSubpath = '') {
    const baseRoot = resolve(this.settingsUsage.getLocalRoot());
    const normalizedSubpath = normalizeLocalPolicySubpath(localSubpath);
    if (!normalizedSubpath) return baseRoot;
    const target = resolve(baseRoot, normalizedSubpath);
    if (target !== baseRoot && !target.startsWith(`${baseRoot}${sep}`)) {
      throw new BadRequestException(
        'Local policy subpath is outside storage root',
      );
    }
    return target;
  }

  isPolicyConfigured(
    policy: Pick<
      StoragePolicyRecord,
      | 'providerType'
      | 'endpoint'
      | 'region'
      | 'bucket'
      | 'accessKeyId'
      | 'secretAccessKey'
    >,
  ) {
    if (policy.providerType === 'local') {
      return Boolean(this.settingsUsage.getLocalRoot().trim());
    }
    return Boolean(
      policy.endpoint.trim() &&
      policy.region.trim() &&
      policy.bucket.trim() &&
      policy.accessKeyId.trim() &&
      policy.secretAccessKey.trim(),
    );
  }

  private async requireMountablePolicy(policyId: string) {
    const policy = await this.repository.findById(policyId);
    if (!policy) throw new NotFoundException('Storage policy not found');
    if (!policy.enabled || !this.isPolicyConfigured(policy)) {
      throw new BadRequestException(
        'Only enabled and configured storage policies can be mounted',
      );
    }
    return policy;
  }

  private validatePolicyRecord(
    policy: Omit<StoragePolicyRecord, 'id' | 'createdAt' | 'updatedAt'>,
    options: { requireComplete: boolean },
  ) {
    if (policy.providerType === 'local') {
      this.resolveLocalPolicyRoot(policy.localSubpath);
      return;
    }

    const configured = this.isPolicyConfigured(policy);
    if (options.requireComplete && !configured) {
      throw new BadRequestException(
        'Object storage endpoint, region, bucket, accessKeyId, and secretAccessKey are required before enabling this policy',
      );
    }

    if (policy.endpoint) {
      this.settingsUsage.createClient({
        endpoint: policy.endpoint,
        region: policy.region || 'us-east-1',
        bucket: policy.bucket || 'placeholder-bucket',
        accessKeyId: policy.accessKeyId || 'placeholder',
        secretAccessKey: policy.secretAccessKey || 'placeholder',
        forcePathStyle: policy.forcePathStyle,
      });
    }

    if (configured || (policy.bucket && policy.endpoint)) {
      assertObjectPolicyRfcCompliant(policy);
    }
  }

  private async assertLocalSubpathUnique(
    localSubpath: string,
    excludeId?: string,
  ) {
    const all = await this.repository.listAll();
    const duplicate = all.find(
      (item) =>
        item.providerType === 'local' &&
        item.localSubpath === localSubpath &&
        item.id !== excludeId,
    );
    if (duplicate) {
      throw new ConflictException({
        code: 'STORAGE_LOCAL_SUBPATH_CONFLICT',
        message: `Local storage subdirectory "${localSubpath}" is already used by policy "${duplicate.name}"`,
      });
    }
  }

  private async syncLegacyMirrorIfDefault(policy: StoragePolicyRecord) {
    if (!policy.isDefault) return;
    const encryptedSecret =
      typeof this.repository.encryptSecret === 'function'
        ? this.repository.encryptSecret(policy.secretAccessKey)
        : policy.secretAccessKey;
    await this.prisma.storageSetting
      .upsert({
        where: { settingKey: 'global' },
        create: {
          settingKey: 'global',
          distributedStorageEnabled: policy.providerType !== 'local',
          storageMode: policy.providerType === 'local' ? 'local' : 'object',
          storagePreset:
            policy.providerType === 'local' ? 'custom' : policy.providerType,
          storageProfileExplicit: true,
          quotaBytes:
            policy.quotaBytes === null ? null : BigInt(policy.quotaBytes),
          endpoint: policy.endpoint,
          region: policy.region,
          bucket: policy.bucket,
          accessKeyId: policy.accessKeyId,
          secretAccessKey: encryptedSecret,
          forcePathStyle: policy.forcePathStyle,
        },
        update: {
          distributedStorageEnabled: policy.providerType !== 'local',
          storageMode: policy.providerType === 'local' ? 'local' : 'object',
          storagePreset:
            policy.providerType === 'local' ? 'custom' : policy.providerType,
          storageProfileExplicit: true,
          quotaBytes:
            policy.quotaBytes === null ? null : BigInt(policy.quotaBytes),
          endpoint: policy.endpoint,
          region: policy.region,
          bucket: policy.bucket,
          accessKeyId: policy.accessKeyId,
          secretAccessKey: encryptedSecret,
          forcePathStyle: policy.forcePathStyle,
          updatedAt: new Date(),
        },
      })
      .catch(() => undefined);
  }

  private async toResponse(
    policy: StoragePolicyRecord,
    usage: { bytes: number; files: number },
    mountCount: number,
  ): Promise<StoragePolicyResponse> {
    const configured = this.isPolicyConfigured(policy);
    const status: StoragePolicyStatus = !configured
      ? 'draft'
      : policy.isDefault && policy.enabled
        ? 'default'
        : policy.enabled
          ? 'active'
          : 'disabled';

    let physicalAvailableBytes: number | null = null;
    let physicalCapacityBytes: number | null = null;
    let localResolvedPath: string | null = null;

    if (policy.providerType === 'local') {
      const root = this.settingsUsage.getLocalRoot();
      localResolvedPath = policy.localSubpath
        ? `${root.replace(/\/+$/, '')}/${policy.localSubpath}`
        : root;
      const cap = await probeLocalDirectoryCapacity(
        this.resolveLocalPolicyRoot(policy.localSubpath),
      );
      physicalAvailableBytes = cap.availableBytes;
      physicalCapacityBytes = cap.capacityBytes;
    }

    const { secretAccessKey, ...publicFields } = policy;
    return {
      ...publicFields,
      configured,
      secretAccessKeyConfigured: Boolean(secretAccessKey.trim()),
      status,
      fileCount: usage.files,
      usedBytes: usage.bytes,
      mountCount,
      localResolvedPath,
      physicalAvailableBytes,
      physicalCapacityBytes,
    };
  }

  private async buildFolderPaths(workspaceId: string, folderIds: string[]) {
    const result = new Map<string, string>();
    if (folderIds.length === 0) return result;
    const allFolders = await this.prisma.fileNode.findMany({
      where: { workspaceId, kind: 'folder', archivedAt: null },
      select: { id: true, name: true, parentNodeId: true },
    });
    const byId = new Map(allFolders.map((item) => [item.id, item]));
    for (const id of folderIds) {
      const segments: string[] = [];
      let cur = byId.get(id);
      let guard = 0;
      while (cur && guard < 64) {
        segments.unshift(cur.name);
        cur = cur.parentNodeId ? byId.get(cur.parentNodeId) : undefined;
        guard += 1;
      }
      result.set(id, `/${segments.join('/')}`);
    }
    return result;
  }

  private async recordAudit(
    action: string,
    target: string,
    metadata: Record<string, unknown>,
    workspaceId: string | null = null,
    nodeId: string | null = null,
  ) {
    const actor =
      typeof metadata.actorUserId === 'string' && metadata.actorUserId.trim()
        ? metadata.actorUserId.trim()
        : 'admin';
    const event = createAuditEvent({
      action,
      actor: actor === 'admin' ? 'system' : 'account',
      target,
      workspaceId,
      nodeId,
      metadata,
    });
    await this.prisma.auditEvent
      .create({
        data: {
          id: event.id,
          action: event.action,
          actor: event.actor,
          target: event.target,
          workspaceId: event.workspaceId,
          shareToken: event.shareToken,
          nodeId: event.nodeId,
          metadata: event.metadata as Prisma.InputJsonValue,
          createdAt: new Date(event.createdAt),
        },
      })
      .catch(() => undefined);
  }

  isSubpathInside(basePath: string, candidate: string) {
    const rel = relative(basePath, candidate);
    return rel === '' || (!rel.startsWith('..') && !rel.includes(`..${sep}`));
  }
}
