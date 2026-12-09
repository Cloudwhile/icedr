import {
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Readable } from 'stream';
import {
  ActivateStoragePolicyDto,
  CreateStoragePolicyDto,
  TestStoragePolicyDto,
  UpdateStorageMountDto,
  UpdateStoragePolicyDto,
} from './storage-policies.dto';
import { StoragePoliciesService } from './storage-policies.service';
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
    @Optional() private readonly policiesService?: StoragePoliciesService,
  ) {}

  private requirePoliciesService() {
    if (!this.policiesService) {
      throw new ServiceUnavailableException(
        'Storage policies service is unavailable',
      );
    }
    return this.policiesService;
  }

  listPolicies() {
    return this.requirePoliciesService().listPolicies();
  }

  createPolicy(
    dto: CreateStoragePolicyDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    return this.requirePoliciesService().createPolicy(
      dto,
      actorUserId,
      auditMetadata,
    );
  }

  updatePolicy(
    id: string,
    dto: UpdateStoragePolicyDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    return this.requirePoliciesService().updatePolicy(
      id,
      dto,
      actorUserId,
      auditMetadata,
    );
  }

  activatePolicy(
    id: string,
    dto?: ActivateStoragePolicyDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    return this.requirePoliciesService().activatePolicy(
      id,
      dto,
      actorUserId,
      auditMetadata,
    );
  }

  deletePolicy(
    id: string,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    return this.requirePoliciesService().deletePolicy(
      id,
      actorUserId,
      auditMetadata,
    );
  }

  testPolicy(dto: TestStoragePolicyDto) {
    return this.requirePoliciesService().testPolicy(dto);
  }

  listMounts(workspaceId = 'workspace-default') {
    return this.requirePoliciesService().listMounts(workspaceId);
  }

  setWorkspaceMount(
    workspaceId: string,
    dto: UpdateStorageMountDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    return this.requirePoliciesService().setWorkspaceMount(
      workspaceId,
      dto,
      actorUserId,
      auditMetadata,
    );
  }

  setFolderMount(
    nodeId: string,
    dto: UpdateStorageMountDto,
    actorUserId?: string,
    auditMetadata?: Record<string, unknown>,
  ) {
    return this.requirePoliciesService().setFolderMount(
      nodeId,
      dto,
      actorUserId,
      auditMetadata,
    );
  }

  resolveEffectiveSummaryForNode(
    workspaceId: string,
    nodeId: string | null,
    access?: { actorUserId?: string; enforceNodeAccess?: boolean },
  ) {
    return this.requirePoliciesService().resolveEffectiveSummaryForNode(
      workspaceId,
      nodeId,
      access,
    );
  }

  async resolveWritePolicyForUpload(input: {
    workspaceId: string;
    parentNodeId?: string | null;
    fileSizeBytes?: number;
  }): Promise<{ policyId: string | null; distributedStorage: boolean }> {
    if (this.policiesService) {
      const resolved = await this.policiesService.resolveEffectiveWritePolicy({
        workspaceId: input.workspaceId,
        parentNodeId: input.parentNodeId ?? null,
      });
      return {
        policyId: resolved.policy.id,
        distributedStorage: resolved.policy.providerType !== 'local',
      };
    }
    const distributedStorage =
      typeof this.settingsUsage.shouldUseObjectStorageForSize === 'function'
        ? await this.settingsUsage.shouldUseObjectStorageForSize(
            input.fileSizeBytes ?? 0,
          )
        : await this.settingsUsage.distributedStorageEnabled();
    return { policyId: null, distributedStorage };
  }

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

  async configured() {
    if (this.policiesService) {
      const list = await this.policiesService.listPolicies();
      return list.summary.active > 0;
    }
    return this.settingsUsage.configured();
  }

  checkLocalWritable() {
    return this.settingsUsage.checkLocalWritable();
  }

  createPresignedUpload(
    key: string,
    contentType = 'application/octet-stream',
    policyId?: string | null,
  ) {
    return policyId
      ? this.objectStorage.createPresignedUpload(key, contentType, policyId)
      : this.objectStorage.createPresignedUpload(key, contentType);
  }

  createMultipartUpload(
    key: string,
    contentType = 'application/octet-stream',
    policyId?: string | null,
  ) {
    return policyId
      ? this.objectStorage.createMultipartUpload(key, contentType, policyId)
      : this.objectStorage.createMultipartUpload(key, contentType);
  }

  createMultipartUploadPartUrl(input: {
    expectedSize: number;
    objectKey: string;
    partIndex: number;
    policyId?: string | null;
    uploadId: string;
  }) {
    return this.objectStorage.createMultipartUploadPartUrl(input);
  }

  findMultipartUploadPart(input: {
    objectKey: string;
    partIndex: number;
    policyId?: string | null;
    uploadId: string;
  }) {
    return this.objectStorage.findMultipartUploadPart(input);
  }

  completeMultipartUpload(input: {
    objectKey: string;
    parts: { eTag: string; partIndex: number }[];
    policyId?: string | null;
    uploadId: string;
  }) {
    return this.objectStorage.completeMultipartUpload(input);
  }

  abortMultipartUpload(input: {
    objectKey: string;
    policyId?: string | null;
    uploadId: string;
  }) {
    return this.objectStorage.abortMultipartUpload(input);
  }

  openObjectStream(input: {
    ifRange?: string;
    objectKey: string;
    policyId?: string | null;
    range?: string;
    signal?: AbortSignal;
  }): Promise<ObjectStreamResult> {
    return this.objectStorage.openObjectStream(input);
  }

  headObject(input: {
    ifRange?: string;
    objectKey: string;
    policyId?: string | null;
    range?: string;
    signal?: AbortSignal;
  }): Promise<ObjectHeadResult> {
    return this.objectStorage.headObject(input);
  }

  assertObjectExists(
    key: string,
    expectedSize?: number,
    policyId?: string | null,
  ) {
    return policyId
      ? this.objectStorage.assertObjectExists(key, expectedSize, policyId)
      : this.objectStorage.assertObjectExists(key, expectedSize);
  }

  objectExists(key: string, expectedSize?: number, policyId?: string | null) {
    return policyId
      ? this.objectStorage.objectExists(key, expectedSize, policyId)
      : this.objectStorage.objectExists(key, expectedSize);
  }

  writeLocalUpload(
    objectKey: string,
    stream: Readable,
    policyId?: string | null,
  ) {
    return policyId
      ? this.objectStorage.writeLocalUpload(objectKey, stream, policyId)
      : this.objectStorage.writeLocalUpload(objectKey, stream);
  }

  writeObjectStream(input: {
    contentType?: string;
    expectedSizeBytes?: number;
    objectKey: string;
    policyId?: string | null;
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
    policyId?: string | null;
    refreshOperationLease?: () => Promise<void>;
    sessionId: string;
  }) {
    return this.objectStorage.composeUploadSessionParts(input);
  }

  deleteUploadSessionParts(sessionId: string) {
    return this.objectStorage.deleteUploadSessionParts(sessionId);
  }

  deleteObject(objectKey: string, policyId?: string | null) {
    return policyId
      ? this.objectStorage.deleteObject(objectKey, policyId)
      : this.objectStorage.deleteObject(objectKey);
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

  readObjectText(
    objectKey: string,
    maxBytes = 1024 * 1024,
    policyId?: string | null,
  ) {
    return policyId
      ? this.objectStorage.readObjectText(objectKey, maxBytes, policyId)
      : this.objectStorage.readObjectText(objectKey, maxBytes);
  }

  writeObjectText(
    objectKey: string,
    content: string,
    contentType = 'text/plain; charset=utf-8',
    policyId?: string | null,
  ) {
    return policyId
      ? this.objectStorage.writeObjectText(
          objectKey,
          content,
          contentType,
          policyId,
        )
      : this.objectStorage.writeObjectText(objectKey, content, contentType);
  }
}
