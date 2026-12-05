import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export const STORAGE_MIGRATION_MODES = [
  'local-to-object',
  'object-to-local',
  'rebalance-hybrid',
  'policy-to-policy',
] as const;

export type StorageMigrationMode = (typeof STORAGE_MIGRATION_MODES)[number];

export type StorageMigrationTaskStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'canceled';

export type StorageMigrationResultStatus = 'migrated' | 'skipped' | 'failed';

export type StorageMigrationProgress = {
  total: number;
  processed: number;
  migrated: number;
  skipped: number;
  failed: number;
  bytesTransferred: number;
  sourcesDeleted: number;
};

export type StorageMigrationTaskResponse = {
  id: string;
  actorUserId: string | null;
  status: StorageMigrationTaskStatus;
  mode: StorageMigrationMode;
  sourcePolicyId?: string | null;
  targetPolicyId?: string | null;
  workspaceId: string | null;
  deleteSource: boolean;
  dryRun: boolean;
  thresholdBytes: number | null;
  batchSize: number;
  concurrency: number;
  progress: StorageMigrationProgress;
  retryOfTaskId: string | null;
  failureCode: string | null;
  failureMessage: string | null;
  snapshotAt: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type StorageMigrationResultResponse = {
  id: string;
  taskId: string;
  sourceResultId: string | null;
  workspaceId: string;
  nodeId: string | null;
  versionId: string | null;
  targetKey: string;
  sourceObjectKey: string;
  targetObjectKey: string | null;
  status: StorageMigrationResultStatus;
  sizeBytes: number;
  checksumValue: string | null;
  sourceDeleted: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  processedAt: string;
};

export type StorageMigrationTaskListResponse = {
  items: StorageMigrationTaskResponse[];
  limit: number;
  offset: number;
  total: number;
};

export type StorageMigrationResultListResponse = {
  items: StorageMigrationResultResponse[];
  limit: number;
  offset: number;
  total: number;
};

export class CreateStorageMigrationTaskDto {
  @IsIn(STORAGE_MIGRATION_MODES)
  mode!: StorageMigrationMode;

  @IsString()
  @IsOptional()
  sourcePolicyId?: string;

  @IsString()
  @IsOptional()
  targetPolicyId?: string;

  @IsString()
  @IsOptional()
  workspaceId?: string;

  @IsBoolean()
  @IsOptional()
  deleteSource?: boolean;

  @IsBoolean()
  @IsOptional()
  dryRun?: boolean;

  @IsInt()
  @Min(1)
  @Max(200)
  @Type(() => Number)
  @IsOptional()
  batchSize?: number;

  @IsInt()
  @Min(1)
  @Max(6)
  @Type(() => Number)
  @IsOptional()
  concurrency?: number;
}

export class RetryStorageMigrationTaskDto {
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  resultIds?: string[];
}
