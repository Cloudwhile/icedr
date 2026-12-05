import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const STORAGE_POLICY_PROVIDER_TYPES = [
  'local',
  'aws',
  'tencent-cos',
  'aliyun-oss',
  'cloudflare-r2',
  'custom',
] as const;

export type StoragePolicyProviderType =
  (typeof STORAGE_POLICY_PROVIDER_TYPES)[number];

export type StoragePolicyStatus = 'default' | 'active' | 'disabled' | 'draft';

export type StoragePolicyRecord = {
  id: string;
  name: string;
  providerType: StoragePolicyProviderType;
  enabled: boolean;
  isDefault: boolean;
  localSubpath: string;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  quotaBytes: number | null;
  createdAt: string;
  updatedAt: string;
};

export type StoragePolicyResponse = Omit<
  StoragePolicyRecord,
  'secretAccessKey'
> & {
  configured: boolean;
  secretAccessKeyConfigured: boolean;
  status: StoragePolicyStatus;
  fileCount: number;
  usedBytes: number;
  mountCount: number;
  localResolvedPath: string | null;
  physicalAvailableBytes: number | null;
  physicalCapacityBytes: number | null;
};

export type StoragePolicyListSummary = {
  total: number;
  active: number;
  draft: number;
  mounted: number;
  defaultPolicyId: string | null;
};

export type StoragePolicyListResponse = {
  policies: StoragePolicyResponse[];
  summary: StoragePolicyListSummary;
};

export type StoragePolicyTestResponse = {
  ok: true;
  providerType: StoragePolicyProviderType;
  target: string;
  checkedAt: string;
};

export type StorageMountSource = 'folder' | 'ancestor' | 'workspace' | 'global';

export type StorageFolderMountItem = {
  nodeId: string;
  name: string;
  path: string;
  workspaceId: string;
  policyId: string;
  policyName: string;
  providerType: StoragePolicyProviderType;
  policyEnabled: boolean;
  updatedAt: string;
};

export type StorageMountListResponse = {
  workspaceId: string;
  globalDefaultPolicy: Pick<
    StoragePolicyResponse,
    'id' | 'name' | 'providerType' | 'status'
  > | null;
  workspacePolicyId: string | null;
  effectiveWorkspacePolicy: Pick<
    StoragePolicyResponse,
    'id' | 'name' | 'providerType' | 'status'
  > | null;
  folderMounts: StorageFolderMountItem[];
};

export type ResolvedStoragePolicySummary = {
  policyId: string;
  policyName: string;
  providerType: StoragePolicyProviderType;
  source: StorageMountSource;
  mountedNodeId: string | null;
  explicitPolicyId: string | null;
};

export class CreateStoragePolicyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @IsIn(STORAGE_POLICY_PROVIDER_TYPES)
  providerType!: StoragePolicyProviderType;

  @IsBoolean()
  @IsOptional()
  enabled?: boolean;

  @IsBoolean()
  @IsOptional()
  isDefault?: boolean;

  @IsString()
  @MaxLength(160)
  @IsOptional()
  localSubpath?: string;

  @IsString()
  @MaxLength(512)
  @IsOptional()
  endpoint?: string;

  @IsString()
  @MaxLength(64)
  @IsOptional()
  region?: string;

  @IsString()
  @MaxLength(63)
  @IsOptional()
  bucket?: string;

  @IsString()
  @MaxLength(256)
  @IsOptional()
  accessKeyId?: string;

  @IsString()
  @MaxLength(512)
  @IsOptional()
  secretAccessKey?: string;

  @IsBoolean()
  @IsOptional()
  forcePathStyle?: boolean;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  @Type(() => Number)
  @IsOptional()
  quotaBytes?: number | null;
}

export class UpdateStoragePolicyDto {
  @IsString()
  @MaxLength(80)
  @IsOptional()
  name?: string;

  @IsIn(STORAGE_POLICY_PROVIDER_TYPES)
  @IsOptional()
  providerType?: StoragePolicyProviderType;

  @IsBoolean()
  @IsOptional()
  enabled?: boolean;

  @IsBoolean()
  @IsOptional()
  isDefault?: boolean;

  @IsString()
  @MaxLength(160)
  @IsOptional()
  localSubpath?: string;

  @IsString()
  @MaxLength(512)
  @IsOptional()
  endpoint?: string;

  @IsString()
  @MaxLength(64)
  @IsOptional()
  region?: string;

  @IsString()
  @MaxLength(63)
  @IsOptional()
  bucket?: string;

  @IsString()
  @MaxLength(256)
  @IsOptional()
  accessKeyId?: string;

  @IsString()
  @MaxLength(512)
  @IsOptional()
  secretAccessKey?: string;

  @IsBoolean()
  @IsOptional()
  clearSecretAccessKey?: boolean;

  @IsBoolean()
  @IsOptional()
  forcePathStyle?: boolean;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  @Type(() => Number)
  @IsOptional()
  quotaBytes?: number | null;
}

export class ActivateStoragePolicyDto {
  @IsBoolean()
  @IsOptional()
  setAsDefault?: boolean;
}

export class TestStoragePolicyDto extends UpdateStoragePolicyDto {
  @IsString()
  @IsOptional()
  policyId?: string;
}

export class UpdateStorageMountDto {
  @IsString()
  @IsOptional()
  policyId?: string | null;
}
