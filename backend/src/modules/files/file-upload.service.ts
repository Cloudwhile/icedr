import { createHash } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Readable } from 'stream';
import {
  canWorkspaceRole,
  resolveEffectiveWorkspaceRole,
  type WorkspaceCapability,
  type WorkspaceRole,
} from '../../common/security/permission-policy';
import type { TransferTaskFailureCode } from '../../common/transfers/transfer-task-state';
import { uploadSessionLifetimeMs } from '../../common/transfers/upload-session-policy';
import type { TransferStatus } from '../downloads/transfers/transfers.dto';
import { TransfersService } from '../downloads/transfers/transfers.service';
import { StorageService } from '../storage/storage.service';
import {
  type CompleteUploadPartDto,
  type CompleteUploadDto,
  type CreateUploadIntentDto,
  type UploadChunkResponse,
  type UploadIntentResponse,
  type UploadPartIntentResponse,
  type UploadSessionStatusResponse,
  uploadResumeKeyMaxLength,
} from './file-nodes.dto';
import {
  FileNodesRepository,
  type StoredObjectDeletionRef,
} from './file-nodes.repository';
import {
  type ExpiredStorageCleanupMode,
  FileUploadExpiryManager,
} from './file-upload-expiry.helper';
import { FileUploadPolicyService } from './file-upload-policy.service';
import {
  isPrismaUniqueConstraintError,
  matchesReusableConflictSnapshot,
  matchesReusableUploadRequest,
  normalizeUploadMimeType,
  recoverConcurrentUploadIntent,
  resumeReusableUploadIntent,
} from './file-upload-resume.helper';
import {
  assertUploadSessionComplete,
  assertWritableUploadSession,
  canReuseUploadSession,
  getExpectedPartRange,
  getUploadedSessionState,
  toUploadIntent,
  toUploadSessionStatus,
} from './file-upload-session.helper';
import {
  type UploadCompletionClaim,
  type UploadSession,
  type UploadSessionPart,
  UploadSessionsRepository,
} from './upload-sessions.repository';

type AuditMetadata = Record<string, unknown>;

@Injectable()
export class FileUploadService {
  private readonly expiryManager: FileUploadExpiryManager;

  constructor(
    private readonly fileNodesRepository: FileNodesRepository,
    private readonly storageService: StorageService,
    private readonly transfersService: TransfersService,
    private readonly uploadSessionsRepository: UploadSessionsRepository,
    private readonly uploadPolicy: FileUploadPolicyService,
  ) {
    this.expiryManager = new FileUploadExpiryManager(
      uploadSessionsRepository,
      storageService,
      (objectKey) => this.deleteStoredObjects([objectKey]),
    );
  }

  async createUploadIntent(
    dto: CreateUploadIntentDto,
    options: {
      actorRole?: string;
      auditMetadata?: AuditMetadata;
      ownerUserId?: string;
      workspaceRoles?: Record<string, WorkspaceRole>;
    } = {},
  ): Promise<UploadIntentResponse> {
    if (typeof this.fileNodesRepository.workspaceExists === 'function') {
      const exists = await this.fileNodesRepository.workspaceExists(
        dto.workspaceId,
      );
      if (!exists) {
        throw new NotFoundException('Workspace not found');
      }
    }
    const fileName = this.uploadPolicy.normalizeNodeName(dto.fileName);
    const mimeType = normalizeUploadMimeType(dto.mimeType);
    const conflictStrategy = this.uploadPolicy.normalizeUploadConflictStrategy(
      dto.conflictStrategy,
    );
    const sizeBytes = dto.fileSizeBytes ?? 0;
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
      throw new BadRequestException('Upload file size is invalid');
    }
    const spaceScope = this.uploadPolicy.normalizeSpaceScope(dto.spaceScope);
    if (spaceScope === 'workspace') {
      this.assertWorkspaceUploadCapability(
        dto.workspaceId,
        'node.create',
        options,
      );
    }
    const resolvedWritePolicy =
      typeof this.storageService.resolveWritePolicyForUpload === 'function'
        ? await this.storageService.resolveWritePolicyForUpload({
            workspaceId: dto.workspaceId,
            parentNodeId: dto.parentNodeId ?? null,
            fileSizeBytes: sizeBytes,
          })
        : {
            policyId: null,
            distributedStorage:
              typeof this.storageService.shouldUseObjectStorageForSize ===
              'function'
                ? await this.storageService.shouldUseObjectStorageForSize(
                    sizeBytes,
                  )
                : await this.storageService.distributedStorageEnabled(),
          };
    const { distributedStorage, policyId: storagePolicyId } =
      resolvedWritePolicy;
    await this.uploadPolicy.assertValidParent(
      dto.workspaceId,
      dto.parentNodeId ?? null,
      spaceScope,
      { actorRole: options.actorRole, actorUserId: options.ownerUserId },
    );
    const resolvedConflict = await this.uploadPolicy.resolveUploadConflict({
      allowRename: true,
      conflictStrategy,
      explicitConflictStrategy: Boolean(dto.conflictStrategy),
      fileName,
      ownerUserId: options.ownerUserId,
      parentNodeId: dto.parentNodeId ?? null,
      spaceScope,
      workspaceId: dto.workspaceId,
    });
    if (
      spaceScope === 'workspace' &&
      resolvedConflict.target &&
      resolvedConflict.strategy === 'overwrite'
    ) {
      const isOwnFile = Boolean(
        options.ownerUserId &&
        resolvedConflict.target.ownerUserId === options.ownerUserId,
      );
      this.assertWorkspaceUploadCapability(
        dto.workspaceId,
        isOwnFile ? 'node.modify_own' : 'node.modify_any',
        options,
      );
    }
    const chunkSizeBytes = this.uploadPolicy.normalizeChunkSize(
      dto.chunkSizeBytes,
      { distributedStorage, fileSizeBytes: sizeBytes },
    );
    const resumeKey = dto.resumeKey?.trim() || undefined;
    if (resumeKey && resumeKey.length > uploadResumeKeyMaxLength) {
      throw new BadRequestException('Upload resume key is too long');
    }
    if (resumeKey && dto.fileSizeBytes !== undefined) {
      let reusable = await this.uploadSessionsRepository.findReusable({
        workspaceId: dto.workspaceId,
        ownerUserId: options.ownerUserId ?? null,
        spaceScope,
        resumeKey,
      });
      if (reusable) {
        reusable = await this.expiryManager.ensure(reusable);
        if (reusable.status === 'expired') {
          // Keep the fixed historical deadline; a new intent is created below.
        } else if (
          !matchesReusableUploadRequest(reusable, {
            conflictStrategy: resolvedConflict.strategy,
            mimeType,
            parentNodeId: dto.parentNodeId ?? null,
            requestedFileName: fileName,
            sizeBytes,
          })
        ) {
          await this.cancelUploadSession(reusable.id, {
            auditMetadata: options.auditMetadata,
          });
        } else if (
          !matchesReusableConflictSnapshot(reusable, resolvedConflict)
        ) {
          await this.cancelUploadSession(reusable.id, {
            auditMetadata: options.auditMetadata,
          });
        } else if (
          !canReuseUploadSession(reusable, distributedStorage) ||
          (storagePolicyId &&
            reusable.storagePolicyId &&
            reusable.storagePolicyId !== storagePolicyId)
        ) {
          await this.cancelUploadSession(reusable.id, {
            auditMetadata: options.auditMetadata,
          });
        } else {
          return resumeReusableUploadIntent(
            this.uploadSessionsRepository,
            reusable,
          );
        }
      }
    }
    const quotaIncomingBytes =
      resolvedConflict.strategy === 'overwrite' &&
      resolvedConflict.target?.sizeBytes
        ? Math.max(0, sizeBytes - resolvedConflict.target.sizeBytes)
        : sizeBytes;
    await this.uploadPolicy.assertWithinWorkspaceQuota(
      dto.workspaceId,
      quotaIncomingBytes,
      spaceScope,
      options.ownerUserId,
      options.auditMetadata,
      storagePolicyId ? { storagePolicyId } : undefined,
    );

    const objectKey = this.uploadPolicy.createUploadObjectKey(
      { ...dto, fileName: resolvedConflict.fileName, spaceScope },
      distributedStorage,
    );
    const expiresAt = new Date(Date.now() + uploadSessionLifetimeMs);
    let multipartUpload: { uploadId: string } | null = null;
    let transfer: Awaited<
      ReturnType<TransfersService['createUploadTransfer']>
    > | null = null;
    let session: UploadSession | null = null;
    try {
      multipartUpload = distributedStorage
        ? storagePolicyId
          ? await this.storageService.createMultipartUpload(
              objectKey,
              mimeType,
              storagePolicyId,
            )
          : await this.storageService.createMultipartUpload(objectKey, mimeType)
        : null;
      transfer = await this.transfersService.createUploadTransfer({
        auditMetadata: options.auditMetadata,
        workspaceId: dto.workspaceId,
        ownerUserId: options.ownerUserId,
        objectKey,
        name: resolvedConflict.fileName,
        expiresAt,
      });
      session = await this.uploadSessionsRepository.create({
        workspaceId: dto.workspaceId,
        ownerUserId: options.ownerUserId ?? null,
        spaceScope,
        conflictStrategy: resolvedConflict.strategy,
        transferId: transfer.id,
        objectKey,
        ...(storagePolicyId ? { storagePolicyId } : {}),
        multipartUploadId: multipartUpload?.uploadId ?? null,
        resumeKey: resumeKey ?? null,
        requestedFileName: fileName,
        fileName: resolvedConflict.fileName,
        conflictTargetNodeId: resolvedConflict.target?.id ?? null,
        conflictTargetObjectKey: resolvedConflict.target?.objectKey ?? null,
        parentNodeId: dto.parentNodeId ?? null,
        mimeType,
        sizeBytes,
        chunkSizeBytes,
        expiresAt,
      });
      await this.fileNodesRepository.recordAudit(
        'file.upload_intent_created',
        objectKey,
        {
          metadata: {
            ...options.auditMetadata,
            conflictStrategy: resolvedConflict.strategy,
            requestedFileName: fileName,
            resolvedFileName: resolvedConflict.fileName,
            targetNodeId: resolvedConflict.target?.id ?? null,
          },
        },
      );
      return toUploadIntent(session, [], resolvedConflict.strategy);
    } catch (error) {
      if (!session && multipartUpload?.uploadId) {
        await this.storageService
          .abortMultipartUpload({
            objectKey,
            ...(storagePolicyId ? { policyId: storagePolicyId } : {}),
            uploadId: multipartUpload.uploadId,
          })
          .catch(() => undefined);
      }
      if (transfer) {
        await this.markUploadFailure({
          sessionId: session?.id,
          transferId: transfer.id,
          ownerUserId: options.ownerUserId ?? null,
        });
      }
      if (resumeKey && !session && isPrismaUniqueConstraintError(error)) {
        return recoverConcurrentUploadIntent(this.uploadSessionsRepository, {
          conflict: resolvedConflict,
          distributedStorage,
          ensureExpiry: (candidate) =>
            this.expiryManager.ensure(candidate, 'wait'),
          mimeType,
          ownerUserId: options.ownerUserId ?? null,
          parentNodeId: dto.parentNodeId ?? null,
          requestedFileName: fileName,
          resumeKey,
          sizeBytes,
          spaceScope,
          workspaceId: dto.workspaceId,
        });
      }
      throw error;
    }
  }

  async createUploadPartIntent(
    sessionId: string,
    partIndex: number,
    ownerUserId?: string,
  ): Promise<UploadPartIntentResponse> {
    const session = await this.requireUploadSession(sessionId, ownerUserId);
    assertWritableUploadSession(session);
    if (!session.multipartUploadId) {
      throw new BadRequestException(
        'Upload session does not use object storage multipart upload',
      );
    }
    const normalizedPartIndex = Math.trunc(partIndex);
    const expected = getExpectedPartRange(session, normalizedPartIndex);
    const signed = await this.storageService.createMultipartUploadPartUrl({
      expectedSize: expected.sizeBytes,
      objectKey: session.objectKey,
      partIndex: normalizedPartIndex,
      ...(session.storagePolicyId ? { policyId: session.storagePolicyId } : {}),
      uploadId: session.multipartUploadId,
    });
    return {
      expiresAt: signed.expiresAt,
      expiresInSeconds: signed.expiresInSeconds,
      headers: signed.headers,
      partIndex: normalizedPartIndex,
      sessionId: session.id,
      uploadUrl: signed.url,
    };
  }

  async getUploadSession(
    sessionId: string,
    ownerUserId: string,
  ): Promise<UploadSessionStatusResponse> {
    const session = await this.uploadSessionsRepository.findById(sessionId);
    if (
      !session ||
      (ownerUserId &&
        session.ownerUserId &&
        session.ownerUserId !== ownerUserId)
    ) {
      throw new NotFoundException('Upload session not found');
    }
    const parts = await this.uploadSessionsRepository.listParts(session.id);
    const isExpired =
      Boolean(session.expiresAt) &&
      Date.parse(session.expiresAt!) <= Date.now() &&
      (session.status === 'running' ||
        session.status === 'paused' ||
        session.status === 'failed');
    // RFC 9110 §9.2.1: GET must not mutate upload session state or delete staging files.
    const projectedSession: UploadSession = isExpired
      ? {
          ...session,
          failureCode: session.failureCode ?? 'UPLOAD_SESSION_EXPIRED',
          status: 'expired',
        }
      : session;
    return toUploadSessionStatus(projectedSession, parts);
  }

  async completeUploadPart(
    sessionId: string,
    partIndex: number,
    dto: CompleteUploadPartDto,
    ownerUserId?: string,
  ): Promise<UploadChunkResponse> {
    void dto;
    const session = await this.requireUploadSession(sessionId, ownerUserId);
    assertWritableUploadSession(session);
    if (!session.multipartUploadId) {
      throw new BadRequestException(
        'Upload session does not use object storage multipart upload',
      );
    }
    const normalizedPartIndex = Math.trunc(partIndex);
    const expected = getExpectedPartRange(session, normalizedPartIndex);
    const writeClaim =
      (await this.uploadSessionsRepository.claimPartWrite(session.id)) ??
      (await this.throwUploadPartWriteClaimConflict(session.id));
    let runningSession: UploadSession;
    try {
      const storedPart = await this.storageService.findMultipartUploadPart({
        objectKey: session.objectKey,
        partIndex: normalizedPartIndex,
        ...(session.storagePolicyId
          ? { policyId: session.storagePolicyId }
          : {}),
        uploadId: session.multipartUploadId,
      });
      const eTag = storedPart.eTag;
      const sizeBytes = storedPart.sizeBytes;
      if (
        !eTag.trim() ||
        typeof sizeBytes !== 'number' ||
        !Number.isSafeInteger(sizeBytes) ||
        sizeBytes !== expected.sizeBytes
      ) {
        throw new BadRequestException(
          'Upload chunk size does not match session',
        );
      }
      runningSession =
        (await this.uploadSessionsRepository.commitPartWrite(
          writeClaim.writeToken,
          {
            sessionId: session.id,
            partIndex: normalizedPartIndex,
            startByte: expected.startByte,
            endByte: expected.endByte,
            sizeBytes,
            eTag,
          },
        )) ?? (await this.throwUploadPartWriteClaimConflict(session.id));
    } catch (error) {
      await this.uploadSessionsRepository
        .releasePartWrite(session.id, writeClaim.writeToken)
        .catch(() => false);
      throw error;
    }
    const parts = await this.uploadSessionsRepository.listParts(session.id);
    const uploaded = getUploadedSessionState(runningSession, parts);
    await this.syncUploadTransferProgress(
      runningSession.transferId,
      uploaded.progress,
      runningSession.ownerUserId,
    );
    return {
      sessionId: session.id,
      partIndex: normalizedPartIndex,
      uploadedBytes: uploaded.uploadedBytes,
      uploadedPartIndexes: uploaded.uploadedPartIndexes,
      progress: uploaded.progress,
    };
  }

  async uploadChunk(
    sessionId: string,
    partIndex: number,
    stream: Readable,
    ownerUserId?: string,
  ): Promise<UploadChunkResponse> {
    const session = await this.requireUploadSession(sessionId, ownerUserId);
    assertWritableUploadSession(session);
    if (session.multipartUploadId) {
      throw new BadRequestException(
        'Upload session uses object storage multipart upload',
      );
    }
    const normalizedPartIndex = Math.trunc(partIndex);
    const expected = getExpectedPartRange(session, normalizedPartIndex);
    const writeClaim =
      (await this.uploadSessionsRepository.claimPartWrite(session.id)) ??
      (await this.throwUploadPartWriteClaimConflict(session.id));
    let runningSession: UploadSession;
    try {
      const written = await this.storageService.writeUploadSessionPart(
        session.id,
        normalizedPartIndex,
        stream,
        expected.sizeBytes,
      );
      if (written.sizeBytes !== expected.sizeBytes) {
        throw new BadRequestException(
          'Upload chunk size does not match session',
        );
      }
      runningSession =
        (await this.uploadSessionsRepository.commitPartWrite(
          writeClaim.writeToken,
          {
            sessionId: session.id,
            partIndex: normalizedPartIndex,
            startByte: expected.startByte,
            endByte: expected.endByte,
            sizeBytes: written.sizeBytes,
          },
        )) ?? (await this.throwUploadPartWriteClaimConflict(session.id));
    } catch (error) {
      await this.uploadSessionsRepository
        .releasePartWrite(session.id, writeClaim.writeToken)
        .catch(() => false);
      throw error;
    }
    const parts = await this.uploadSessionsRepository.listParts(session.id);
    const uploaded = getUploadedSessionState(runningSession, parts);
    await this.syncUploadTransferProgress(
      runningSession.transferId,
      uploaded.progress,
      runningSession.ownerUserId,
    );
    return {
      sessionId: session.id,
      partIndex: normalizedPartIndex,
      uploadedBytes: uploaded.uploadedBytes,
      uploadedPartIndexes: uploaded.uploadedPartIndexes,
      progress: uploaded.progress,
    };
  }

  async cancelUploadSession(
    sessionId: string,
    options: { auditMetadata?: AuditMetadata; ownerUserId?: string } = {},
  ) {
    const session = await this.requireUploadSession(
      sessionId,
      options.ownerUserId,
    );
    if (session.status === 'completed' || session.status === 'expired') {
      throw new BadRequestException('Upload session cannot be canceled');
    }
    await this.transitionUploadSession(session, 'canceled', {
      auditMetadata: options.auditMetadata,
    });
    if (session.storageFinalizedAt) {
      if (!session.nodeId) {
        await this.deleteStoredObjects([session.objectKey]);
      }
      if (!session.multipartUploadId) {
        await this.storageService
          .deleteUploadSessionParts(session.id)
          .catch(() => undefined);
      }
    } else if (session.multipartUploadId) {
      await this.storageService.abortMultipartUpload({
        objectKey: session.objectKey,
        ...(session.storagePolicyId
          ? { policyId: session.storagePolicyId }
          : {}),
        uploadId: session.multipartUploadId,
      });
    } else {
      await this.storageService.deleteUploadSessionParts(session.id);
    }
    return { ok: true };
  }

  async completeUpload(
    dto: CompleteUploadDto,
    options: {
      actorRole?: string;
      auditMetadata?: AuditMetadata;
      ownerUserId?: string;
      workspaceRoles?: Record<string, WorkspaceRole>;
    } = {},
  ) {
    if (!Number.isSafeInteger(dto.sizeBytes) || dto.sizeBytes < 0) {
      throw new BadRequestException('Upload file size is invalid');
    }
    const fileName = this.uploadPolicy.normalizeNodeName(dto.fileName);
    const conflictStrategy = this.uploadPolicy.normalizeUploadConflictStrategy(
      dto.conflictStrategy,
    );
    const spaceScope = this.uploadPolicy.normalizeSpaceScope(dto.spaceScope);
    if (spaceScope === 'workspace') {
      this.assertWorkspaceUploadCapability(
        dto.workspaceId,
        'node.create',
        options,
      );
    }
    await this.uploadPolicy.assertValidParent(
      dto.workspaceId,
      dto.parentNodeId ?? null,
      spaceScope,
      { actorRole: options.actorRole, actorUserId: options.ownerUserId },
    );
    this.uploadPolicy.assertUploadObjectKey({ ...dto, fileName, spaceScope });
    if (!dto.uploadSessionId?.trim()) {
      throw new BadRequestException('Upload session is required');
    }
    const uploadSession = await this.requireCompletableUploadSession(
      { ...dto, fileName, conflictStrategy, spaceScope },
      options.ownerUserId,
    );
    const normalizedDto: CompleteUploadDto = {
      ...dto,
      conflictStrategy: uploadSession.conflictStrategy,
      fileName: uploadSession.fileName,
      mimeType: uploadSession.mimeType,
      parentNodeId: uploadSession.parentNodeId ?? undefined,
      spaceScope: uploadSession.spaceScope,
    };
    if (uploadSession.status === 'completed' && uploadSession.nodeId) {
      const completedNode =
        await this.requirePersistedUploadNode(uploadSession);
      await this.completeUploadTransfer({
        auditMetadata: options.auditMetadata,
        transferId: uploadSession.transferId,
        nodeId: completedNode.id,
        ownerUserId: uploadSession.ownerUserId,
      });
      await this.deleteStoredObjects(
        await this.pruneNodeVersions(completedNode.id),
      );
      if (
        uploadSession.conflictStrategy === 'overwrite' &&
        uploadSession.conflictTargetObjectKey &&
        uploadSession.conflictTargetObjectKey !== completedNode.objectKey
      ) {
        await this.deleteStoredObjects([uploadSession.conflictTargetObjectKey]);
      }
      return completedNode;
    }
    const candidateParts = await this.uploadSessionsRepository.listParts(
      uploadSession.id,
    );
    assertUploadSessionComplete(uploadSession, candidateParts);
    const completionClaim =
      (await this.uploadSessionsRepository.claimCompletion(
        uploadSession.id,
        uploadSession.status as 'running' | 'failed',
      )) ?? (await this.throwUploadCompletionClaimConflict(uploadSession.id));
    let node;
    let displacedObjectKey =
      completionClaim.nodeId && completionClaim.conflictStrategy === 'overwrite'
        ? completionClaim.conflictTargetObjectKey
        : null;
    let displacedObjectStoragePolicyId: string | null = null;
    let claimedSession = completionClaim;
    try {
      const parts = await this.uploadSessionsRepository.listParts(
        uploadSession.id,
      );
      assertUploadSessionComplete(claimedSession, parts);
      if (!claimedSession.nodeId) {
        let completionIncomingBytes = claimedSession.sizeBytes;
        if (
          claimedSession.conflictStrategy === 'overwrite' &&
          claimedSession.conflictTargetNodeId
        ) {
          const conflictTarget = await this.fileNodesRepository.findById(
            claimedSession.conflictTargetNodeId,
          );
          if (conflictTarget?.sizeBytes) {
            completionIncomingBytes = Math.max(
              0,
              claimedSession.sizeBytes - conflictTarget.sizeBytes,
            );
          }
        }
        await this.uploadPolicy.assertWithinWorkspaceQuota(
          claimedSession.workspaceId,
          completionIncomingBytes,
          claimedSession.spaceScope,
          claimedSession.ownerUserId ?? options.ownerUserId,
          options.auditMetadata,
          {
            excludeUploadSessionId: claimedSession.id,
            ...(claimedSession.storagePolicyId
              ? { storagePolicyId: claimedSession.storagePolicyId }
              : {}),
          },
        );
      }
      if (claimedSession.storageFinalizedAt) {
        await this.assertFinalizedUploadObject(
          claimedSession,
          normalizedDto.objectKey,
        );
      } else {
        const objectAlreadyFinalized = claimedSession.storagePolicyId
          ? await this.storageService.objectExists(
              normalizedDto.objectKey,
              claimedSession.sizeBytes,
              claimedSession.storagePolicyId,
            )
          : await this.storageService.objectExists(
              normalizedDto.objectKey,
              claimedSession.sizeBytes,
            );
        if (!objectAlreadyFinalized) {
          await this.finalizeUploadObject(claimedSession, parts, normalizedDto);
        }
        claimedSession = await this.requireUpdatedCompletionClaim(
          uploadSession.id,
          claimedSession.completionToken,
          this.uploadSessionsRepository.markStorageFinalized(
            uploadSession.id,
            claimedSession.completionToken,
          ),
        );
      }
      let verifiedChecksumSha256: string | undefined;
      if (dto.checksumSha256) {
        verifiedChecksumSha256 = await this.verifyUploadedObjectChecksum(
          normalizedDto.objectKey,
          dto.checksumSha256,
        );
      }
      if (claimedSession.nodeId) {
        node = await this.requirePersistedUploadNode(claimedSession);
      } else {
        const completed = await this.fileNodesRepository.completeUpload(
          {
            ...normalizedDto,
            requestedFileName: claimedSession.requestedFileName,
            conflictStrategy: claimedSession.conflictStrategy,
            conflictTargetNodeId:
              claimedSession.conflictTargetNodeId ?? undefined,
            conflictTargetObjectKey:
              claimedSession.conflictTargetObjectKey ?? undefined,
            owner: dto.owner?.trim() || undefined,
            ownerUserId: options.ownerUserId,
            spaceScope,
            ...(claimedSession.storagePolicyId
              ? { storagePolicyId: claimedSession.storagePolicyId }
              : {}),
            verifiedChecksumSha256,
          },
          {
            sessionId: uploadSession.id,
            completionToken: claimedSession.completionToken,
          },
        );
        node = completed.node;
        displacedObjectKey = completed.displacedObjectKey;
        displacedObjectStoragePolicyId =
          completed.displacedObjectStoragePolicyId ?? null;
        claimedSession = { ...claimedSession, nodeId: node.id };
      }
      const completedSession =
        (await this.uploadSessionsRepository.completeCompletionClaim(
          uploadSession.id,
          claimedSession.completionToken,
          node.id,
          options.auditMetadata,
        )) ?? (await this.throwUploadCompletionClaimConflict(uploadSession.id));
      if (!completedSession.multipartUploadId) {
        await this.storageService
          .deleteUploadSessionParts(uploadSession.id)
          .catch(() => undefined);
      }
      claimedSession = {
        ...completedSession,
        completionToken: claimedSession.completionToken,
      };
    } catch (error) {
      if (isUploadConflictSkippedError(error)) {
        await this.cancelSkippedUploadCompletion({
          session: claimedSession,
          completionToken: completionClaim.completionToken,
          auditMetadata: options.auditMetadata,
        });
        throw error;
      }
      await this.markUploadCompletionFailure({
        sessionId: uploadSession.id,
        completionToken: completionClaim.completionToken,
        auditMetadata: options.auditMetadata,
      });
      throw error;
    }

    await this.completeUploadTransfer({
      auditMetadata: options.auditMetadata,
      transferId: claimedSession.transferId,
      nodeId: node.id,
      ownerUserId: claimedSession.ownerUserId,
    });
    await this.deleteStoredObjects(await this.pruneNodeVersions(node.id));
    if (claimedSession.conflictStrategy === 'overwrite' && displacedObjectKey) {
      await this.deleteStoredObjects([
        {
          objectKey: displacedObjectKey,
          storagePolicyId: displacedObjectStoragePolicyId,
        },
      ]);
    }
    await this.fileNodesRepository.recordAudit(
      'file.upload_completed',
      node.id,
      {
        metadata: {
          ...options.auditMetadata,
          conflictStrategy: claimedSession.conflictStrategy,
          requestedFileName: claimedSession.requestedFileName,
          resolvedFileName: node.name,
          targetNodeId: claimedSession.conflictTargetNodeId,
        },
      },
    );
    if (
      claimedSession.conflictTargetNodeId &&
      claimedSession.conflictStrategy === 'version'
    ) {
      await this.fileNodesRepository.recordAudit(
        'file.version_created',
        node.id,
        { metadata: options.auditMetadata },
      );
    }
    if (
      claimedSession.conflictTargetNodeId &&
      claimedSession.conflictStrategy === 'overwrite'
    ) {
      await this.fileNodesRepository.recordAudit(
        'file.upload_overwritten',
        node.id,
        { metadata: options.auditMetadata },
      );
    }
    return node;
  }

  getStorageUsage(workspaceId: string, quotaBytes: number | null) {
    return this.uploadPolicy.getStorageUsage(workspaceId, quotaBytes);
  }

  assertWithinWorkspaceQuota(
    workspaceId: string,
    incomingBytes: number,
    spaceScope: 'workspace' | 'personal',
    ownerUserId?: string,
    auditMetadata: AuditMetadata = {},
    options?: {
      excludeUploadSessionId?: string;
      storagePolicyId?: string | null;
    },
  ) {
    return this.uploadPolicy.assertWithinWorkspaceQuota(
      workspaceId,
      incomingBytes,
      spaceScope,
      ownerUserId,
      auditMetadata,
      options,
    );
  }

  private pruneNodeVersions(
    nodeId: string,
  ): Promise<Array<string | StoredObjectDeletionRef>> {
    if (
      typeof this.fileNodesRepository.pruneVersionsWithPolicies === 'function'
    ) {
      return this.fileNodesRepository.pruneVersionsWithPolicies(nodeId);
    }
    return this.fileNodesRepository.pruneVersions(nodeId);
  }

  private assertWorkspaceUploadCapability(
    workspaceId: string,
    capability: WorkspaceCapability,
    options: {
      actorRole?: string;
      workspaceRoles?: Record<string, WorkspaceRole>;
    },
  ) {
    if (options.workspaceRoles === undefined && !options.actorRole) return;
    const workspaceRole = resolveEffectiveWorkspaceRole({
      actorRole: options.actorRole,
      workspaceId,
      workspaceRoles: options.workspaceRoles,
    });
    const effectiveRole =
      workspaceRole ??
      (options.workspaceRoles === undefined ? 'contributor' : null);
    if (!canWorkspaceRole(effectiveRole, capability)) {
      throw new ForbiddenException({
        code: 'WORKSPACE_PERMISSION_DENIED',
        capability,
        workspaceId,
        message: `Workspace permission ${capability} is required`,
      });
    }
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

  private async syncUploadTransfer(
    transferId: string,
    input: {
      status: TransferStatus;
      expectedStatus?: TransferStatus;
      failureCode?: TransferTaskFailureCode | null;
      progress?: number;
      auditMetadata?: AuditMetadata;
    },
    ownerUserId?: string | null,
  ) {
    try {
      await this.transfersService.updateTransferInternal(
        transferId,
        input,
        ownerUserId,
      );
    } catch (error) {
      if (error instanceof NotFoundException) return;
      throw error;
    }
  }

  private async finalizeUploadObject(
    session: UploadCompletionClaim,
    parts: UploadSessionPart[],
    dto: CompleteUploadDto,
  ) {
    const refreshCompletionLease = async () => {
      await this.requireUpdatedCompletionClaim(
        session.id,
        session.completionToken,
        this.uploadSessionsRepository.refreshCompletionClaim(
          session.id,
          session.completionToken,
        ),
      );
    };
    try {
      await refreshCompletionLease();
      if (session.multipartUploadId) {
        await this.storageService.completeMultipartUpload({
          objectKey: dto.objectKey,
          ...(session.storagePolicyId
            ? { policyId: session.storagePolicyId }
            : {}),
          uploadId: session.multipartUploadId,
          parts: parts.map((part) => ({
            eTag: part.eTag ?? '',
            partIndex: part.partIndex,
          })),
        });
      } else {
        await this.storageService.composeUploadSessionParts({
          sessionId: session.id,
          operationId: session.completionToken,
          partIndexes: parts.map((part) => part.partIndex),
          objectKey: dto.objectKey,
          ...(session.storagePolicyId
            ? { policyId: session.storagePolicyId }
            : {}),
          contentType: dto.mimeType ?? session.mimeType,
          expectedSize: session.sizeBytes,
          refreshOperationLease: refreshCompletionLease,
        });
      }
    } catch (finalizeError) {
      try {
        await this.assertFinalizedUploadObject(session, dto.objectKey);
        return;
      } catch {
        throw finalizeError;
      }
    }
    await this.assertFinalizedUploadObject(session, dto.objectKey);
  }

  private async assertFinalizedUploadObject(
    session: UploadSession,
    objectKey: string,
  ) {
    if (session.storagePolicyId) {
      await this.storageService.assertObjectExists(
        objectKey,
        session.sizeBytes,
        session.storagePolicyId,
      );
    } else {
      await this.storageService.assertObjectExists(
        objectKey,
        session.sizeBytes,
      );
    }
  }

  private async verifyUploadedObjectChecksum(
    objectKey: string,
    expectedChecksumHex: string,
  ): Promise<string> {
    const normalizedExpected = expectedChecksumHex.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(normalizedExpected)) {
      throw new BadRequestException('Upload checksum format is invalid');
    }
    const opened = await this.storageService.openObjectStream({ objectKey });
    const hash = createHash('sha256');
    try {
      for await (const chunk of opened.stream) {
        hash.update(
          Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array),
        );
      }
    } catch (error) {
      opened.stream.destroy();
      throw error;
    }
    const actual = hash.digest('hex');
    if (actual !== normalizedExpected) {
      await this.deleteStoredObjects([objectKey]).catch(() => undefined);
      throw new BadRequestException('Uploaded file checksum does not match');
    }
    return actual;
  }

  private async resumeUploadTransfer(
    transferId: string,
    progress: number,
    ownerUserId?: string | null,
  ) {
    try {
      await this.transfersService.resumeTransferInternal(
        transferId,
        progress,
        ownerUserId,
      );
    } catch (error) {
      if (error instanceof NotFoundException) return;
      throw error;
    }
  }

  private async syncUploadTransferProgress(
    transferId: string,
    progress: number,
    ownerUserId?: string | null,
  ) {
    try {
      await this.transfersService.updateTransferProgressInternal(
        transferId,
        progress,
        ownerUserId,
      );
    } catch (error) {
      if (error instanceof NotFoundException) return;
      throw error;
    }
  }

  private async markUploadFailure(input: {
    sessionId?: string;
    transferId: string;
    ownerUserId?: string | null;
  }) {
    if (input.sessionId) {
      await this.uploadSessionsRepository
        .transitionFailureState(input.sessionId, 'failed', {
          failureCode: 'UPLOAD_FAILED',
        })
        .catch(() => null);
      return;
    }
    await this.syncUploadTransfer(
      input.transferId,
      { failureCode: 'UPLOAD_FAILED', status: 'failed' },
      input.ownerUserId,
    ).catch(() => undefined);
  }

  private async markUploadCompletionFailure(input: {
    sessionId: string;
    completionToken: string;
    auditMetadata?: AuditMetadata;
  }) {
    try {
      await this.uploadSessionsRepository.failCompletionClaim(
        input.sessionId,
        input.completionToken,
        'UPLOAD_FAILED',
        input.auditMetadata,
      );
    } catch {
      return;
    }
  }

  private async cancelSkippedUploadCompletion(input: {
    session: UploadSession;
    completionToken: string;
    auditMetadata?: AuditMetadata;
  }) {
    const canceled = await this.uploadSessionsRepository.cancelCompletionClaim(
      input.session.id,
      input.completionToken,
      input.auditMetadata,
    );
    if (!canceled) {
      await this.throwUploadCompletionClaimConflict(input.session.id);
    }
    await this.deleteStoredObjects([input.session.objectKey]);
    if (!input.session.multipartUploadId) {
      await this.storageService
        .deleteUploadSessionParts(input.session.id)
        .catch(() => undefined);
    }
  }

  private async requireUpdatedCompletionClaim(
    sessionId: string,
    completionToken: string,
    update: Promise<UploadSession | null>,
  ): Promise<UploadCompletionClaim> {
    const session =
      (await update) ??
      (await this.throwUploadCompletionClaimConflict(sessionId));
    return { ...session, completionToken };
  }

  private async throwUploadCompletionClaimConflict(
    sessionId: string,
  ): Promise<never> {
    const current = await this.uploadSessionsRepository.findById(sessionId);
    if (!current) throw new NotFoundException('Upload session not found');
    throw new ConflictException({
      code: 'UPLOAD_COMPLETION_CLAIM_CONFLICT',
      message: 'Upload completion is already running or was superseded',
      currentStatus: current.status,
    });
  }

  private async throwUploadPartWriteClaimConflict(
    sessionId: string,
  ): Promise<never> {
    const current = await this.uploadSessionsRepository.findById(sessionId);
    if (!current) throw new NotFoundException('Upload session not found');
    throw new ConflictException({
      code: 'UPLOAD_PART_WRITE_CLAIM_CONFLICT',
      message: 'Upload session is busy with another part or completion',
      currentStatus: current.status,
    });
  }

  private async requirePersistedUploadNode(session: UploadSession) {
    const node = session.nodeId
      ? await this.fileNodesRepository.findById(session.nodeId)
      : null;
    if (
      !node ||
      node.workspaceId !== session.workspaceId ||
      node.objectKey !== session.objectKey ||
      node.name !== session.fileName ||
      node.parentNodeId !== session.parentNodeId ||
      node.spaceScope !== session.spaceScope
    ) {
      throw new ConflictException({
        code: 'UPLOAD_COMPLETION_NODE_CONFLICT',
        message: 'Persisted upload node no longer matches the upload session',
      });
    }
    return node;
  }

  private async transitionUploadSession(
    session: Pick<UploadSession, 'id' | 'status'>,
    status: UploadSession['status'],
    options: NonNullable<
      Parameters<UploadSessionsRepository['updateStatus']>[2]
    > & { auditMetadata?: AuditMetadata } = {},
  ) {
    const { auditMetadata, ...statusOptions } = options;
    const expectedStatus = statusOptions.expectedStatus ?? session.status;
    const updated =
      status === 'canceled'
        ? await this.uploadSessionsRepository.cancelSession(
            session.id,
            expectedStatus,
            auditMetadata,
          )
        : await this.uploadSessionsRepository.updateStatus(session.id, status, {
            ...statusOptions,
            expectedStatus,
          });
    if (updated) return updated;
    const current = await this.uploadSessionsRepository.findById(session.id);
    if (!current) throw new NotFoundException('Upload session not found');
    throw new ConflictException({
      code: 'UPLOAD_SESSION_STATE_CONFLICT',
      message: 'Upload session status changed before the update was applied',
      currentStatus: current.status,
    });
  }

  private async completeUploadTransfer(input: {
    transferId: string;
    nodeId: string;
    ownerUserId?: string | null;
    auditMetadata?: AuditMetadata;
  }) {
    try {
      await this.transfersService.completeTransfer(input);
      return;
    } catch (error) {
      if (error instanceof NotFoundException) return;
      if (!(error instanceof ConflictException)) throw error;
    }
    await this.resumeUploadTransfer(input.transferId, 95, input.ownerUserId);
    try {
      await this.transfersService.completeTransfer(input);
    } catch (error) {
      if (error instanceof NotFoundException) return;
      throw error;
    }
  }

  private async requireUploadSession(
    sessionId: string,
    ownerUserId?: string,
    cleanupMode: ExpiredStorageCleanupMode = 'wait',
  ) {
    let session = await this.uploadSessionsRepository.findById(sessionId);
    if (
      !session ||
      (ownerUserId !== undefined && session.ownerUserId !== ownerUserId)
    ) {
      throw new NotFoundException('Upload session not found');
    }
    session = await this.expiryManager.ensure(session, cleanupMode);
    return session;
  }

  private async requireCompletableUploadSession(
    dto: CompleteUploadDto,
    ownerUserId?: string,
  ) {
    const session = await this.requireUploadSession(
      dto.uploadSessionId,
      ownerUserId,
    );
    const hasPersistedNode = Boolean(session.nodeId);
    if (
      session.workspaceId !== dto.workspaceId ||
      session.objectKey !== dto.objectKey ||
      (!hasPersistedNode && session.fileName !== dto.fileName) ||
      session.sizeBytes !== dto.sizeBytes ||
      session.mimeType !==
        (dto.mimeType === undefined
          ? session.mimeType
          : normalizeUploadMimeType(dto.mimeType)) ||
      session.spaceScope !==
        this.uploadPolicy.normalizeSpaceScope(dto.spaceScope) ||
      session.conflictStrategy !==
        this.uploadPolicy.normalizeUploadConflictStrategy(
          dto.conflictStrategy,
        ) ||
      (dto.transferId !== undefined && dto.transferId !== session.transferId) ||
      (session.parentNodeId ?? null) !== (dto.parentNodeId ?? null)
    ) {
      throw new BadRequestException(
        'Upload session does not match completion payload',
      );
    }
    if (
      session.status !== 'running' &&
      session.status !== 'failed' &&
      !(session.status === 'completed' && session.nodeId)
    ) {
      throw new BadRequestException('Upload session is not completable');
    }
    return session;
  }
}

function isUploadConflictSkippedError(error: unknown) {
  if (!(error instanceof ConflictException)) return false;
  const response = error.getResponse();
  return (
    typeof response === 'object' &&
    response !== null &&
    'code' in response &&
    response.code === 'UPLOAD_CONFLICT_SKIPPED'
  );
}
