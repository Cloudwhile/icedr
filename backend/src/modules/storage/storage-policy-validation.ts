import { BadRequestException } from '@nestjs/common';
import { constants as fsConstants } from 'fs';
import { access, statfs } from 'fs/promises';
import { dirname } from 'path';
import { normalizeStorageEndpoint } from './storage-endpoint-policy';
import {
  STORAGE_POLICY_PROVIDER_TYPES,
  type StoragePolicyProviderType,
  type StoragePolicyRecord,
  type UpdateStoragePolicyDto,
} from './storage-policies.dto';
import {
  assertS3ConfigurationRfcCompliant,
  STORAGE_PRESET_CATALOG,
  type StorageProviderPreset,
} from './storage-provider-presets';

export function defaultRegionForProvider(
  providerType: StoragePolicyProviderType,
) {
  if (providerType === 'local') return 'us-east-1';
  return STORAGE_PRESET_CATALOG[providerType].defaultRegion;
}

export function defaultForcePathStyleForProvider(
  providerType: StoragePolicyProviderType,
) {
  if (providerType === 'local') return true;
  return STORAGE_PRESET_CATALOG[providerType].defaultForcePathStyle;
}

export function normalizeLocalPolicySubpath(raw: string) {
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed) return '';
  if (trimmed.includes('\\')) {
    throw new BadRequestException(
      'Local storage subpath must use forward slashes only',
    );
  }
  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (
      !seg ||
      seg === '.' ||
      seg === '..' ||
      seg.startsWith('.') ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(seg)
    ) {
      throw new BadRequestException(
        'Local storage subpath segments may only contain letters, digits, hyphens, and underscores',
      );
    }
  }
  return segments.join('/');
}

export function normalizeStoragePolicyDraft(
  input: Omit<StoragePolicyRecord, 'id' | 'createdAt' | 'updatedAt'>,
): Omit<StoragePolicyRecord, 'id' | 'createdAt' | 'updatedAt'> {
  const name = input.name.trim();
  if (!name) {
    throw new BadRequestException('Storage policy name is required');
  }
  if (
    !(STORAGE_POLICY_PROVIDER_TYPES as readonly string[]).includes(
      input.providerType,
    )
  ) {
    throw new BadRequestException('Storage policy provider type is invalid');
  }
  if (input.providerType === 'local') {
    return {
      name,
      providerType: 'local',
      enabled: input.enabled,
      isDefault: input.isDefault,
      localSubpath: normalizeLocalPolicySubpath(input.localSubpath),
      endpoint: '',
      region: 'us-east-1',
      bucket: '',
      accessKeyId: '',
      secretAccessKey: '',
      forcePathStyle: true,
      quotaBytes: input.quotaBytes,
    };
  }

  const preset = input.providerType;
  const region =
    input.region.trim().toLowerCase() ||
    STORAGE_PRESET_CATALOG[preset].defaultRegion;
  let endpoint = input.endpoint.trim();
  if (!endpoint) {
    const built = STORAGE_PRESET_CATALOG[preset].buildEndpoint(region);
    if (built) endpoint = built;
  }

  return {
    name,
    providerType: input.providerType,
    enabled: input.enabled,
    isDefault: input.isDefault,
    localSubpath: '',
    endpoint: endpoint ? normalizeStorageEndpoint(endpoint) : '',
    region,
    bucket: input.bucket.trim(),
    accessKeyId: input.accessKeyId.trim(),
    secretAccessKey: input.secretAccessKey.trim(),
    forcePathStyle: Boolean(input.forcePathStyle),
    quotaBytes: input.quotaBytes,
  };
}

export function mergeStoragePolicyUpdate(
  current: StoragePolicyRecord,
  dto: UpdateStoragePolicyDto,
): Omit<StoragePolicyRecord, 'id' | 'createdAt' | 'updatedAt'> {
  const providerType = dto.providerType ?? current.providerType;
  const secretAccessKey = dto.clearSecretAccessKey
    ? ''
    : dto.secretAccessKey !== undefined && dto.secretAccessKey !== ''
      ? dto.secretAccessKey
      : current.secretAccessKey;
  return normalizeStoragePolicyDraft({
    name: dto.name ?? current.name,
    providerType,
    enabled: dto.enabled ?? current.enabled,
    isDefault: dto.isDefault ?? current.isDefault,
    localSubpath:
      providerType === 'local'
        ? (dto.localSubpath ?? current.localSubpath)
        : '',
    endpoint:
      providerType === 'local' ? '' : (dto.endpoint ?? current.endpoint),
    region:
      providerType === 'local'
        ? 'us-east-1'
        : (dto.region ??
          current.region ??
          defaultRegionForProvider(providerType)),
    bucket: providerType === 'local' ? '' : (dto.bucket ?? current.bucket),
    accessKeyId:
      providerType === 'local' ? '' : (dto.accessKeyId ?? current.accessKeyId),
    secretAccessKey: providerType === 'local' ? '' : secretAccessKey,
    forcePathStyle:
      dto.forcePathStyle ??
      (dto.providerType && dto.providerType !== current.providerType
        ? defaultForcePathStyleForProvider(providerType)
        : current.forcePathStyle),
    quotaBytes:
      dto.quotaBytes === undefined ? current.quotaBytes : dto.quotaBytes,
  });
}

export function assertObjectPolicyRfcCompliant(
  policy: Omit<StoragePolicyRecord, 'id' | 'createdAt' | 'updatedAt'>,
) {
  try {
    assertS3ConfigurationRfcCompliant({
      bucket: policy.bucket,
      endpoint: policy.endpoint,
      forcePathStyle: policy.forcePathStyle,
      region: policy.region,
      storagePreset: policy.providerType as StorageProviderPreset,
    });
  } catch (error) {
    throw new BadRequestException(
      error instanceof Error
        ? error.message
        : 'Object storage configuration is invalid',
    );
  }
}

export async function probeLocalDirectoryCapacity(targetPath: string) {
  try {
    let current = targetPath;
    while (true) {
      try {
        await access(current, fsConstants.F_OK);
        break;
      } catch {
        const parent = dirname(current);
        if (parent === current) break;
        current = parent;
      }
    }
    const fsStat = await statfs(current);
    const blockSize = Number(fsStat.bsize);
    const totalBlocks = Number(fsStat.blocks);
    const availBlocks = Number(fsStat.bavail);
    if (blockSize > 0 && totalBlocks > 0) {
      return {
        availableBytes: Math.max(0, availBlocks * blockSize),
        capacityBytes: totalBlocks * blockSize,
      };
    }
  } catch {
    // Ignore unsupported filesystem probes
  }
  return { availableBytes: null, capacityBytes: null };
}
