import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  STORAGE_MODES,
  STORAGE_PROVIDER_PRESETS,
  type StorageMode,
  type StorageProviderPreset,
} from './storage-provider-presets';

export type StorageSettings = {
  distributedStorageEnabled: boolean;
  storageMode: StorageMode;
  storagePreset: StorageProviderPreset;
  hybridObjectThresholdBytes: number;
  storageProfileExplicit?: boolean;
  quotaBytes: number | null;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  updatedAt: string;
};

export type StorageSettingsResponse = Omit<
  StorageSettings,
  'secretAccessKey'
> & {
  envFallbackFields?: string[];
  physicalAvailableBytes: number | null;
  physicalCapacityBytes: number | null;
  physicalCapacityCheckedAt: string;
  physicalCapacityKnown: boolean;
  physicalCapacityReason: string | null;
  physicalQuotaLimitBytes: number | null;
  storageProvider: StorageMode;
  objectStorageConfigured: boolean;
  secretAccessKeyConfigured: boolean;
  localRoot: string;
};

export type StorageTestResponse = {
  ok: true;
  bucket: string;
  endpoint: string;
  region: string;
  checkedAt: string;
};

export type StoragePlacementBucket = {
  fileCount: number;
  fileBytes: number;
  versionCount: number;
  versionBytes: number;
  totalCount: number;
  totalBytes: number;
};

export type StoragePlacementSummaryResponse = {
  storageMode: StorageMode;
  storagePreset: StorageProviderPreset;
  hybridObjectThresholdBytes: number;
  objectStorageConfigured: boolean;
  local: StoragePlacementBucket;
  object: StoragePlacementBucket;
  activeUploads: {
    local: number;
    multipart: number;
    total: number;
  };
  eligibleForMigration: {
    localToObjectCount: number;
    localToObjectBytes: number;
    objectToLocalCount: number;
    objectToLocalBytes: number;
    rebalanceToObjectCount: number;
    rebalanceToObjectBytes: number;
    rebalanceToLocalCount: number;
    rebalanceToLocalBytes: number;
    rebalanceTotalCount: number;
    rebalanceTotalBytes: number;
  };
  checkedAt: string;
};

export type StorageUsageResponse = {
  workspaceId: string;
  spaceScope: 'workspace' | 'personal';
  activeBytes: number;
  defaultUserQuotaBytes: number | null;
  usedBytes: number;
  fileCount: number;
  folderCount: number;
  quotaBytes: number | null;
  quotaSource: 'defaultUser' | 'policy' | 'unlimited' | 'user' | 'workspace';
  storagePolicyQuotaBytes: number | null;
  trashBytes: number;
  trashFileCount: number;
  usagePercent: number | null;
  versionBytes: number;
  versionCount: number;
  workspacePooledUsedBytes?: number;
  workspaceQuotaBytes?: number | null;
  updatedAt: string;
};

export type StorageUsageBreakdownBucket = {
  bytes: number;
  count: number;
  id: string;
  label: string;
};

export type StorageUsageTrendPoint = {
  bytes: number;
  count: number;
  date: string;
};

export type StorageUsageBreakdownResponse = {
  byDirectory: StorageUsageBreakdownBucket[];
  byPolicy?: StorageUsageBreakdownBucket[];
  byType: StorageUsageBreakdownBucket[];
  byUser: StorageUsageBreakdownBucket[];
  trend: StorageUsageTrendPoint[];
  updatedAt: string;
  workspaceId: string;
};

export class UpdateStorageSettingsDto {
  @IsBoolean()
  @IsOptional()
  distributedStorageEnabled?: boolean;

  @IsIn(STORAGE_MODES)
  @IsOptional()
  storageMode?: StorageMode;

  @IsIn(STORAGE_PROVIDER_PRESETS)
  @IsOptional()
  storagePreset?: StorageProviderPreset;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  @Type(() => Number)
  @IsOptional()
  hybridObjectThresholdBytes?: number;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  @Type(() => Number)
  @IsOptional()
  quotaBytes?: number | null;

  @IsString()
  @IsOptional()
  endpoint?: string;

  @IsString()
  @IsOptional()
  region?: string;

  @IsString()
  @IsOptional()
  bucket?: string;

  @IsString()
  @IsOptional()
  accessKeyId?: string;

  @IsString()
  @IsOptional()
  secretAccessKey?: string;

  @IsBoolean()
  @IsOptional()
  clearSecretAccessKey?: boolean;

  @IsBoolean()
  @IsOptional()
  forcePathStyle?: boolean;

  @IsBoolean()
  @IsOptional()
  confirmOrphanedObjects?: boolean;
}

export class UpdateWorkspaceQuotaDto {
  @IsString()
  workspaceId!: string;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  @Type(() => Number)
  @IsOptional()
  quotaBytes?: number | null;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  @Type(() => Number)
  @IsOptional()
  defaultUserQuotaBytes?: number | null;
}

export class UpdateUserStorageQuotaDto {
  @IsString()
  @IsOptional()
  workspaceId?: string;

  @IsString()
  @IsOptional()
  email?: string;

  @IsString()
  @IsOptional()
  userId?: string;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  @Type(() => Number)
  @IsOptional()
  quotaBytes?: number | null;
}
