import { Injectable } from '@nestjs/common';
import { Readable } from 'stream';
import {
  StorageSettingsResponse,
  StorageTestResponse,
  StorageUsageBreakdownResponse,
  StorageUsageResponse,
  UpdateStorageSettingsDto,
  UpdateUserStorageQuotaDto,
  UpdateWorkspaceQuotaDto,
} from './storage-settings.dto';
import {
  StorageObjectService,
  type ObjectHeadResult,
  type ObjectStreamResult,
} from './storage-object.service';
import { StorageReconcileRunner } from './storage-reconcile-runner.service';
import { StorageSettingsUsageService } from './storage-settings-usage.service';

export {
  STORAGE_SIGNER,
  type ListedStorageObject,
  type ObjectHeadResult,
  type ObjectStreamResult,
} from './storage-object.service';

@Injectable()
export class StorageService {
  constructor(
    private readonly settingsUsage: StorageSettingsUsageService,
    private readonly objectStorage: StorageObjectService,
    private readonly reconcileRunner: StorageReconcileRunner,
  ) {}

  getProfile() {
    return this.settingsUsage.getProfile();
  }

  getSettings(): Promise<StorageSettingsResponse> {
    return this.settingsUsage.getSettings();
  }

  updateSettings(
    dto: UpdateStorageSettingsDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ): Promise<StorageSettingsResponse> {
    return this.settingsUsage.updateSettings(dto, actorUserId, auditMetadata);
  }

  validateSettings(dto: UpdateStorageSettingsDto) {
    return this.settingsUsage.validateSettings(dto);
  }

  testSettings(dto: UpdateStorageSettingsDto): Promise<StorageTestResponse> {
    return this.settingsUsage.testSettings(dto);
  }

  getPlacementSummary(workspaceId?: string) {
    return this.settingsUsage.getPlacementSummary(workspaceId);
  }

  getUsage(
    workspaceId: string,
    options: { spaceScope?: string; userId?: string } = {},
  ): Promise<StorageUsageResponse> {
    return this.settingsUsage.getUsage(workspaceId, options);
  }

  getConfiguredQuotaBytes() {
    return this.settingsUsage.getConfiguredQuotaBytes();
  }

  getUsageBreakdown(
    workspaceId: string,
  ): Promise<StorageUsageBreakdownResponse> {
    return this.settingsUsage.getUsageBreakdown(workspaceId);
  }

  updateWorkspaceQuota(
    dto: UpdateWorkspaceQuotaDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    return this.settingsUsage.updateWorkspaceQuota(
      dto,
      actorUserId,
      auditMetadata,
    );
  }

  updateUserStorageQuota(
    dto: UpdateUserStorageQuotaDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    return this.settingsUsage.updateUserStorageQuota(
      dto,
      actorUserId,
      auditMetadata,
    );
  }

  getStorageMode() {
    return this.settingsUsage.getStorageMode();
  }

  shouldUseObjectStorageForSize(fileSizeBytes: number) {
    return this.settingsUsage.shouldUseObjectStorageForSize(fileSizeBytes);
  }

  distributedStorageEnabled() {
    return this.settingsUsage.distributedStorageEnabled();
  }

  configured() {
    return this.settingsUsage.configured();
  }

  checkLocalWritable() {
    return this.settingsUsage.checkLocalWritable();
  }

  createPresignedUpload(key: string, contentType = 'application/octet-stream') {
    return this.objectStorage.createPresignedUpload(key, contentType);
  }

  createMultipartUpload(key: string, contentType = 'application/octet-stream') {
    return this.objectStorage.createMultipartUpload(key, contentType);
  }

  createMultipartUploadPartUrl(input: {
    expectedSize: number;
    objectKey: string;
    partIndex: number;
    uploadId: string;
  }) {
    return this.objectStorage.createMultipartUploadPartUrl(input);
  }

  findMultipartUploadPart(input: {
    objectKey: string;
    partIndex: number;
    uploadId: string;
  }) {
    return this.objectStorage.findMultipartUploadPart(input);
  }

  completeMultipartUpload(input: {
    objectKey: string;
    parts: { eTag: string; partIndex: number }[];
    uploadId: string;
  }) {
    return this.objectStorage.completeMultipartUpload(input);
  }

  abortMultipartUpload(input: { objectKey: string; uploadId: string }) {
    return this.objectStorage.abortMultipartUpload(input);
  }

  openObjectStream(input: {
    ifRange?: string;
    objectKey: string;
    range?: string;
    signal?: AbortSignal;
  }): Promise<ObjectStreamResult> {
    return this.objectStorage.openObjectStream(input);
  }

  headObject(input: {
    ifRange?: string;
    objectKey: string;
    range?: string;
    signal?: AbortSignal;
  }): Promise<ObjectHeadResult> {
    return this.objectStorage.headObject(input);
  }

  assertObjectExists(key: string, expectedSize?: number) {
    return this.objectStorage.assertObjectExists(key, expectedSize);
  }

  objectExists(key: string, expectedSize?: number) {
    return this.objectStorage.objectExists(key, expectedSize);
  }

  writeLocalUpload(objectKey: string, stream: Readable) {
    return this.objectStorage.writeLocalUpload(objectKey, stream);
  }

  writeObjectStream(input: {
    contentType?: string;
    expectedSizeBytes?: number;
    objectKey: string;
    signal?: AbortSignal;
    stream: Readable;
  }) {
    return this.objectStorage.writeObjectStream(input);
  }

  writeUploadSessionPart(
    sessionId: string,
    partIndex: number,
    stream: Readable,
    expectedSize: number,
  ) {
    return this.objectStorage.writeUploadSessionPart(
      sessionId,
      partIndex,
      stream,
      expectedSize,
    );
  }

  composeUploadSessionParts(input: {
    contentType?: string;
    expectedSize: number;
    objectKey: string;
    operationId: string;
    partIndexes: number[];
    refreshOperationLease?: () => Promise<void>;
    sessionId: string;
  }) {
    return this.objectStorage.composeUploadSessionParts(input);
  }

  deleteUploadSessionParts(sessionId: string) {
    return this.objectStorage.deleteUploadSessionParts(sessionId);
  }

  deleteObject(objectKey: string) {
    return this.objectStorage.deleteObject(objectKey);
  }

  listObjects(prefix?: string) {
    return this.objectStorage.listObjects(prefix);
  }

  listObjectKeys(prefix?: string) {
    return this.objectStorage.listObjectKeys(prefix);
  }

  reconcileObjects(
    input: {
      cleanup?: boolean;
      staleUploadMinutes?: number;
      workspaceId?: string;
    },
    actorUserId: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    return this.reconcileRunner.reconcileObjects(
      input,
      actorUserId,
      auditMetadata,
    );
  }

  listReconcileTasks(limit?: number) {
    return this.reconcileRunner.listReconcileTasks(limit);
  }

  readObjectText(objectKey: string, maxBytes = 1024 * 1024) {
    return this.objectStorage.readObjectText(objectKey, maxBytes);
  }

  writeObjectText(
    objectKey: string,
    content: string,
    contentType = 'text/plain; charset=utf-8',
  ) {
    return this.objectStorage.writeObjectText(objectKey, content, contentType);
  }
}
