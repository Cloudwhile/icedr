import {
  ArrayMaxSize,
  IsBoolean,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import type {
  TransferTaskLifecycle,
  TransferTaskStatus,
} from '../../common/transfers/transfer-task-state';
import type {
  FilePreviewCapability,
  PreviewRenderMode,
} from './file-preview-policy';
import type { FileTagSummary } from './file-tags.dto';

export type { FileTagSummary } from './file-tags.dto';

export type FileNodeKind =
  | 'folder'
  | 'doc'
  | 'sheet'
  | 'image'
  | 'video'
  | 'archive'
  | 'other';
export type FileNodeListState = 'active' | 'archived' | 'all';
export type FileNodeSpaceScope = 'workspace' | 'personal';
export type FileNodeSortField =
  | 'name'
  | 'createdAt'
  | 'updatedAt'
  | 'sizeBytes';
export type FileNodeSortDirection = 'asc' | 'desc';
export type DownloadIntentPurpose = 'download' | 'preview';
export type FileNodeTypeFilter =
  | 'folder'
  | 'doc'
  | 'sheet'
  | 'image'
  | 'video'
  | 'archive'
  | 'other';
export type LegacyFileNodePreviewStatus =
  | 'pending'
  | 'ready'
  | 'unsupported'
  | 'failed';
export type FileNodePreviewStatus = TransferTaskStatus;
export type FileNodePreviewType = FileNodeKind | 'metadata' | PreviewRenderMode;
export type UploadConflictStrategy =
  | 'overwrite'
  | 'rename'
  | 'skip'
  | 'version';
export const uploadConflictStrategies: UploadConflictStrategy[] = [
  'overwrite',
  'rename',
  'skip',
  'version',
];
export const uploadResumeKeyMaxLength = 128;

export type FileIntegrityStatus =
  | 'unknown'
  | 'pending'
  | 'verified'
  | 'mismatch'
  | 'failed';
export type FileIntegrityFailureCode =
  | 'missing-object'
  | 'size-mismatch'
  | 'checksum-mismatch'
  | 'verification-failed';

export class CreateUploadIntentDto {
  @IsString()
  @IsNotEmpty()
  workspaceId!: string;

  @IsString()
  @IsNotEmpty()
  fileName!: string;

  @IsString()
  @IsOptional()
  parentNodeId?: string;

  @IsIn(['workspace', 'personal'])
  @IsOptional()
  spaceScope?: FileNodeSpaceScope;

  @IsString()
  @IsOptional()
  mimeType?: string;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  @IsOptional()
  fileSizeBytes?: number;

  @IsString()
  @MaxLength(uploadResumeKeyMaxLength)
  @IsOptional()
  resumeKey?: string;

  @IsInt()
  @Min(64 * 1024)
  @Max(32 * 1024 * 1024)
  @IsOptional()
  chunkSizeBytes?: number;

  @IsIn(uploadConflictStrategies)
  @IsOptional()
  conflictStrategy?: UploadConflictStrategy;
}

export class CompleteUploadDto {
  @IsString()
  @IsNotEmpty()
  workspaceId!: string;

  @IsString()
  @IsNotEmpty()
  fileName!: string;

  @IsString()
  @IsNotEmpty()
  objectKey!: string;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  sizeBytes!: number;

  @IsString()
  @IsOptional()
  parentNodeId?: string;

  @IsIn(['workspace', 'personal'])
  @IsOptional()
  spaceScope?: FileNodeSpaceScope;

  @IsString()
  @IsOptional()
  owner?: string;

  @IsString()
  @IsOptional()
  mimeType?: string;

  @IsString()
  @IsOptional()
  transferId?: string;

  @IsString()
  @IsNotEmpty()
  uploadSessionId!: string;

  @IsIn(uploadConflictStrategies)
  @IsOptional()
  conflictStrategy?: UploadConflictStrategy;

  @IsString()
  @Matches(/^[0-9a-fA-F]{64}$/)
  @IsOptional()
  checksumSha256?: string;
}

export class UploadChunkParamsDto {
  @IsString()
  @IsNotEmpty()
  sessionId!: string;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  partIndex!: number;
}

export class CompleteUploadPartDto {
  @IsString()
  @IsOptional()
  eTag?: string;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  @IsOptional()
  sizeBytes?: number;
}

export class CreateFolderDto {
  @IsString()
  @IsNotEmpty()
  workspaceId!: string;

  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsOptional()
  parentNodeId?: string;

  @IsIn(['workspace', 'personal'])
  @IsOptional()
  spaceScope?: FileNodeSpaceScope;

  @IsString()
  @IsOptional()
  owner?: string;
}

export class RenameFileNodeDto {
  @IsString()
  @IsNotEmpty()
  name!: string;
}

export class MoveFileNodeDto {
  @IsString()
  @IsOptional()
  parentNodeId?: string | null;
}

export class CopyFileNodeDto {
  @IsString()
  @IsOptional()
  parentNodeId?: string | null;

  @IsString()
  @IsOptional()
  name?: string;
}

export class UpdateFileNodeContentDto {
  @IsString()
  content!: string;

  @IsString()
  @IsOptional()
  expectedEtag?: string;
}

export class UpdateFileNodeStateDto {
  @IsBoolean()
  @IsOptional()
  starred?: boolean;

  @IsBoolean()
  @IsOptional()
  archived?: boolean;
}

export class RestoreFileNodeDto {
  @IsString()
  @IsOptional()
  parentNodeId?: string | null;

  @IsString()
  @IsOptional()
  name?: string;
}

export class BatchFileNodeIdsDto {
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  ids!: string[];
}

export class BatchMoveFileNodesDto extends BatchFileNodeIdsDto {
  @IsString()
  @IsOptional()
  parentNodeId?: string | null;
}

export class UpdateFilePolicyDto {
  @IsInt()
  @Min(1)
  @Max(3650)
  @Type(() => Number)
  @IsOptional()
  trashRetentionDays?: number;

  @IsInt()
  @Min(1)
  @Max(1000)
  @Type(() => Number)
  @IsOptional()
  versionRetentionCount?: number;

  @IsInt()
  @Min(1)
  @Max(3650)
  @Type(() => Number)
  @IsOptional()
  versionRetentionDays?: number;
}

export class CreateDownloadIntentDto {
  @IsString()
  @IsOptional()
  workspaceId?: string;

  @IsIn(['download', 'preview'])
  @IsOptional()
  purpose?: DownloadIntentPurpose;
}

export class ListFileNodesQueryDto {
  @IsString()
  @IsOptional()
  workspaceId?: string;

  @IsString()
  @IsOptional()
  parentNodeId?: string;

  @IsIn(['active', 'archived', 'all'])
  @IsOptional()
  state?: FileNodeListState;

  @IsIn(['workspace', 'personal'])
  @IsOptional()
  spaceScope?: FileNodeSpaceScope;

  @IsString()
  @IsOptional()
  tagId?: string;

  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  @IsOptional()
  tagged?: boolean;
}

export class SearchFileNodesQueryDto {
  @IsString()
  @IsOptional()
  workspaceId?: string;

  @IsString()
  @IsOptional()
  query?: string;

  @IsString()
  @IsOptional()
  parentNodeId?: string | null;

  @IsIn(['folder', 'doc', 'sheet', 'image', 'video', 'archive', 'other'])
  @IsOptional()
  type?: FileNodeTypeFilter;

  @IsIn(['active', 'archived', 'all'])
  @IsOptional()
  state?: FileNodeListState;

  @IsIn(['workspace', 'personal'])
  @IsOptional()
  spaceScope?: FileNodeSpaceScope;

  @IsIn(['shared', 'unshared', 'all'])
  @IsOptional()
  shared?: 'shared' | 'unshared' | 'all';

  @IsString()
  @IsOptional()
  tagId?: string;

  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  @IsOptional()
  tagged?: boolean;

  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  @IsOptional()
  starred?: boolean;

  @IsDateString()
  @IsOptional()
  createdFrom?: string;

  @IsDateString()
  @IsOptional()
  createdTo?: string;

  @IsDateString()
  @IsOptional()
  updatedFrom?: string;

  @IsDateString()
  @IsOptional()
  updatedTo?: string;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  @Type(() => Number)
  @IsOptional()
  minSizeBytes?: number;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  @Type(() => Number)
  @IsOptional()
  maxSizeBytes?: number;

  @IsIn(['name', 'createdAt', 'updatedAt', 'sizeBytes'])
  @IsOptional()
  sortBy?: FileNodeSortField;

  @IsIn(['asc', 'desc'])
  @IsOptional()
  sortDirection?: FileNodeSortDirection;

  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  @IsOptional()
  limit?: number;

  @IsInt()
  @Min(0)
  @Type(() => Number)
  @IsOptional()
  offset?: number;
}

export type FileNodeResponse = {
  id: string;
  workspaceId: string;
  spaceScope: FileNodeSpaceScope;
  parentNodeId: string | null;
  name: string;
  kind: FileNodeKind;
  mimeType: string;
  sizeBytes: number | null;
  objectKey: string | null;
  storagePolicyId?: string | null;
  mountedStoragePolicyId?: string | null;
  checksumAlgorithm: string | null;
  checksumValue: string | null;
  integrityStatus: FileIntegrityStatus;
  lastVerifiedAt: string | null;
  verificationFailureCode: FileIntegrityFailureCode | null;
  owner: string;
  ownerUserId: string | null;
  starred: boolean;
  tags?: FileTagSummary[];
  archivedAt: string | null;
  archivedBy: string | null;
  originalParentNodeId: string | null;
  originalPath: string | null;
  previewCapability: FilePreviewCapability;
  createdAt: string;
  updatedAt: string;
};

export type FileNodeSearchResponse = FileNodeResponse & {
  path: string;
};

export type FileNodeSearchResultResponse = {
  items: FileNodeSearchResponse[];
  limit: number;
  offset: number;
  total: number;
};

export type FileNodeContentResponse = {
  content: string;
  etag: string;
  id: string;
  mimeType: string;
  name: string;
  previewBytes?: number;
  totalBytes?: number | null;
  truncated?: boolean;
  updatedAt: string;
};

export type FileNodeDocumentMetaResponse = {
  etag: string;
  id: string;
  mimeType: string;
  name: string;
  sizeBytes: number | null;
  updatedAt: string;
};

export type PreviewIntentResponse = {
  previewId: string;
  nodeId: string;
  actorUserId: string | null;
  status: FileNodePreviewStatus;
  legacyPreviewStatus: LegacyFileNodePreviewStatus;
  previewType: FileNodePreviewType;
  renderMode: PreviewRenderMode;
  statusUrl: string;
  capability: FilePreviewCapability;
  lifecycle: TransferTaskLifecycle;
  error?: string | null;
};

export type DownloadIntentResponse = {
  downloadId: string;
  nodeId: string;
  filename: string;
  method: 'stream' | 'manifest';
  purpose: DownloadIntentPurpose;
  availableAt: string;
  expiresAt: string;
  downloadUrl: string;
  lifecycle: TransferTaskLifecycle;
};

export type FileVersionResponse = {
  id: string;
  nodeId: string;
  versionNumber: number;
  sizeBytes: number;
  mimeType: string;
  checksumAlgorithm: string | null;
  checksumValue: string | null;
  integrityStatus: FileIntegrityStatus;
  lastVerifiedAt: string | null;
  verificationFailureCode: FileIntegrityFailureCode | null;
  uploadedBy: string;
  remark: string;
  createdAt: string;
};

export type FilePolicyResponse = {
  trashRetentionDays: number;
  versionRetentionCount: number;
  versionRetentionDays: number;
  updatedAt: string;
};

export type BatchFileNodeOperationResponse = {
  failed: Array<{ id: string; message: string }>;
  succeeded: FileNodeResponse[];
  summary: {
    failed: number;
    requested: number;
    succeeded: number;
  };
};

export type BatchDownloadIntentResponse = {
  failed: Array<{ id: string; message: string }>;
  succeeded: DownloadIntentResponse[];
  summary: {
    failed: number;
    requested: number;
    succeeded: number;
  };
};

export type UploadIntentResponse = {
  conflictStrategy: UploadConflictStrategy;
  fileName: string;
  objectKey: string;
  transferId: string;
  uploadMethod:
    | 'presigned-url'
    | 'backend-local'
    | 'chunked'
    | 'object-multipart';
  uploadUrl: string;
  headers: Record<string, string>;
  expiresInSeconds: number;
  expiresAt: string;
  sessionId?: string;
  chunkSizeBytes?: number;
  uploadedBytes?: number;
  uploadedPartIndexes?: number[];
  recoveryMode: UploadRecoveryMode;
  lifecycle: TransferTaskLifecycle;
};

export type UploadRecoveryMode = 'upload' | 'completion-only';

export type UploadSessionStatusResponse = {
  sessionId: string;
  transferId: string;
  workspaceId: string;
  spaceScope: FileNodeSpaceScope;
  parentNodeId: string | null;
  fileName: string;
  requestedFileName: string;
  mimeType: string;
  sizeBytes: number;
  chunkSizeBytes: number;
  uploadedBytes: number;
  uploadedPartIndexes: number[];
  progress: number;
  status: TransferTaskStatus;
  failureCode: TransferTaskLifecycle['errorCode'];
  expiresAt: string | null;
  lifecycle: TransferTaskLifecycle;
  conflictStrategy: UploadConflictStrategy;
  recoveryMode: UploadRecoveryMode;
};

export type UploadPartIntentResponse = {
  expiresAt: string;
  expiresInSeconds: number;
  headers: Record<string, string>;
  partIndex: number;
  sessionId: string;
  uploadUrl: string;
};

export type UploadChunkResponse = {
  sessionId: string;
  partIndex: number;
  uploadedBytes: number;
  uploadedPartIndexes: number[];
  progress: number;
};
