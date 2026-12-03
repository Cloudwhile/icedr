export type StorageMode = 'local' | 'object' | 'hybrid';

export type StorageProviderPreset =
  | 'aws'
  | 'tencent-cos'
  | 'aliyun-oss'
  | 'cloudflare-r2'
  | 'custom';

export const STORAGE_MODES: readonly StorageMode[] = [
  'local',
  'object',
  'hybrid',
] as const;

export const STORAGE_PROVIDER_PRESETS: readonly StorageProviderPreset[] = [
  'aws',
  'tencent-cos',
  'aliyun-oss',
  'cloudflare-r2',
  'custom',
] as const;

export const DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES = 10 * 1024 * 1024; // 10 MiB

export type StoragePresetDefinition = {
  id: StorageProviderPreset;
  displayName: string;
  defaultRegion: string;
  defaultForcePathStyle: boolean;
  requiresVirtualHostedOnOfficialEndpoint: boolean;
  buildEndpoint: (region: string) => string;
  matchesOfficialHost: (hostname: string) => boolean;
};

export const STORAGE_PRESET_CATALOG: Record<
  StorageProviderPreset,
  StoragePresetDefinition
> = {
  aws: {
    id: 'aws',
    displayName: 'Amazon S3',
    defaultRegion: 'us-east-1',
    defaultForcePathStyle: false,
    requiresVirtualHostedOnOfficialEndpoint: false,
    buildEndpoint: (region) => {
      const normalized = normalizePresetRegion('aws', region);
      const tld = normalized.startsWith('cn-')
        ? 'amazonaws.com.cn'
        : 'amazonaws.com';
      return `https://s3.${normalized}.${tld}`;
    },
    matchesOfficialHost: (hostname) =>
      /(?:^|\.)amazonaws\.com(?:\.cn)?$/i.test(hostname),
  },
  'tencent-cos': {
    id: 'tencent-cos',
    displayName: 'Tencent Cloud COS',
    defaultRegion: 'ap-guangzhou',
    defaultForcePathStyle: false,
    requiresVirtualHostedOnOfficialEndpoint: true,
    buildEndpoint: (region) => {
      const normalized = normalizePresetRegion('tencent-cos', region);
      return `https://cos.${normalized}.myqcloud.com`;
    },
    matchesOfficialHost: (hostname) => /(?:^|\.)myqcloud\.com$/i.test(hostname),
  },
  'aliyun-oss': {
    id: 'aliyun-oss',
    displayName: 'Alibaba Cloud OSS',
    defaultRegion: 'cn-hangzhou',
    defaultForcePathStyle: false,
    requiresVirtualHostedOnOfficialEndpoint: true,
    buildEndpoint: (region) => {
      const normalized = normalizePresetRegion('aliyun-oss', region).replace(
        /^oss-/,
        '',
      );
      return `https://oss-${normalized}.aliyuncs.com`;
    },
    matchesOfficialHost: (hostname) => /(?:^|\.)aliyuncs\.com$/i.test(hostname),
  },
  'cloudflare-r2': {
    id: 'cloudflare-r2',
    displayName: 'Cloudflare R2',
    defaultRegion: 'auto',
    defaultForcePathStyle: true,
    requiresVirtualHostedOnOfficialEndpoint: false,
    buildEndpoint: () => '',
    matchesOfficialHost: (hostname) =>
      /(?:^|\.)r2\.cloudflarestorage\.com$/i.test(hostname),
  },
  custom: {
    id: 'custom',
    displayName: 'Custom S3 / MinIO',
    defaultRegion: 'us-east-1',
    defaultForcePathStyle: true,
    requiresVirtualHostedOnOfficialEndpoint: false,
    buildEndpoint: () => '',
    matchesOfficialHost: () => false,
  },
};

export function normalizeStorageMode(
  value: unknown,
  fallbackDistributed?: boolean,
): StorageMode {
  if (value === 'local' || value === 'object' || value === 'hybrid') {
    return value;
  }
  return fallbackDistributed ? 'object' : 'local';
}

export function normalizeStoragePreset(
  value: unknown,
  endpoint?: string,
): StorageProviderPreset {
  if (
    value === 'aws' ||
    value === 'tencent-cos' ||
    value === 'aliyun-oss' ||
    value === 'cloudflare-r2' ||
    value === 'custom'
  ) {
    return value;
  }
  return detectStoragePresetFromEndpoint(endpoint ?? '');
}

export function detectStoragePresetFromEndpoint(
  endpoint: string,
): StorageProviderPreset {
  const trimmed = endpoint.trim();
  if (!trimmed) return 'custom';
  try {
    const hostname = new URL(trimmed).hostname.toLowerCase();
    if (STORAGE_PRESET_CATALOG.aws.matchesOfficialHost(hostname)) return 'aws';
    if (STORAGE_PRESET_CATALOG['tencent-cos'].matchesOfficialHost(hostname)) {
      return 'tencent-cos';
    }
    if (STORAGE_PRESET_CATALOG['aliyun-oss'].matchesOfficialHost(hostname)) {
      return 'aliyun-oss';
    }
    if (STORAGE_PRESET_CATALOG['cloudflare-r2'].matchesOfficialHost(hostname)) {
      return 'cloudflare-r2';
    }
  } catch {
    return 'custom';
  }
  return 'custom';
}

export function normalizePresetRegion(
  preset: StorageProviderPreset,
  region: string,
): string {
  const trimmed = region.trim().toLowerCase();
  if (!trimmed) return STORAGE_PRESET_CATALOG[preset].defaultRegion;
  if (preset === 'aliyun-oss') {
    return trimmed.replace(/^oss-/, '') || 'cn-hangzhou';
  }
  return trimmed;
}

export function normalizeHybridObjectThresholdBytes(
  value: unknown,
  fallback = DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES,
): number {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = typeof value === 'bigint' ? Number(value) : Number(value);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    parsed > Number.MAX_SAFE_INTEGER
  ) {
    throw new Error(
      'Hybrid storage object threshold must be a positive integer byte count',
    );
  }
  return parsed;
}

/**
 * Validates S3 bucket name, region, and addressing mode against:
 * - RFC 1034 / RFC 1035 / RFC 1123 DNS hostname & label rules
 * - RFC 6125 / RFC 9525 TLS single-label wildcard certificate matching for HTTPS virtual-hosted-style
 * - Cloud provider S3-compatible protocol rules (AWS S3, Tencent Cloud COS, Alibaba Cloud OSS)
 */
export function assertS3ConfigurationRfcCompliant(input: {
  bucket: string;
  endpoint: string;
  forcePathStyle: boolean;
  region: string;
  storagePreset: StorageProviderPreset;
}) {
  const bucket = input.bucket.trim();
  const region = input.region.trim();
  const endpoint = input.endpoint.trim();

  if (
    bucket.length < 3 ||
    bucket.length > 63 ||
    !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(bucket) ||
    bucket.includes('..') ||
    bucket.includes('.-') ||
    bucket.includes('-.') ||
    /^(?:\d{1,3}\.){3}\d{1,3}$/.test(bucket)
  ) {
    throw new Error(
      'Object storage bucket name must be a valid RFC 1123 S3 bucket name (3-63 lowercase letters, digits, hyphens, or dots without adjacent separators or IP format)',
    );
  }

  // RFC 1035 / S3 reserved bucket prefixes & suffixes
  if (
    bucket.startsWith('xn--') ||
    bucket.startsWith('sthree-') ||
    bucket.startsWith('amzn-s3-demo-') ||
    bucket.endsWith('-s3alias') ||
    bucket.endsWith('--ol-s3') ||
    bucket.endsWith('.mrap') ||
    bucket.endsWith('--x-s3') ||
    bucket.endsWith('--table-s3')
  ) {
    throw new Error(
      'Object storage bucket name uses a reserved DNS or S3 prefix/suffix',
    );
  }

  let parsedEndpoint: URL | null = null;
  if (endpoint) {
    try {
      parsedEndpoint = new URL(endpoint);
    } catch {
      throw new Error('Object storage endpoint must be a valid RFC 3986 URL');
    }
  }

  // RFC 6125 / RFC 9525: virtual-hosted-style over HTTPS breaks wildcard TLS matching if bucket contains dots
  if (
    !input.forcePathStyle &&
    parsedEndpoint?.protocol === 'https:' &&
    bucket.includes('.')
  ) {
    throw new Error(
      'Virtual-hosted-style HTTPS buckets must not contain dots (RFC 6125 wildcard TLS certificate matching)',
    );
  }

  if (input.storagePreset === 'aliyun-oss' && bucket.includes('.')) {
    throw new Error(
      'Alibaba Cloud OSS bucket names must contain only lowercase letters, digits, and hyphens',
    );
  }

  if (input.storagePreset === 'tencent-cos' && bucket.includes('.')) {
    throw new Error(
      'Tencent Cloud COS bucket names must contain only lowercase letters, digits, and hyphens (e.g. bucket-1250000000)',
    );
  }

  if (input.storagePreset === 'cloudflare-r2' && bucket.includes('.')) {
    throw new Error(
      'Cloudflare R2 bucket names must contain only lowercase letters, digits, and hyphens',
    );
  }

  const presetDef = STORAGE_PRESET_CATALOG[input.storagePreset];
  if (
    input.forcePathStyle &&
    presetDef.requiresVirtualHostedOnOfficialEndpoint &&
    parsedEndpoint &&
    presetDef.matchesOfficialHost(parsedEndpoint.hostname)
  ) {
    throw new Error(
      `${presetDef.displayName} S3-compatible endpoints require virtual-hosted-style addressing (disable path-style)`,
    );
  }

  if (
    !region ||
    region.length > 63 ||
    !/^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/.test(region)
  ) {
    throw new Error(
      'Object storage region must contain only lowercase letters, digits, and hyphens',
    );
  }
}

export function getStorageProfileProviderLabel(input: {
  storageMode: StorageMode;
  storagePreset: StorageProviderPreset;
}) {
  const objectLabel = STORAGE_PRESET_CATALOG[input.storagePreset].displayName;
  if (input.storageMode === 'local') return 'Local filesystem';
  if (input.storageMode === 'hybrid') {
    return `Hybrid (Local + ${objectLabel})`;
  }
  return objectLabel;
}
