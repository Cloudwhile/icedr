import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  createSuffixedFileName,
  getFileNameConflictKey,
  normalizeFileName,
} from '../../common/security/file-name-policy';
import { StorageService } from '../storage/storage.service';
import {
  createFileObjectKey,
  isUploadObjectKeyForPayload,
} from '../storage/storage-object-keys';
import type {
  CompleteUploadDto,
  CreateUploadIntentDto,
  FileNodeResponse,
  FileNodeSpaceScope,
  UploadConflictStrategy,
} from './file-nodes.dto';
import { FileNodesRepository } from './file-nodes.repository';

type AuditMetadata = Record<string, unknown>;

export type ResolvedUploadConflict = {
  fileName: string;
  strategy: UploadConflictStrategy;
  target: FileNodeResponse | null;
};

@Injectable()
export class FileUploadPolicyService {
  constructor(
    private readonly fileNodesRepository: FileNodesRepository,
    private readonly storageService: StorageService,
  ) {}

  normalizeNodeName(value: string) {
    return normalizeFileName(value);
  }

  normalizeSpaceScope(value?: string): FileNodeSpaceScope {
    return value === 'personal' ? 'personal' : 'workspace';
  }

  normalizeUploadConflictStrategy(
    value?: UploadConflictStrategy,
  ): UploadConflictStrategy {
    if (
      value === 'overwrite' ||
      value === 'rename' ||
      value === 'skip' ||
      value === 'version'
    ) {
      return value;
    }
    return 'version';
  }

  normalizeChunkSize(
    value: number | undefined,
    options: { distributedStorage: boolean; fileSizeBytes?: number },
  ) {
    const minimum = options.distributedStorage ? 5 * 1024 * 1024 : 64 * 1024;
    const fallback = options.distributedStorage
      ? 8 * 1024 * 1024
      : 4 * 1024 * 1024;
    const raw = Math.trunc(value ?? fallback);
    let chunkSize = Math.min(Math.max(raw, minimum), 32 * 1024 * 1024);
    if (
      options.distributedStorage &&
      options.fileSizeBytes &&
      options.fileSizeBytes > 0
    ) {
      const maxS3Parts = 10_000;
      const maxS3PartBytes = 5 * 1024 * 1024 * 1024;
      const maxS3ObjectBytes = 5 * 1024 * 1024 * 1024 * 1024;
      if (options.fileSizeBytes > maxS3ObjectBytes) {
        throw new BadRequestException(
          'Upload file exceeds maximum S3 single object size (5 TiB)',
        );
      }
      const requiredMinimum = Math.ceil(options.fileSizeBytes / maxS3Parts);
      if (requiredMinimum > maxS3PartBytes) {
        throw new BadRequestException(
          'Upload file exceeds maximum multipart object size',
        );
      }
      if (requiredMinimum > chunkSize) {
        chunkSize = requiredMinimum;
      }
    }
    return chunkSize;
  }

  createUploadObjectKey(
    dto: CreateUploadIntentDto & { spaceScope: FileNodeSpaceScope },
    distributedStorage: boolean,
  ) {
    return createFileObjectKey({
      distributedStorage,
      fileName: dto.fileName,
      spaceScope: dto.spaceScope,
      workspaceId: dto.workspaceId,
    });
  }

  assertUploadObjectKey(dto: CompleteUploadDto) {
    if (!isUploadObjectKeyForPayload(dto)) {
      throw new BadRequestException(
        'Upload object key does not match a valid upload intent',
      );
    }
  }

  async assertValidParent(
    workspaceId: string,
    parentNodeId: string | null,
    spaceScope: FileNodeSpaceScope,
    access: { actorRole?: string; actorUserId?: string } = {},
  ) {
    if (!parentNodeId) return;
    const parent = await this.requireActiveNode(parentNodeId, access);
    if (parent.workspaceId !== workspaceId) {
      throw new BadRequestException(
        'Parent folder belongs to another workspace',
      );
    }
    if (parent.spaceScope !== spaceScope) {
      throw new BadRequestException('Parent folder belongs to another space');
    }
    if (
      spaceScope === 'personal' &&
      access.actorUserId &&
      parent.ownerUserId !== access.actorUserId
    ) {
      throw new BadRequestException('Parent folder belongs to another user');
    }
    if (parent.kind !== 'folder') {
      throw new BadRequestException('Parent node must be a folder');
    }
  }

  async resolveUploadConflict(input: {
    allowRename: boolean;
    conflictStrategy: UploadConflictStrategy;
    explicitConflictStrategy: boolean;
    fileName: string;
    ownerUserId?: string;
    parentNodeId: string | null;
    spaceScope: FileNodeSpaceScope;
    workspaceId: string;
  }): Promise<ResolvedUploadConflict> {
    const conflicts = await this.findSiblingNameConflicts({
      name: input.fileName,
      ownerUserId: input.ownerUserId,
      parentNodeId: input.parentNodeId,
      spaceScope: input.spaceScope,
      workspaceId: input.workspaceId,
    });
    if (conflicts.length === 0) {
      return {
        fileName: input.fileName,
        strategy: input.conflictStrategy,
        target: null,
      };
    }

    if (input.conflictStrategy === 'skip') {
      throw new ConflictException({
        code: 'UPLOAD_CONFLICT_SKIPPED',
        message: 'File upload skipped because a same-name item exists',
      });
    }

    if (input.conflictStrategy === 'rename' && input.allowRename) {
      const siblings = await this.listSiblingNodes(input);
      return {
        fileName: this.createAvailableSiblingFileName(input.fileName, siblings),
        strategy: input.conflictStrategy,
        target: null,
      };
    }

    const target = conflicts.length === 1 ? conflicts[0] : null;
    if (
      target?.objectKey &&
      (input.conflictStrategy === 'overwrite' ||
        input.conflictStrategy === 'version') &&
      (input.explicitConflictStrategy || target.name === input.fileName)
    ) {
      return {
        fileName: input.fileName,
        strategy: input.conflictStrategy,
        target,
      };
    }

    throw new ConflictException(
      'File node name conflicts with an existing item',
    );
  }

  async assertWithinWorkspaceQuota(
    workspaceId: string,
    incomingBytes: number,
    spaceScope: FileNodeSpaceScope,
    ownerUserId?: string,
    auditMetadata: AuditMetadata = {},
    options: {
      excludeUploadSessionId?: string;
      storagePolicyId?: string | null;
    } = {},
  ) {
    const storagePolicyQuotaBytes =
      await this.storageService.getConfiguredQuotaBytes();
    const getReservedBytes =
      typeof this.fileNodesRepository.getReservedUploadBytes === 'function'
        ? (filter: {
            excludeUploadSessionId?: string;
            ownerUserId?: string;
            spaceScope?: FileNodeSpaceScope;
            storagePolicyId?: string;
            workspaceId?: string;
          }) => this.fileNodesRepository.getReservedUploadBytes(filter)
        : null;
    const getGlobalUsage =
      typeof this.fileNodesRepository.getGlobalStorageUsage === 'function'
        ? (excludeUploadSessionId?: string) =>
            this.fileNodesRepository.getGlobalStorageUsage(
              excludeUploadSessionId,
            )
        : null;

    const rejectQuota = async (input: {
      quotaBytes: number;
      reservedBytes: number;
      scope: 'global' | 'policy' | 'user' | 'workspace';
      storagePolicyId?: string;
      usedBytes: number;
      userId?: string;
    }): Promise<never> => {
      await this.fileNodesRepository.recordAudit(
        'file.quota_upload_rejected',
        workspaceId,
        {
          metadata: {
            ...auditMetadata,
            incomingBytes,
            quotaBytes: input.quotaBytes,
            reservedBytes: input.reservedBytes,
            scope: input.scope,
            spaceScope,
            ...(input.storagePolicyId
              ? { storagePolicyId: input.storagePolicyId }
              : {}),
            usedBytes: input.usedBytes,
            ...(input.userId ? { userId: input.userId } : {}),
          },
          nodeId: null,
          workspaceId,
        },
      );
      throw new HttpException(
        {
          code: 'STORAGE_QUOTA_EXCEEDED',
          message: 'Storage space is insufficient',
          scope: input.scope,
        },
        HttpStatus.INSUFFICIENT_STORAGE,
      );
    };

    let personalScopeUsedBytes = 0;
    let personalReservedBytes = 0;
    if (spaceScope === 'personal') {
      if (!ownerUserId) {
        throw new BadRequestException('Personal space requires a user');
      }
      const [usage, reservedBytes] = await Promise.all([
        this.fileNodesRepository.getUserStorageUsage(workspaceId, ownerUserId),
        getReservedBytes
          ? getReservedBytes({
              excludeUploadSessionId: options.excludeUploadSessionId,
              ownerUserId,
              spaceScope: 'personal',
              workspaceId,
            })
          : Promise.resolve(0),
      ]);
      personalReservedBytes = reservedBytes;
      personalScopeUsedBytes = usage.usedBytes + reservedBytes;
      const userQuotaBytes = usage.quotaBytes;
      if (
        userQuotaBytes &&
        userQuotaBytes > 0 &&
        personalScopeUsedBytes + incomingBytes > userQuotaBytes
      ) {
        await rejectQuota({
          quotaBytes: userQuotaBytes,
          reservedBytes,
          scope: 'user',
          usedBytes: personalScopeUsedBytes,
          userId: ownerUserId,
        });
      }
    }

    // Tier 2: Pooled Workspace Quota (covers workspace shared + all personal spaces in workspace)
    let workspaceUsedBytes = personalScopeUsedBytes;
    let workspaceReservedBytes = personalReservedBytes;
    let workspaceQuotaBytes: number | null = null;
    if (
      typeof this.fileNodesRepository.getWorkspacePooledUsage === 'function'
    ) {
      const pooled = await this.fileNodesRepository.getWorkspacePooledUsage(
        workspaceId,
        options.excludeUploadSessionId,
      );
      workspaceUsedBytes = pooled.totalUsedBytes;
      workspaceReservedBytes = pooled.reservedBytes;
      workspaceQuotaBytes = pooled.quotaBytes;
    } else if (
      spaceScope === 'workspace' &&
      typeof this.fileNodesRepository.getStorageUsage === 'function'
    ) {
      const [usage, reservedBytes] = await Promise.all([
        this.fileNodesRepository.getStorageUsage(workspaceId, {
          spaceScope: 'workspace',
        }),
        getReservedBytes
          ? getReservedBytes({
              excludeUploadSessionId: options.excludeUploadSessionId,
              spaceScope: 'workspace',
              workspaceId,
            })
          : Promise.resolve(0),
      ]);
      workspaceUsedBytes = usage.usedBytes + reservedBytes;
      workspaceReservedBytes = reservedBytes;
      workspaceQuotaBytes = usage.quotaBytes;
    }
    if (
      workspaceQuotaBytes &&
      workspaceQuotaBytes > 0 &&
      workspaceUsedBytes + incomingBytes > workspaceQuotaBytes
    ) {
      await rejectQuota({
        quotaBytes: workspaceQuotaBytes,
        reservedBytes: workspaceReservedBytes,
        scope: 'workspace',
        usedBytes: workspaceUsedBytes,
        userId: spaceScope === 'personal' ? ownerUserId : undefined,
      });
    }

    // Tier 3: Target StoragePolicy Quota (for mounted or default storage policy)
    if (
      options.storagePolicyId &&
      typeof this.fileNodesRepository.getPolicyStorageUsage === 'function'
    ) {
      const policyUsage = await this.fileNodesRepository.getPolicyStorageUsage(
        options.storagePolicyId,
        options.excludeUploadSessionId,
      );
      if (
        policyUsage.quotaBytes &&
        policyUsage.quotaBytes > 0 &&
        policyUsage.totalUsedBytes + incomingBytes > policyUsage.quotaBytes
      ) {
        await rejectQuota({
          quotaBytes: policyUsage.quotaBytes,
          reservedBytes: policyUsage.reservedBytes,
          scope: 'policy',
          storagePolicyId: options.storagePolicyId,
          usedBytes: policyUsage.totalUsedBytes,
          userId: spaceScope === 'personal' ? ownerUserId : undefined,
        });
      }
    }

    // Tier 4: Global storage policy quota ceiling
    if (storagePolicyQuotaBytes && storagePolicyQuotaBytes > 0) {
      const globalUsedBytes = getGlobalUsage
        ? await getGlobalUsage(options.excludeUploadSessionId)
        : workspaceUsedBytes;
      if (globalUsedBytes + incomingBytes > storagePolicyQuotaBytes) {
        await rejectQuota({
          quotaBytes: storagePolicyQuotaBytes,
          reservedBytes: workspaceReservedBytes,
          scope: 'global',
          usedBytes: globalUsedBytes,
          userId: spaceScope === 'personal' ? ownerUserId : undefined,
        });
      }
    }
  }

  async getStorageUsage(workspaceId: string, quotaBytes: number | null) {
    const usage = await this.fileNodesRepository.getStorageUsage(workspaceId, {
      spaceScope: 'workspace',
    });
    const resolvedQuotaBytes = usage.quotaBytes ?? quotaBytes;
    const usagePercent =
      resolvedQuotaBytes && resolvedQuotaBytes > 0
        ? Math.min(
            100,
            Math.round((usage.usedBytes / resolvedQuotaBytes) * 1000) / 10,
          )
        : null;
    return {
      workspaceId,
      ...usage,
      quotaBytes: resolvedQuotaBytes,
      usagePercent,
      updatedAt: new Date().toISOString(),
    };
  }

  private async listSiblingNodes(input: {
    ownerUserId?: string;
    parentNodeId: string | null;
    spaceScope: FileNodeSpaceScope;
    workspaceId: string;
  }) {
    return this.fileNodesRepository.list(
      input.workspaceId,
      input.parentNodeId,
      'active',
      {
        ownerUserId:
          input.spaceScope === 'personal' ? input.ownerUserId : undefined,
        spaceScope: input.spaceScope,
      },
    );
  }

  private createAvailableSiblingFileName(
    fileName: string,
    siblings: FileNodeResponse[],
  ) {
    const siblingKeys = new Set(
      siblings.map((node) => getFileNameConflictKey(node.name)),
    );
    if (!siblingKeys.has(getFileNameConflictKey(fileName))) return fileName;

    for (let index = 2; index < 10000; index += 1) {
      const candidate = createSuffixedFileName(fileName, ` (${index})`);
      if (!siblingKeys.has(getFileNameConflictKey(candidate))) {
        return candidate;
      }
    }
    throw new BadRequestException('Unable to create a non-conflicting name');
  }

  private async findSiblingNameConflicts(input: {
    name: string;
    ownerUserId?: string;
    parentNodeId: string | null;
    spaceScope: FileNodeSpaceScope;
    workspaceId: string;
  }): Promise<FileNodeResponse[]> {
    const targetKey = getFileNameConflictKey(input.name);
    const siblings = await this.listSiblingNodes(input);
    return siblings.filter(
      (node) => getFileNameConflictKey(node.name) === targetKey,
    );
  }

  private async requireActiveNode(
    nodeId: string,
    access: {
      actorRole?: string;
      actorUserId?: string;
      internalSystemAccess?: boolean;
    },
  ) {
    const node = await this.fileNodesRepository.findById(nodeId);
    if (!node) throw new NotFoundException('File node not found');
    if (
      node.spaceScope === 'personal' &&
      !access.internalSystemAccess &&
      (access.actorUserId || access.actorRole) &&
      node.ownerUserId !== access.actorUserId
    ) {
      throw new NotFoundException('File node not found');
    }
    if (node.archivedAt) {
      throw new ForbiddenException('File node is archived');
    }
    return node;
  }
}
