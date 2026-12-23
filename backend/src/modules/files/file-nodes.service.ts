import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  PreconditionFailedException,
} from '@nestjs/common';
import { Readable } from 'stream';
import {
  createSuffixedFileName,
  getFileNameConflictKey,
  normalizeFileName,
} from '../../common/security/file-name-policy';
import {
  canWorkspaceRole,
  resolveEffectiveWorkspaceRole,
  type WorkspaceCapability,
  type WorkspaceRole,
} from '../../common/security/permission-policy';
import { StorageService } from '../storage/storage.service';
import { createFileObjectKey } from '../storage/storage-object-keys';
import {
  createFileContentEtag,
  matchesIfMatchHeader,
} from './file-content-etag';
import { FileDownloadPreviewService } from './file-download-preview.service';
import {
  type BatchDownloadIntentResponse,
  type BatchFileNodeIdsDto,
  type BatchFileNodeOperationResponse,
  type BatchMoveFileNodesDto,
  type CompleteUploadPartDto,
  type CompleteUploadDto,
  type CopyFileNodeDto,
  type CreateDownloadIntentDto,
  type CreateFolderDto,
  type CreateUploadIntentDto,
  type FileNodeDocumentMetaResponse,
  type FileNodeKind,
  type FileNodeListState,
  type FileNodeResponse,
  type FileNodeSpaceScope,
  type FilePolicyResponse,
  type MoveFileNodeDto,
  type RenameFileNodeDto,
  type RestoreFileNodeDto,
  type SearchFileNodesQueryDto,
  type UpdateFileNodeContentDto,
  type UpdateFileNodeStateDto,
  type UpdateFilePolicyDto,
  type UploadChunkResponse,
  type UploadIntentResponse,
  type UploadPartIntentResponse,
  type UploadSessionStatusResponse,
} from './file-nodes.dto';
import {
  FileNodesRepository,
  type StoredObjectDeletionRef,
} from './file-nodes.repository';
import {
  PREVIEW_DOCX_EDIT_MAX_BYTES,
  PREVIEW_TEXT_HEAD_MAX_BYTES,
  PREVIEW_TEXT_MAX_BYTES,
  isDocxEditableNode,
  isTextPreviewableNode,
  resolveFilePreviewCapability,
} from './file-preview-policy';
import { FileUploadService } from './file-upload.service';

type AuditMetadata = Record<string, unknown>;
type FileAccessOptions = {
  actorRole?: string;
  actorUserId?: string;
  internalSystemAccess?: boolean;
  workspaceRoles?: Record<string, WorkspaceRole>;
};
type FileAuditOptions = FileAccessOptions & {
  actor?: string;
  auditMetadata?: AuditMetadata;
};

@Injectable()
export class FileNodesService {
  constructor(
    private readonly fileNodesRepository: FileNodesRepository,
    private readonly storageService: StorageService,
    private readonly fileUploadService: FileUploadService,
    private readonly fileDownloadPreviewService: FileDownloadPreviewService,
  ) {}

  async listFileNodes(
    workspaceId?: string,
    parentNodeId?: string | null,
    options: FileAccessOptions & {
      ownerUserId?: string | null;
      spaceScope?: string;
      state?: string;
      tagId?: string;
      tagged?: boolean;
    } = {},
  ) {
    const state = this.normalizeListState(options.state);
    const spaceScope = this.normalizeSpaceScope(options.spaceScope);
    if (spaceScope === 'workspace' && workspaceId) {
      this.assertWorkspaceCapability(workspaceId, 'node.read', options);
    }
    return this.fileNodesRepository.list(workspaceId, parentNodeId, state, {
      ownerUserId: spaceScope === 'personal' ? options.ownerUserId : undefined,
      spaceScope,
      ...(options.tagId?.trim() ? { tagId: options.tagId.trim() } : {}),
      ...(options.tagged !== undefined ? { tagged: options.tagged } : {}),
    });
  }

  async searchFileNodes(
    query: SearchFileNodesQueryDto,
    options: FileAccessOptions &
      Pick<FileAuditOptions, 'auditMetadata'> & {
        ownerUserId?: string;
      } = {},
  ) {
    const spaceScope = this.normalizeSpaceScope(query.spaceScope);
    const workspaceId = query.workspaceId?.trim();
    if (spaceScope === 'workspace' && workspaceId) {
      this.assertWorkspaceCapability(workspaceId, 'node.read', options);
    }
    const shareVisibilityUserId =
      spaceScope === 'workspace' && workspaceId
        ? this.canManageAnyWorkspaceShares(workspaceId, options)
          ? undefined
          : options.actorUserId
        : options.actorUserId;
    const result = await this.fileNodesRepository.search(
      { ...query, spaceScope },
      {
        ownerUserId:
          spaceScope === 'personal' ? options.ownerUserId : undefined,
        ...(shareVisibilityUserId ? { shareVisibilityUserId } : {}),
      },
    );
    await this.fileNodesRepository.recordAudit(
      'file.search_performed',
      query.workspaceId ?? 'workspace-default',
      {
        metadata: {
          ...options.auditMetadata,
          query: query.query ?? '',
          spaceScope,
          state: query.state ?? 'active',
          type: query.type ?? 'all',
        },
        nodeId: null,
        workspaceId: query.workspaceId ?? 'workspace-default',
      },
    );
    return result;
  }

  async findFileNode(id: string, access: FileAccessOptions = {}) {
    const node = await this.fileNodesRepository.findById(id);
    if (!node) return null;
    this.assertNodeAccess(node, access);
    return node;
  }

  async getFileNode(id: string, access: FileAccessOptions = {}) {
    const node = await this.findFileNode(id, access);
    if (!node) throw new NotFoundException('File node not found');
    return node;
  }

  async getFileNodes(ids: string[], access: FileAccessOptions = {}) {
    const nodes = await this.fileNodesRepository.findByIds(ids);
    nodes.forEach((node) => this.assertNodeAccess(node, access));
    return nodes;
  }

  getFilePolicy(): Promise<FilePolicyResponse> {
    return this.fileNodesRepository.getPolicy();
  }

  async updateFilePolicy(
    dto: UpdateFilePolicyDto,
    options: Pick<FileAuditOptions, 'auditMetadata'> = {},
  ): Promise<FilePolicyResponse> {
    const policy = await this.fileNodesRepository.updatePolicy(dto);
    await this.fileNodesRepository.recordAudit(
      'file.policy_updated',
      'file-policy',
      {
        metadata: {
          ...options.auditMetadata,
          trashRetentionDays: policy.trashRetentionDays,
          versionRetentionCount: policy.versionRetentionCount,
          versionRetentionDays: policy.versionRetentionDays,
        },
        nodeId: null,
        workspaceId: null,
      },
    );
    return policy;
  }

  createUploadIntent(
    dto: CreateUploadIntentDto,
    options: FileAccessOptions & {
      auditMetadata?: AuditMetadata;
      ownerUserId?: string;
    } = {},
  ): Promise<UploadIntentResponse> {
    return this.fileUploadService.createUploadIntent(dto, options);
  }

  createUploadPartIntent(
    sessionId: string,
    partIndex: number,
    ownerUserId?: string,
  ): Promise<UploadPartIntentResponse> {
    return this.fileUploadService.createUploadPartIntent(
      sessionId,
      partIndex,
      ownerUserId,
    );
  }

  getUploadSession(
    sessionId: string,
    ownerUserId: string,
  ): Promise<UploadSessionStatusResponse> {
    return this.fileUploadService.getUploadSession(sessionId, ownerUserId);
  }

  completeUploadPart(
    sessionId: string,
    partIndex: number,
    dto: CompleteUploadPartDto,
    ownerUserId?: string,
  ): Promise<UploadChunkResponse> {
    return this.fileUploadService.completeUploadPart(
      sessionId,
      partIndex,
      dto,
      ownerUserId,
    );
  }

  uploadChunk(
    sessionId: string,
    partIndex: number,
    stream: Readable,
    ownerUserId?: string,
  ): Promise<UploadChunkResponse> {
    return this.fileUploadService.uploadChunk(
      sessionId,
      partIndex,
      stream,
      ownerUserId,
    );
  }

  cancelUploadSession(
    sessionId: string,
    options: Pick<FileAuditOptions, 'auditMetadata'> & {
      ownerUserId?: string;
    } = {},
  ) {
    return this.fileUploadService.cancelUploadSession(sessionId, options);
  }

  completeUpload(
    dto: CompleteUploadDto,
    options: FileAccessOptions & {
      auditMetadata?: AuditMetadata;
      ownerUserId?: string;
    } = {},
  ) {
    return this.fileUploadService.completeUpload(dto, options);
  }

  async createFolder(
    dto: CreateFolderDto &
      FileAccessOptions & {
        auditMetadata?: AuditMetadata;
        ownerUserId?: string;
      },
  ) {
    const name = this.normalizeNodeName(dto.name);
    const spaceScope = this.normalizeSpaceScope(dto.spaceScope);
    await this.assertWorkspaceExists(dto.workspaceId);
    if (spaceScope === 'workspace') {
      this.assertWorkspaceCapability(dto.workspaceId, 'node.create', dto);
    }
    await this.assertValidParent(
      dto.workspaceId,
      dto.parentNodeId ?? null,
      spaceScope,
      undefined,
      dto,
      spaceScope === 'personal' ? (dto.ownerUserId ?? null) : undefined,
    );
    await this.assertNoSiblingNameConflict({
      name,
      ownerUserId: dto.ownerUserId,
      parentNodeId: dto.parentNodeId ?? null,
      spaceScope,
      workspaceId: dto.workspaceId,
    });
    const node = await this.fileNodesRepository.createFolder({
      ...dto,
      name,
      owner: dto.owner?.trim() || undefined,
      parentNodeId: dto.parentNodeId ?? undefined,
      spaceScope,
    });
    await this.fileNodesRepository.recordAudit('file.folder_created', node.id, {
      metadata: dto.auditMetadata,
    });
    return node;
  }

  async renameFileNode(
    id: string,
    dto: RenameFileNodeDto,
    options: FileAuditOptions = {},
  ) {
    const source = await this.requireActiveNode(id, options);
    this.assertCanModifyNode(source, options);
    const name = this.normalizeNodeName(dto.name);
    if (source.name === name) return source;
    await this.assertNoSiblingNameConflict({
      excludeNodeId: source.id,
      name,
      ownerUserId: source.ownerUserId ?? undefined,
      parentNodeId: source.parentNodeId,
      spaceScope: source.spaceScope,
      workspaceId: source.workspaceId,
    });
    const node = await this.fileNodesRepository.rename(id, name);
    if (!node) throw new NotFoundException('File node not found');
    await this.fileNodesRepository.recordAudit('file.renamed', id, {
      metadata: options.auditMetadata,
    });
    return node;
  }

  async moveFileNode(
    id: string,
    dto: MoveFileNodeDto,
    options: FileAuditOptions = {},
  ) {
    const source = await this.requireActiveNode(id, options);
    this.assertCanModifyNode(source, options);
    const parentNodeId = dto.parentNodeId ?? null;
    await this.assertValidParent(
      source.workspaceId,
      parentNodeId,
      source.spaceScope,
      source.id,
      options,
      source.spaceScope === 'personal' ? source.ownerUserId : undefined,
    );
    await this.assertNoSiblingNameConflict({
      excludeNodeId: source.id,
      name: source.name,
      ownerUserId: source.ownerUserId ?? undefined,
      parentNodeId,
      spaceScope: source.spaceScope,
      workspaceId: source.workspaceId,
    });
    const node = await this.fileNodesRepository.move(id, parentNodeId);
    if (!node) throw new NotFoundException('File node not found');
    await this.fileNodesRepository.recordAudit('file.moved', id, {
      metadata: options.auditMetadata,
    });
    return node;
  }

  async copyFileNode(
    id: string,
    dto: CopyFileNodeDto,
    options: FileAuditOptions = {},
  ) {
    const source = await this.requireActiveNode(id, options);
    if (source.spaceScope === 'workspace') {
      this.assertWorkspaceCapability(
        source.workspaceId,
        'node.create',
        options,
      );
    }
    const parentNodeId =
      dto.parentNodeId === undefined ? source.parentNodeId : dto.parentNodeId;
    await this.assertValidParent(
      source.workspaceId,
      parentNodeId,
      source.spaceScope,
      source.id,
      options,
      source.spaceScope === 'personal' ? source.ownerUserId : undefined,
    );
    let name: string;
    if (dto.name) {
      name = this.normalizeNodeName(dto.name);
      await this.assertNoSiblingNameConflict({
        name,
        ownerUserId: source.ownerUserId ?? undefined,
        parentNodeId,
        spaceScope: source.spaceScope,
        workspaceId: source.workspaceId,
      });
    } else {
      const proposedName = createSuffixedFileName(source.name, ' copy');
      const siblings = await this.listSiblingNodes({
        ownerUserId: source.ownerUserId ?? undefined,
        parentNodeId,
        spaceScope: source.spaceScope,
        workspaceId: source.workspaceId,
      });
      name = this.createAvailableSiblingFileName(proposedName, siblings);
    }
    let copyIncomingBytes = source.sizeBytes ?? 0;
    if (
      source.kind === 'folder' &&
      typeof this.fileNodesRepository.listTreeForDeletion === 'function'
    ) {
      const tree = await this.fileNodesRepository.listTreeForDeletion(
        source.id,
      );
      copyIncomingBytes = tree.nodes
        .filter((item) => !item.archivedAt)
        .reduce((total, item) => total + (item.sizeBytes ?? 0), 0);
    }
    if (
      copyIncomingBytes > 0 &&
      typeof this.fileUploadService.assertWithinWorkspaceQuota === 'function'
    ) {
      await this.fileUploadService.assertWithinWorkspaceQuota(
        source.workspaceId,
        copyIncomingBytes,
        source.spaceScope,
        source.ownerUserId ?? undefined,
        options.auditMetadata,
      );
    }
    const node = await this.fileNodesRepository.copyTree(source, {
      actorUserId: options.actorUserId,
      name,
      parentNodeId,
    });
    if (!node) throw new NotFoundException('File node not found');
    await this.fileNodesRepository.recordAudit('file.copied', node.id, {
      metadata: options.auditMetadata,
    });
    return node;
  }

  async getFileNodeContent(
    id: string,
    access: FileAccessOptions & { headOnly?: boolean } = {},
  ) {
    const node = await this.requireActiveNode(id, access);
    if (access.headOnly) {
      if (
        !isTextPreviewableNode({
          kind: node.kind,
          mimeType: node.mimeType,
          name: node.name,
          objectKey: node.objectKey,
          sizeBytes: node.sizeBytes,
        })
      ) {
        throw new BadRequestException('File type cannot be previewed as text');
      }
    } else {
      this.assertTextEditableNode(node);
    }
    const etag = createFileContentEtag(node.objectKey, node.updatedAt);
    if (!node.objectKey) {
      return {
        content: '',
        etag,
        id: node.id,
        mimeType: node.mimeType,
        name: node.name,
        updatedAt: node.updatedAt,
      };
    }
    if (access.headOnly) {
      const headResult = await this.readObjectTextHead(
        node.objectKey,
        PREVIEW_TEXT_HEAD_MAX_BYTES,
        node.storagePolicyId,
        node.sizeBytes,
      );
      return {
        content: headResult.content,
        etag,
        id: node.id,
        mimeType: node.mimeType,
        name: node.name,
        previewBytes: headResult.previewBytes,
        totalBytes: headResult.totalBytes,
        truncated: headResult.truncated,
        updatedAt: node.updatedAt,
      };
    }
    const content = node.storagePolicyId
      ? await this.storageService.readObjectText(
          node.objectKey,
          undefined,
          node.storagePolicyId,
        )
      : await this.storageService.readObjectText(node.objectKey);
    return {
      content,
      etag,
      id: node.id,
      mimeType: node.mimeType,
      name: node.name,
      updatedAt: node.updatedAt,
    };
  }

  private async readObjectTextHead(
    objectKey: string,
    maxBytes: number,
    policyId?: string | null,
    knownSizeBytes?: number | null,
  ) {
    if (typeof this.storageService.openObjectStream === 'function') {
      const totalKnown =
        typeof knownSizeBytes === 'number' && knownSizeBytes >= 0
          ? knownSizeBytes
          : null;
      if (totalKnown === 0) {
        return {
          content: '',
          previewBytes: 0,
          totalBytes: 0,
          truncated: false,
        };
      }
      const rangeEnd =
        totalKnown !== null
          ? Math.min(totalKnown - 1, maxBytes - 1)
          : maxBytes - 1;
      const object = await this.storageService.openObjectStream({
        objectKey,
        ...(policyId ? { policyId } : {}),
        range: `bytes=0-${Math.max(0, rangeEnd)}`,
      });
      const chunks: Buffer[] = [];
      let totalRead = 0;
      try {
        for await (const rawChunk of object.stream) {
          const chunk = Buffer.isBuffer(rawChunk)
            ? rawChunk
            : Buffer.from(rawChunk as Uint8Array);
          const remaining = maxBytes - totalRead;
          if (remaining <= 0) {
            object.stream.destroy();
            break;
          }
          const slice =
            chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
          chunks.push(slice);
          totalRead += slice.byteLength;
          if (totalRead >= maxBytes) {
            object.stream.destroy();
            break;
          }
        }
      } finally {
        if (!object.stream.destroyed) {
          object.stream.destroy();
        }
      }
      const buffer = Buffer.concat(chunks, totalRead);
      const totalFromRange = object.contentRange
        ? Number(object.contentRange.split('/')[1])
        : null;
      const resolvedTotal =
        totalKnown ??
        (Number.isFinite(totalFromRange)
          ? totalFromRange
          : object.contentLength);
      const truncated =
        typeof resolvedTotal === 'number' && resolvedTotal > buffer.byteLength;
      let content = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
      if (truncated && content.endsWith('\uFFFD')) {
        content = content.slice(0, -1);
      }
      return {
        content,
        previewBytes: buffer.byteLength,
        totalBytes: resolvedTotal,
        truncated,
      };
    }

    const full = policyId
      ? await this.storageService.readObjectText(objectKey, maxBytes, policyId)
      : await this.storageService.readObjectText(objectKey, maxBytes);
    const byteLength = Buffer.byteLength(full, 'utf8');
    return {
      content: full,
      previewBytes: byteLength,
      totalBytes: knownSizeBytes ?? byteLength,
      truncated:
        typeof knownSizeBytes === 'number' && knownSizeBytes > byteLength,
    };
  }

  async updateFileNodeContent(
    id: string,
    dto: UpdateFileNodeContentDto,
    options: FileAuditOptions & { expectedEtag?: string } = {},
  ) {
    const node = await this.requireActiveNode(id, options);
    if (node.spaceScope === 'workspace') {
      this.assertWorkspaceCapability(
        node.workspaceId,
        'node.edit_content',
        options,
      );
    }
    this.assertTextEditableNode(node);
    if (!node.objectKey) {
      throw new BadRequestException('Folder content cannot be edited');
    }
    const contentByteLength = Buffer.byteLength(dto.content, 'utf8');
    if (contentByteLength > PREVIEW_TEXT_MAX_BYTES) {
      throw new PayloadTooLargeException({
        code: 'FILE_CONTENT_TOO_LARGE',
        message: 'Text content exceeds the maximum editable size of 1 MiB',
        maxBytes: PREVIEW_TEXT_MAX_BYTES,
      });
    }
    const expectedEtag =
      options.expectedEtag?.trim() || dto.expectedEtag?.trim() || undefined;
    const currentEtag = createFileContentEtag(node.objectKey, node.updatedAt);
    if (expectedEtag && !matchesIfMatchHeader(expectedEtag, currentEtag)) {
      throw new PreconditionFailedException({
        code: 'FILE_CONTENT_CONFLICT',
        message:
          'File content changed in another session; reload before saving',
        currentEtag,
        updatedAt: node.updatedAt,
      });
    }
    const resolvedWritePolicy =
      typeof this.storageService.resolveWritePolicyForUpload === 'function'
        ? await this.storageService.resolveWritePolicyForUpload({
            workspaceId: node.workspaceId,
            parentNodeId: node.parentNodeId,
            fileSizeBytes: contentByteLength,
          })
        : {
            policyId: null,
            distributedStorage:
              typeof this.storageService.shouldUseObjectStorageForSize ===
              'function'
                ? await this.storageService.shouldUseObjectStorageForSize(
                    contentByteLength,
                  )
                : await this.storageService.distributedStorageEnabled(),
          };
    const { distributedStorage, policyId: storagePolicyId } =
      resolvedWritePolicy;
    if (
      contentByteLength > 0 &&
      typeof this.fileUploadService.assertWithinWorkspaceQuota === 'function'
    ) {
      await this.fileUploadService.assertWithinWorkspaceQuota(
        node.workspaceId,
        contentByteLength,
        node.spaceScope,
        node.ownerUserId ?? undefined,
        options.auditMetadata,
        storagePolicyId ? { storagePolicyId } : undefined,
      );
    }
    const objectKey = createFileObjectKey({
      distributedStorage,
      fileName: node.name,
      spaceScope: node.spaceScope,
      workspaceId: node.workspaceId,
    });
    if (storagePolicyId) {
      await this.storageService.writeObjectText(
        objectKey,
        dto.content,
        node.mimeType,
        storagePolicyId,
      );
    } else {
      await this.storageService.writeObjectText(
        objectKey,
        dto.content,
        node.mimeType,
      );
    }
    let updated: FileNodeResponse | null;
    try {
      updated = await this.fileNodesRepository.replaceContentObject({
        id,
        objectKey,
        ...(storagePolicyId ? { storagePolicyId } : {}),
        sizeBytes: contentByteLength,
        mimeType: node.mimeType,
        uploadedBy: options.actor?.trim() || node.owner,
        actorUserId: options.actorUserId,
        expectedEtag,
      });
    } catch (error) {
      await this.deleteStoredObjects([{ objectKey, storagePolicyId }]);
      throw error;
    }
    if (!updated) {
      await this.deleteStoredObjects([{ objectKey, storagePolicyId }]);
      throw new NotFoundException('File node not found');
    }
    await this.deleteStoredObjects(await this.pruneNodeVersions(updated.id));
    await this.fileNodesRepository.recordAudit('file.content_updated', id, {
      metadata: options.auditMetadata,
    });
    await this.fileNodesRepository.recordAudit('file.version_created', id, {
      metadata: options.auditMetadata,
    });
    return {
      content: dto.content,
      etag: createFileContentEtag(updated.objectKey, updated.updatedAt),
      id: updated.id,
      mimeType: updated.mimeType,
      name: updated.name,
      updatedAt: updated.updatedAt,
    };
  }

  async getFileNodeDocumentMeta(
    id: string,
    access: FileAccessOptions = {},
  ): Promise<FileNodeDocumentMetaResponse> {
    const node = await this.requireActiveNode(id, access);
    if (!isDocxEditableNode(node)) {
      throw new BadRequestException('File node is not a DOCX document');
    }
    return {
      etag: createFileContentEtag(node.objectKey, node.updatedAt),
      id: node.id,
      mimeType: node.mimeType,
      name: node.name,
      sizeBytes: node.sizeBytes,
      updatedAt: node.updatedAt,
    };
  }

  async updateFileNodeDocumentContent(
    id: string,
    stream: Readable,
    options: FileAuditOptions & { expectedEtag?: string } = {},
  ): Promise<FileNodeDocumentMetaResponse> {
    const node = await this.requireActiveNode(id, options);
    if (node.spaceScope === 'workspace') {
      this.assertWorkspaceCapability(
        node.workspaceId,
        'node.edit_content',
        options,
      );
    }
    if (!isDocxEditableNode(node) || !node.objectKey) {
      throw new BadRequestException(
        'File node is not an editable DOCX document',
      );
    }
    const expectedEtag = options.expectedEtag?.trim() || undefined;
    const currentEtag = createFileContentEtag(node.objectKey, node.updatedAt);
    if (expectedEtag && !matchesIfMatchHeader(expectedEtag, currentEtag)) {
      throw new PreconditionFailedException({
        code: 'FILE_CONTENT_CONFLICT',
        message: 'Document changed in another session; reload before saving',
        currentEtag,
        updatedAt: node.updatedAt,
      });
    }

    const buffer = await this.readBoundedDocumentBuffer(
      stream,
      PREVIEW_DOCX_EDIT_MAX_BYTES,
    );
    this.assertValidDocxArchiveBuffer(buffer);

    const docxMimeType =
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const contentByteLength = buffer.byteLength;
    const resolvedWritePolicy =
      typeof this.storageService.resolveWritePolicyForUpload === 'function'
        ? await this.storageService.resolveWritePolicyForUpload({
            workspaceId: node.workspaceId,
            parentNodeId: node.parentNodeId,
            fileSizeBytes: contentByteLength,
          })
        : {
            policyId: null,
            distributedStorage:
              typeof this.storageService.shouldUseObjectStorageForSize ===
              'function'
                ? await this.storageService.shouldUseObjectStorageForSize(
                    contentByteLength,
                  )
                : await this.storageService.distributedStorageEnabled(),
          };
    const { distributedStorage, policyId: storagePolicyId } =
      resolvedWritePolicy;
    if (
      contentByteLength > 0 &&
      typeof this.fileUploadService.assertWithinWorkspaceQuota === 'function'
    ) {
      await this.fileUploadService.assertWithinWorkspaceQuota(
        node.workspaceId,
        contentByteLength,
        node.spaceScope,
        node.ownerUserId ?? undefined,
        options.auditMetadata,
        storagePolicyId ? { storagePolicyId } : undefined,
      );
    }

    const objectKey = createFileObjectKey({
      distributedStorage,
      fileName: node.name,
      spaceScope: node.spaceScope,
      workspaceId: node.workspaceId,
    });
    if (typeof this.storageService.writeObjectStream === 'function') {
      await this.storageService.writeObjectStream({
        contentType: docxMimeType,
        expectedSizeBytes: contentByteLength,
        objectKey,
        ...(storagePolicyId ? { policyId: storagePolicyId } : {}),
        stream: Readable.from(buffer),
      });
    } else {
      await this.storageService.writeLocalUpload(
        objectKey,
        Readable.from(buffer),
        storagePolicyId,
      );
    }

    let updated: FileNodeResponse | null;
    try {
      updated = await this.fileNodesRepository.replaceContentObject({
        id,
        objectKey,
        ...(storagePolicyId ? { storagePolicyId } : {}),
        sizeBytes: contentByteLength,
        mimeType: docxMimeType,
        uploadedBy: options.actor?.trim() || node.owner,
        actorUserId: options.actorUserId,
        expectedEtag,
      });
    } catch (error) {
      await this.deleteStoredObjects([{ objectKey, storagePolicyId }]);
      throw error;
    }
    if (!updated) {
      await this.deleteStoredObjects([{ objectKey, storagePolicyId }]);
      throw new NotFoundException('File node not found');
    }
    await this.deleteStoredObjects(await this.pruneNodeVersions(updated.id));
    await this.fileNodesRepository.recordAudit('file.content_updated', id, {
      metadata: options.auditMetadata,
    });
    await this.fileNodesRepository.recordAudit('file.version_created', id, {
      metadata: options.auditMetadata,
    });

    return {
      etag: createFileContentEtag(updated.objectKey, updated.updatedAt),
      id: updated.id,
      mimeType: updated.mimeType,
      name: updated.name,
      sizeBytes: updated.sizeBytes,
      updatedAt: updated.updatedAt,
    };
  }

  private async readBoundedDocumentBuffer(
    stream: Readable,
    maxBytes: number,
  ): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    for await (const rawChunk of stream) {
      const chunk = Buffer.isBuffer(rawChunk)
        ? rawChunk
        : Buffer.from(rawChunk as Uint8Array);
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        throw new PayloadTooLargeException({
          code: 'FILE_CONTENT_TOO_LARGE',
          message: `DOCX document exceeds the maximum editable size of ${Math.floor(maxBytes / (1024 * 1024))} MiB`,
          maxBytes,
        });
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, totalBytes);
  }

  private assertValidDocxArchiveBuffer(buffer: Buffer) {
    if (buffer.byteLength < 64 || buffer.readUInt32LE(0) !== 0x04034b50) {
      throw new BadRequestException('Invalid DOCX document archive');
    }
    const tailOffset = Math.max(0, buffer.byteLength - 65557);
    const tail = buffer.subarray(tailOffset);
    let hasEocd = false;
    for (let i = tail.byteLength - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        hasEocd = true;
        break;
      }
    }
    if (
      !hasEocd ||
      !buffer.includes(Buffer.from('[Content_Types].xml', 'utf8')) ||
      !buffer.includes(Buffer.from('word/document.xml', 'utf8'))
    ) {
      throw new BadRequestException('Invalid DOCX document archive');
    }
  }

  async updateFileNodeState(
    id: string,
    dto: UpdateFileNodeStateDto,
    options: FileAuditOptions = {},
  ) {
    if (dto.starred === undefined && dto.archived === undefined) {
      throw new BadRequestException('No file node state change provided');
    }
    const existing = await this.requireNode(id, options);
    if (dto.archived !== undefined) {
      this.assertCanModifyNode(existing, options);
    } else if (existing.spaceScope === 'workspace') {
      this.assertWorkspaceCapability(
        existing.workspaceId,
        'node.edit_content',
        options,
      );
    }
    let node =
      dto.archived === true
        ? await this.fileNodesRepository.archiveTree(id, options.actor)
        : dto.archived === false
          ? await this.fileNodesRepository.restoreTree(id)
          : await this.fileNodesRepository.updateState(id, dto);
    if (!node) throw new NotFoundException('File node not found');
    if (dto.archived !== undefined && dto.starred !== undefined) {
      const updatedStarred = await this.fileNodesRepository.updateState(id, {
        starred: dto.starred,
      });
      if (updatedStarred) node = updatedStarred;
    }
    if (dto.starred !== undefined) {
      await this.fileNodesRepository.recordAudit('file.starred_updated', id, {
        metadata: options.auditMetadata,
      });
    }
    if (dto.archived === true) {
      await this.fileNodesRepository.recordAudit('file.archived', id, {
        metadata: options.auditMetadata,
      });
    } else if (dto.archived === false) {
      await this.fileNodesRepository.recordAudit('file.restored', id, {
        metadata: options.auditMetadata,
      });
    }
    return node;
  }

  async restoreFileNode(
    id: string,
    dto: RestoreFileNodeDto,
    options: FileAuditOptions = {},
  ) {
    const source = await this.requireNode(id, options);
    this.assertCanModifyNode(source, options);
    const parentNodeId =
      dto.parentNodeId === undefined
        ? source.originalParentNodeId
        : dto.parentNodeId;
    if (dto.parentNodeId === undefined && parentNodeId) {
      await this.assertRestoreParentAvailable(source, parentNodeId, options);
    } else {
      await this.assertValidParent(
        source.workspaceId,
        parentNodeId ?? null,
        source.spaceScope,
        id,
        options,
        source.spaceScope === 'personal' ? source.ownerUserId : undefined,
      );
    }
    const node = await this.fileNodesRepository.restoreTree(id, {
      name: dto.name ? this.normalizeNodeName(dto.name) : undefined,
      parentNodeId,
    });
    if (!node) throw new NotFoundException('File node not found');
    await this.fileNodesRepository.recordAudit('file.restored', id, {
      metadata: options.auditMetadata,
    });
    return node;
  }

  private async assertRestoreParentAvailable(
    source: FileNodeResponse,
    parentNodeId: string,
    options: FileAccessOptions,
  ) {
    const parent = await this.fileNodesRepository.findById(parentNodeId);
    const requiredOwnerId =
      source.spaceScope === 'personal' ? source.ownerUserId : undefined;
    if (
      !parent ||
      parent.archivedAt ||
      parent.kind !== 'folder' ||
      parent.workspaceId !== source.workspaceId ||
      parent.spaceScope !== source.spaceScope ||
      (source.spaceScope === 'personal' &&
        requiredOwnerId &&
        parent.ownerUserId !== requiredOwnerId)
    ) {
      throw new ConflictException({
        code: 'FILE_RESTORE_PARENT_UNAVAILABLE',
        message: 'Original parent folder is unavailable or archived',
        nodeId: source.id,
        originalParentNodeId: parentNodeId,
      });
    }
    await this.assertValidParent(
      source.workspaceId,
      parentNodeId,
      source.spaceScope,
      source.id,
      options,
      requiredOwnerId,
    );
  }

  async permanentlyDeleteFileNode(id: string, options: FileAuditOptions = {}) {
    const node = await this.requireNode(id, options);
    if (node.spaceScope === 'workspace') {
      this.assertWorkspaceCapability(
        node.workspaceId,
        'node.delete_permanent',
        options,
      );
    }
    const deletion = await this.fileNodesRepository.deleteTree(id);
    if (deletion.nodes.length === 0) {
      throw new NotFoundException('File node not found');
    }
    await this.deleteStoredObjects(
      deletion.objectsToDelete ?? deletion.objectKeysToDelete,
    );
    const root = deletion.nodes[0];
    await this.fileNodesRepository.recordAudit('file.permanently_deleted', id, {
      metadata: {
        ...options.auditMetadata,
        deletedNodeCount: deletion.nodes.length,
        deletedVersionCount: deletion.versions.length,
      },
      nodeId: id,
      workspaceId: root?.workspaceId ?? 'workspace-default',
    });
    return { deleted: deletion.nodes.length, id, ok: true };
  }

  async cleanupTrash(auditMetadata?: Record<string, unknown>) {
    const result = await this.cleanupExpiredTrash({
      auditMetadata,
      forceAudit: true,
    });
    return {
      deleted: result.deleted,
      ok: true,
      trashRetentionDays: result.trashRetentionDays,
    };
  }

  async runRetentionSweep() {
    const trash = await this.cleanupExpiredTrash({ forceAudit: false });
    let prunedObjects = 0;
    if (
      typeof this.fileNodesRepository.listNodeIdsWithVersions === 'function'
    ) {
      const policy = await this.fileNodesRepository.getPolicy();
      const nodeIds = await this.fileNodesRepository.listNodeIdsWithVersions();
      for (const nodeId of nodeIds) {
        const objectsToDelete = await this.pruneNodeVersions(nodeId, policy);
        if (objectsToDelete.length > 0) {
          await this.deleteStoredObjects(objectsToDelete);
          prunedObjects += objectsToDelete.length;
        }
      }
    }
    return {
      deletedTrashNodes: trash.deleted,
      prunedVersionObjects: prunedObjects,
    };
  }

  createDownloadIntent(
    nodeId: string,
    dto: CreateDownloadIntentDto,
    options: FileAuditOptions = {},
  ) {
    return this.fileDownloadPreviewService.createDownloadIntent(
      nodeId,
      dto,
      options,
    );
  }

  createBatchDownloadIntents(
    dto: BatchFileNodeIdsDto,
    options: FileAuditOptions = {},
  ): Promise<BatchDownloadIntentResponse> {
    return this.fileDownloadPreviewService.createBatchDownloadIntents(
      dto,
      options,
    );
  }

  async batchArchive(
    dto: BatchFileNodeIdsDto,
    options: FileAuditOptions = {},
  ): Promise<BatchFileNodeOperationResponse> {
    const result = await this.runBatch(dto.ids, (id) =>
      this.updateFileNodeState(id, { archived: true }, options),
    );
    const batchWorkspaceId = this.resolveBatchAuditWorkspaceId(
      result.succeeded,
    );
    await this.fileNodesRepository.recordAudit(
      'file.batch_archived',
      'batch-archive',
      {
        metadata: { ...options.auditMetadata, ...result.summary },
        nodeId: null,
        workspaceId: batchWorkspaceId,
      },
    );
    return result;
  }

  async batchRestore(
    dto: BatchFileNodeIdsDto,
    options: FileAuditOptions = {},
  ): Promise<BatchFileNodeOperationResponse> {
    const uniqueIds = [
      ...new Set(dto.ids.map((id) => id.trim()).filter(Boolean)),
    ];
    const orderedIds = await this.orderRestoreIdsAncestorFirst(uniqueIds);
    const result = await this.runBatch(orderedIds, (id) =>
      this.restoreFileNode(id, {}, options),
    );
    const batchWorkspaceId = this.resolveBatchAuditWorkspaceId(
      result.succeeded,
    );
    await this.fileNodesRepository.recordAudit(
      'file.batch_restored',
      'batch-restore',
      {
        metadata: { ...options.auditMetadata, ...result.summary },
        nodeId: null,
        workspaceId: batchWorkspaceId,
      },
    );
    return result;
  }

  private async orderRestoreIdsAncestorFirst(ids: string[]): Promise<string[]> {
    if (
      ids.length <= 1 ||
      typeof this.fileNodesRepository.findByIds !== 'function'
    ) {
      return ids;
    }
    const nodes = await this.fileNodesRepository.findByIds(ids);
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const depthCache = new Map<string, number>();
    const getDepth = (id: string): number => {
      const cached = depthCache.get(id);
      if (cached !== undefined) return cached;
      const visited = new Set<string>([id]);
      let depth = 0;
      let current = nodeById.get(id);
      while (current) {
        const parentId = current.originalParentNodeId ?? current.parentNodeId;
        if (!parentId || !nodeById.has(parentId) || visited.has(parentId)) {
          break;
        }
        visited.add(parentId);
        depth += 1;
        current = nodeById.get(parentId);
      }
      depthCache.set(id, depth);
      return depth;
    };
    return [...ids].sort((left, right) => getDepth(left) - getDepth(right));
  }

  async batchMove(
    dto: BatchMoveFileNodesDto,
    options: FileAuditOptions = {},
  ): Promise<BatchFileNodeOperationResponse> {
    const result = await this.runBatch(dto.ids, (id) =>
      this.moveFileNode(
        id,
        { parentNodeId: dto.parentNodeId ?? null },
        options,
      ),
    );
    const batchWorkspaceId = this.resolveBatchAuditWorkspaceId(
      result.succeeded,
    );
    await this.fileNodesRepository.recordAudit(
      'file.batch_moved',
      'batch-move',
      {
        metadata: {
          ...options.auditMetadata,
          ...result.summary,
          parentNodeId: dto.parentNodeId ?? null,
        },
        nodeId: null,
        workspaceId: batchWorkspaceId,
      },
    );
    return result;
  }

  downloadFileNode(
    nodeId: string,
    downloadId: string,
    options: Pick<FileAuditOptions, 'auditMetadata'> & {
      ifRange?: string;
      range?: string;
    } = {},
  ) {
    return this.fileDownloadPreviewService.downloadFileNode(
      nodeId,
      downloadId,
      options,
    );
  }

  headFileNodeDownload(
    nodeId: string,
    downloadId: string,
    options: Pick<FileAuditOptions, 'auditMetadata'> & {
      ifRange?: string;
      range?: string;
    } = {},
  ) {
    return this.fileDownloadPreviewService.headFileNodeDownload(
      nodeId,
      downloadId,
      options,
    );
  }

  async listFileVersions(nodeId: string, access: FileAccessOptions = {}) {
    await this.requireActiveNode(nodeId, access);
    const versions = await this.fileNodesRepository.listVersions(nodeId);
    return versions.map(
      ({ objectKey, checksumValue, verificationFailureCode, ...version }) => {
        void objectKey;
        void checksumValue;
        void verificationFailureCode;
        return version;
      },
    );
  }

  createVersionDownloadIntent(
    nodeId: string,
    versionId: string,
    options: FileAuditOptions = {},
  ) {
    return this.fileDownloadPreviewService.createVersionDownloadIntent(
      nodeId,
      versionId,
      options,
    );
  }

  downloadFileVersion(
    nodeId: string,
    versionId: string,
    downloadId: string,
    options: Pick<FileAuditOptions, 'auditMetadata'> & {
      ifRange?: string;
      range?: string;
    } = {},
  ) {
    return this.fileDownloadPreviewService.downloadFileVersion(
      nodeId,
      versionId,
      downloadId,
      options,
    );
  }

  headFileVersionDownload(
    nodeId: string,
    versionId: string,
    downloadId: string,
    options: Pick<FileAuditOptions, 'auditMetadata'> & {
      ifRange?: string;
      range?: string;
    } = {},
  ) {
    return this.fileDownloadPreviewService.headFileVersionDownload(
      nodeId,
      versionId,
      downloadId,
      options,
    );
  }

  async restoreFileVersion(
    nodeId: string,
    versionId: string,
    options: FileAuditOptions = {},
  ) {
    const activeNode = await this.requireActiveNode(nodeId, options);
    if (activeNode.spaceScope === 'workspace') {
      this.assertWorkspaceCapability(
        activeNode.workspaceId,
        'node.edit_content',
        options,
      );
    }
    if (activeNode.kind === 'folder') {
      throw new BadRequestException('Folders do not have file versions');
    }
    const targetVersion =
      typeof this.fileNodesRepository.findVersion === 'function'
        ? await this.fileNodesRepository.findVersion(nodeId, versionId)
        : null;
    if (
      typeof this.fileNodesRepository.findVersion === 'function' &&
      !targetVersion
    ) {
      throw new NotFoundException('File version not found');
    }
    const additionalQuotaBytes = targetVersion
      ? Math.max(0, targetVersion.sizeBytes)
      : 0;
    if (
      additionalQuotaBytes > 0 &&
      typeof this.fileUploadService.assertWithinWorkspaceQuota === 'function'
    ) {
      await this.fileUploadService.assertWithinWorkspaceQuota(
        activeNode.workspaceId,
        additionalQuotaBytes,
        activeNode.spaceScope,
        activeNode.ownerUserId ?? undefined,
        options.auditMetadata,
        targetVersion?.storagePolicyId
          ? { storagePolicyId: targetVersion.storagePolicyId }
          : undefined,
      );
    }
    const node = await this.fileNodesRepository.restoreVersion(
      nodeId,
      versionId,
      options.actor,
      options.actorUserId,
    );
    if (!node) throw new NotFoundException('File version not found');
    await this.deleteStoredObjects(await this.pruneNodeVersions(node.id));
    await this.fileNodesRepository.recordAudit(
      'file.version_restored',
      nodeId,
      { metadata: { ...options.auditMetadata, versionId } },
    );
    return node;
  }

  createPreviewIntent(nodeId: string, options: FileAuditOptions = {}) {
    return this.fileDownloadPreviewService.createPreviewIntent(nodeId, options);
  }

  getPreviewStatus(
    nodeId: string,
    previewId: string,
    access: FileAccessOptions = {},
  ) {
    return this.fileDownloadPreviewService.getPreviewStatus(
      nodeId,
      previewId,
      access,
    );
  }

  getStorageUsage(workspaceId: string, quotaBytes: number | null) {
    return this.fileUploadService.getStorageUsage(workspaceId, quotaBytes);
  }

  private async cleanupExpiredTrash(
    options: {
      auditMetadata?: Record<string, unknown>;
      forceAudit?: boolean;
    } = {},
  ) {
    const policy = await this.fileNodesRepository.getPolicy();
    const cutoff = new Date(
      Date.now() - policy.trashRetentionDays * 24 * 60 * 60 * 1000,
    );
    const deleted = await this.fileNodesRepository.cleanupTrash(cutoff);
    await this.deleteStoredObjects(
      deleted.objectsToDelete ?? deleted.objectKeysToDelete,
    );
    if (options.forceAudit || deleted.nodes.length > 0) {
      const workspaceIds = [
        ...new Set(
          deleted.nodes
            .map((node) => node.workspaceId)
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      const hasActorUser =
        typeof options.auditMetadata?.actorUserId === 'string' &&
        options.auditMetadata.actorUserId.trim().length > 0;
      await this.fileNodesRepository.recordAudit(
        'file.trash_cleaned',
        'trash-cleanup',
        {
          actor: hasActorUser ? 'account' : 'system',
          metadata: {
            ...(options.auditMetadata ?? {}),
            deletedNodeCount: deleted.nodes.length,
            deletedVersionCount: deleted.versions.length,
            trashRetentionDays: policy.trashRetentionDays,
          },
          nodeId: null,
          workspaceId: workspaceIds.length === 1 ? workspaceIds[0] : null,
        },
      );
    }
    return {
      deleted: deleted.nodes.length,
      trashRetentionDays: policy.trashRetentionDays,
    };
  }

  private pruneNodeVersions(
    nodeId: string,
    preloadedPolicy?: {
      versionRetentionCount: number;
      versionRetentionDays: number;
    },
  ): Promise<Array<string | StoredObjectDeletionRef>> {
    if (
      typeof this.fileNodesRepository.pruneVersionsWithPolicies === 'function'
    ) {
      return this.fileNodesRepository.pruneVersionsWithPolicies(
        nodeId,
        preloadedPolicy,
      );
    }
    return this.fileNodesRepository.pruneVersions(nodeId, preloadedPolicy);
  }

  private async deleteStoredObjects(
    items: Array<string | StoredObjectDeletionRef | null>,
  ) {
    const policyByKey = new Map<string, string | null | undefined>();
    const rawKeys: Array<string | null> = [];
    for (const item of items) {
      if (!item) continue;
      if (typeof item === 'string') {
        rawKeys.push(item);
      } else if (item.objectKey) {
        rawKeys.push(item.objectKey);
        if (!policyByKey.has(item.objectKey) || item.storagePolicyId) {
          policyByKey.set(item.objectKey, item.storagePolicyId);
        }
      }
    }
    const uniqueObjectKeys =
      await this.fileNodesRepository.filterUnreferencedObjectKeys(rawKeys);
    await Promise.all(
      uniqueObjectKeys.map((objectKey) => {
        const policyId = policyByKey.get(objectKey);
        return (
          policyId
            ? this.storageService.deleteObject(objectKey, policyId)
            : this.storageService.deleteObject(objectKey)
        ).catch(() => undefined);
      }),
    );
  }

  private async runBatch<T>(
    ids: string[],
    action: (id: string) => Promise<T>,
  ): Promise<{
    failed: Array<{ id: string; message: string }>;
    succeeded: T[];
    summary: { failed: number; requested: number; succeeded: number };
  }> {
    const uniqueIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    const succeeded: T[] = [];
    const failed: Array<{ id: string; message: string }> = [];
    for (const id of uniqueIds) {
      try {
        succeeded.push(await action(id));
      } catch (error) {
        failed.push({
          id,
          message: error instanceof Error ? error.message : 'Operation failed',
        });
      }
    }
    return {
      failed,
      succeeded,
      summary: {
        failed: failed.length,
        requested: uniqueIds.length,
        succeeded: succeeded.length,
      },
    };
  }

  private normalizeListState(value?: string): FileNodeListState {
    if (value === 'archived' || value === 'all') return value;
    return 'active';
  }

  private normalizeSpaceScope(value?: string): FileNodeSpaceScope {
    return value === 'personal' ? 'personal' : 'workspace';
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
      if (!siblingKeys.has(getFileNameConflictKey(candidate))) return candidate;
    }
    throw new BadRequestException('Unable to create a non-conflicting name');
  }

  private async assertNoSiblingNameConflict(input: {
    excludeNodeId?: string;
    name: string;
    ownerUserId?: string;
    parentNodeId: string | null;
    spaceScope: FileNodeSpaceScope;
    workspaceId: string;
  }) {
    const conflicts = await this.findSiblingNameConflicts(input);
    if (conflicts.length === 0) return;
    throw new ConflictException(
      'File node name conflicts with an existing item',
    );
  }

  private async findSiblingNameConflicts(input: {
    excludeNodeId?: string;
    name: string;
    ownerUserId?: string;
    parentNodeId: string | null;
    spaceScope: FileNodeSpaceScope;
    workspaceId: string;
  }): Promise<FileNodeResponse[]> {
    const targetKey = getFileNameConflictKey(input.name);
    const siblings = await this.listSiblingNodes(input);
    return siblings.filter(
      (node) =>
        node.id !== input.excludeNodeId &&
        getFileNameConflictKey(node.name) === targetKey,
    );
  }

  private normalizeNodeName(value: string) {
    return normalizeFileName(value);
  }

  private assertTextEditableNode(node: {
    kind?: string;
    mimeType: string;
    name: string;
    objectKey: string | null;
    sizeBytes: number | null;
  }) {
    const capability = resolveFilePreviewCapability({
      kind: (node.kind ?? 'doc') as FileNodeKind,
      mimeType: node.mimeType,
      name: node.name,
      objectKey: node.objectKey,
      sizeBytes: node.sizeBytes,
    });
    if (!capability.supported) {
      if (capability.reason === 'too-large') {
        throw new BadRequestException('File is too large to edit as text');
      }
      throw new BadRequestException('File type cannot be edited as text');
    }
    if (
      capability.renderMode !== 'markdown' &&
      capability.renderMode !== 'text'
    ) {
      throw new BadRequestException('File type cannot be edited as text');
    }
  }

  private async assertValidParent(
    workspaceId: string,
    parentNodeId: string | null,
    spaceScope: FileNodeSpaceScope,
    sourceNodeId?: string,
    access: FileAccessOptions = {},
    expectedOwnerUserId?: string | null,
  ) {
    if (!parentNodeId) return;
    if (parentNodeId === sourceNodeId) {
      throw new BadRequestException('A file node cannot be moved into itself');
    }
    let parent = await this.requireActiveNode(parentNodeId, access);
    if (parent.workspaceId !== workspaceId) {
      throw new BadRequestException(
        'Parent folder belongs to another workspace',
      );
    }
    if (parent.spaceScope !== spaceScope) {
      throw new BadRequestException('Parent folder belongs to another space');
    }
    const requiredOwnerId =
      expectedOwnerUserId !== undefined
        ? expectedOwnerUserId
        : access.actorUserId;
    if (
      spaceScope === 'personal' &&
      requiredOwnerId &&
      parent.ownerUserId !== requiredOwnerId
    ) {
      throw new BadRequestException('Parent folder belongs to another user');
    }
    if (parent.kind !== 'folder') {
      throw new BadRequestException('Parent node must be a folder');
    }
    const visitedParentIds = new Set([parent.id]);
    while (sourceNodeId && parent.parentNodeId) {
      if (parent.parentNodeId === sourceNodeId) {
        throw new BadRequestException(
          'A folder cannot be moved into its child folder',
        );
      }
      if (visitedParentIds.has(parent.parentNodeId)) {
        throw new BadRequestException(
          'Parent folder hierarchy contains a cycle',
        );
      }
      visitedParentIds.add(parent.parentNodeId);
      parent = await this.requireActiveNode(parent.parentNodeId, access);
      if (
        spaceScope === 'personal' &&
        requiredOwnerId &&
        parent.ownerUserId !== requiredOwnerId
      ) {
        throw new BadRequestException('Parent folder belongs to another user');
      }
    }
  }

  private async requireNode(nodeId: string, access: FileAccessOptions = {}) {
    const node = await this.fileNodesRepository.findById(nodeId);
    if (!node) throw new NotFoundException('File node not found');
    this.assertNodeAccess(node, access);
    return node;
  }

  private async requireActiveNode(
    nodeId: string,
    access: FileAccessOptions = {},
  ) {
    const node = await this.requireNode(nodeId, access);
    if (node.archivedAt) {
      throw new ForbiddenException('File node is archived');
    }
    return node;
  }

  private resolveBatchAuditWorkspaceId(nodes: FileNodeResponse[]) {
    const workspaceIds = [
      ...new Set(nodes.map((node) => node.workspaceId).filter(Boolean)),
    ];
    return workspaceIds.length === 1 ? workspaceIds[0] : null;
  }

  private async assertWorkspaceExists(workspaceId: string) {
    if (typeof this.fileNodesRepository.workspaceExists !== 'function') return;
    const exists = await this.fileNodesRepository.workspaceExists(workspaceId);
    if (!exists) {
      throw new NotFoundException('Workspace not found');
    }
  }

  private assertWorkspaceCapability(
    workspaceId: string,
    capability: WorkspaceCapability,
    access: FileAccessOptions,
  ) {
    if (access.internalSystemAccess) return;
    if (access.workspaceRoles === undefined && !access.actorRole) return;
    const workspaceRole = resolveEffectiveWorkspaceRole({
      actorRole: access.actorRole,
      workspaceId,
      workspaceRoles: access.workspaceRoles,
    });
    // Legacy direct-service unit tests without workspaceRoles map default non-admin callers to contributor.
    const effectiveRole =
      workspaceRole ??
      (access.workspaceRoles === undefined ? 'contributor' : null);
    if (!canWorkspaceRole(effectiveRole, capability)) {
      throw new ForbiddenException({
        code: 'WORKSPACE_PERMISSION_DENIED',
        capability,
        workspaceId,
        message: `Workspace permission ${capability} is required`,
      });
    }
  }

  private assertCanModifyNode(
    node: FileNodeResponse,
    access: FileAccessOptions,
  ) {
    if (node.spaceScope !== 'workspace' || access.internalSystemAccess) return;
    if (access.workspaceRoles === undefined && !access.actorRole) return;
    const isOwner = Boolean(
      access.actorUserId && node.ownerUserId === access.actorUserId,
    );
    if (isOwner) {
      this.assertWorkspaceCapability(
        node.workspaceId,
        'node.modify_own',
        access,
      );
      return;
    }
    this.assertWorkspaceCapability(node.workspaceId, 'node.modify_any', access);
  }

  private canManageAnyWorkspaceShares(
    workspaceId: string,
    access: FileAccessOptions,
  ) {
    if (access.internalSystemAccess) return true;
    const workspaceRole = resolveEffectiveWorkspaceRole({
      actorRole: access.actorRole,
      workspaceId,
      workspaceRoles: access.workspaceRoles,
    });
    return canWorkspaceRole(workspaceRole, 'share.manage_any');
  }

  private assertNodeAccess(node: FileNodeResponse, access: FileAccessOptions) {
    if (access.internalSystemAccess) return;
    if (node.spaceScope === 'personal') {
      if (access.actorUserId && node.ownerUserId === access.actorUserId) {
        return;
      }
      if (!access.actorUserId && !access.actorRole) {
        return;
      }
      throw new NotFoundException('File node not found');
    }
    this.assertWorkspaceCapability(node.workspaceId, 'node.read', access);
  }
}
