import type { StorageMode, StorageProviderPreset } from "@/lib/drive-api-types";

export const DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES = 10 * 1024 * 1024; // 10 MiB

export type StoragePresetSpec = {
  id: StorageProviderPreset;
  labelKey: string;
  captionKey: string;
  hintKey: string;
  endpointPattern: string;
  defaultRegion: string;
  regionExamples: readonly string[];
  bucketPlaceholder: string;
  defaultForcePathStyle: boolean;
  requiresVirtualHostedOnOfficialEndpoint: boolean;
  buildEndpoint: (region: string) => string;
  matchesOfficialHost: (hostname: string) => boolean;
};

export const STORAGE_PROVIDER_PRESET_LIST: readonly StoragePresetSpec[] = [
  {
    id: "aws",
    labelKey: "admin.s3PresetAws",
    captionKey: "admin.s3PresetAwsCaption",
    hintKey: "admin.s3PresetAwsHint",
    endpointPattern: "s3.<region>.amazonaws.com",
    defaultRegion: "us-east-1",
    regionExamples: [
      "us-east-1",
      "us-west-2",
      "ap-northeast-1",
      "ap-southeast-1",
      "eu-central-1",
      "cn-north-1",
      "cn-northwest-1",
    ],
    bucketPlaceholder: "icedr-drive-assets",
    defaultForcePathStyle: false,
    requiresVirtualHostedOnOfficialEndpoint: false,
    buildEndpoint: (region) => {
      const normalized = normalizeStoragePresetRegion("aws", region);
      const tld = normalized.startsWith("cn-")
        ? "amazonaws.com.cn"
        : "amazonaws.com";
      return `https://s3.${normalized}.${tld}`;
    },
    matchesOfficialHost: (hostname) =>
      /(?:^|\.)amazonaws\.com(?:\.cn)?$/i.test(hostname),
  },
  {
    id: "tencent-cos",
    labelKey: "admin.s3PresetTencentCos",
    captionKey: "admin.s3PresetTencentCosCaption",
    hintKey: "admin.s3PresetTencentCosHint",
    endpointPattern: "cos.<region>.myqcloud.com",
    defaultRegion: "ap-guangzhou",
    regionExamples: [
      "ap-guangzhou",
      "ap-shanghai",
      "ap-beijing",
      "ap-chengdu",
      "ap-nanjing",
      "ap-hongkong",
      "ap-singapore",
    ],
    bucketPlaceholder: "icedr-drive-1250000000",
    defaultForcePathStyle: false,
    requiresVirtualHostedOnOfficialEndpoint: true,
    buildEndpoint: (region) => {
      const normalized = normalizeStoragePresetRegion("tencent-cos", region);
      return `https://cos.${normalized}.myqcloud.com`;
    },
    matchesOfficialHost: (hostname) => /(?:^|\.)myqcloud\.com$/i.test(hostname),
  },
  {
    id: "aliyun-oss",
    labelKey: "admin.s3PresetAliyunOss",
    captionKey: "admin.s3PresetAliyunOssCaption",
    hintKey: "admin.s3PresetAliyunOssHint",
    endpointPattern: "oss-<region>.aliyuncs.com",
    defaultRegion: "cn-hangzhou",
    regionExamples: [
      "cn-hangzhou",
      "cn-shanghai",
      "cn-beijing",
      "cn-shenzhen",
      "cn-chengdu",
      "cn-hongkong",
      "ap-southeast-1",
    ],
    bucketPlaceholder: "icedr-drive-oss",
    defaultForcePathStyle: false,
    requiresVirtualHostedOnOfficialEndpoint: true,
    buildEndpoint: (region) => {
      const normalized = normalizeStoragePresetRegion("aliyun-oss", region).replace(
        /^oss-/,
        "",
      );
      return `https://oss-${normalized}.aliyuncs.com`;
    },
    matchesOfficialHost: (hostname) => /(?:^|\.)aliyuncs\.com$/i.test(hostname),
  },
  {
    id: "cloudflare-r2",
    labelKey: "admin.s3PresetCloudflareR2",
    captionKey: "admin.s3PresetCloudflareR2Caption",
    hintKey: "admin.s3PresetCloudflareR2Hint",
    endpointPattern: "https://<account-id>.r2.cloudflarestorage.com",
    defaultRegion: "auto",
    regionExamples: ["auto", "wnam", "enam", "weur", "eeur", "apac", "oc"],
    bucketPlaceholder: "icedr-drive-r2",
    defaultForcePathStyle: true,
    requiresVirtualHostedOnOfficialEndpoint: false,
    buildEndpoint: () => "",
    matchesOfficialHost: (hostname) =>
      /(?:^|\.)r2\.cloudflarestorage\.com$/i.test(hostname),
  },
  {
    id: "custom",
    labelKey: "admin.s3PresetCustom",
    captionKey: "admin.s3PresetCustomCaption",
    hintKey: "admin.s3PresetCustomHint",
    endpointPattern: "https://s3.example.com",
    defaultRegion: "us-east-1",
    regionExamples: ["us-east-1", "auto"],
    bucketPlaceholder: "icedr-drive",
    defaultForcePathStyle: true,
    requiresVirtualHostedOnOfficialEndpoint: false,
    buildEndpoint: () => "",
    matchesOfficialHost: () => false,
  },
] as const;

export const STORAGE_PROVIDER_PRESET_MAP: Record<
  StorageProviderPreset,
  StoragePresetSpec
> = {
  aws: STORAGE_PROVIDER_PRESET_LIST[0],
  "tencent-cos": STORAGE_PROVIDER_PRESET_LIST[1],
  "aliyun-oss": STORAGE_PROVIDER_PRESET_LIST[2],
  "cloudflare-r2": STORAGE_PROVIDER_PRESET_LIST[3],
  custom: STORAGE_PROVIDER_PRESET_LIST[4],
};

export function resolveStorageMode(input: {
  distributedStorageEnabled?: boolean;
  storageMode?: StorageMode;
  storageProvider?: StorageMode;
}): StorageMode {
  if (
    input.storageMode === "local" ||
    input.storageMode === "object" ||
    input.storageMode === "hybrid"
  ) {
    return input.storageMode;
  }
  if (
    input.storageProvider === "local" ||
    input.storageProvider === "object" ||
    input.storageProvider === "hybrid"
  ) {
    return input.storageProvider;
  }
  return input.distributedStorageEnabled ? "object" : "local";
}

export function detectStoragePresetFromEndpoint(
  endpoint: string,
): StorageProviderPreset {
  const trimmed = endpoint.trim();
  if (!trimmed) return "custom";
  try {
    const hostname = new URL(trimmed).hostname.toLowerCase();
    for (const preset of STORAGE_PROVIDER_PRESET_LIST) {
      if (preset.id !== "custom" && preset.matchesOfficialHost(hostname)) {
        return preset.id;
      }
    }
  } catch {
    return "custom";
  }
  return "custom";
}

export function resolveStoragePreset(input: {
  endpoint?: string;
  storagePreset?: StorageProviderPreset;
}): StorageProviderPreset {
  if (
    input.storagePreset === "aws" ||
    input.storagePreset === "tencent-cos" ||
    input.storagePreset === "aliyun-oss" ||
    input.storagePreset === "cloudflare-r2" ||
    input.storagePreset === "custom"
  ) {
    return input.storagePreset;
  }
  return detectStoragePresetFromEndpoint(input.endpoint ?? "");
}

export function normalizeStoragePresetRegion(
  preset: StorageProviderPreset,
  region: string,
): string {
  const trimmed = region.trim().toLowerCase();
  if (!trimmed) return STORAGE_PROVIDER_PRESET_MAP[preset].defaultRegion;
  if (preset === "aliyun-oss") {
    return trimmed.replace(/^oss-/, "") || "cn-hangzhou";
  }
  return trimmed;
}

export function applyStoragePresetSelection(
  current: {
    endpoint: string;
    forcePathStyle: boolean;
    region: string;
    storagePreset?: StorageProviderPreset;
  },
  nextPreset: StorageProviderPreset,
): {
  endpoint: string;
  forcePathStyle: boolean;
  region: string;
  storagePreset: StorageProviderPreset;
} {
  const previousPreset = resolveStoragePreset(current);
  const previousSpec = STORAGE_PROVIDER_PRESET_MAP[previousPreset];
  const nextSpec = STORAGE_PROVIDER_PRESET_MAP[nextPreset];

  const currentRegion = current.region.trim();
  const currentEndpoint = current.endpoint.trim().replace(/\/+$/, "");
  const previousBuiltEndpoint = previousSpec.buildEndpoint(currentRegion);
  const wasUsingPreviousTemplateEndpoint =
    !currentEndpoint ||
    (Boolean(previousBuiltEndpoint) && currentEndpoint === previousBuiltEndpoint);

  const nextRegion =
    previousPreset === nextPreset && currentRegion
      ? currentRegion
      : nextSpec.defaultRegion;
  const nextBuiltEndpoint = nextSpec.buildEndpoint(nextRegion);

  if (!nextBuiltEndpoint) {
    return {
      endpoint: wasUsingPreviousTemplateEndpoint ? "" : current.endpoint,
      forcePathStyle: nextSpec.defaultForcePathStyle,
      region:
        nextPreset === "custom"
          ? currentRegion || nextSpec.defaultRegion
          : nextRegion,
      storagePreset: nextPreset,
    };
  }

  return {
    endpoint: nextBuiltEndpoint,
    forcePathStyle: nextSpec.defaultForcePathStyle,
    region: nextRegion,
    storagePreset: nextPreset,
  };
}

export type HybridThresholdUnit = "KiB" | "MiB" | "GiB";

const hybridUnitMultipliers: Record<HybridThresholdUnit, number> = {
  KiB: 1024,
  MiB: 1024 * 1024,
  GiB: 1024 * 1024 * 1024,
};

export function splitHybridThresholdBytes(bytes?: number | null): {
  unit: HybridThresholdUnit;
  value: string;
} {
  const safeBytes =
    typeof bytes === "number" && Number.isSafeInteger(bytes) && bytes > 0
      ? bytes
      : DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES;
  if (safeBytes % hybridUnitMultipliers.GiB === 0) {
    return {
      unit: "GiB",
      value: String(safeBytes / hybridUnitMultipliers.GiB),
    };
  }
  if (safeBytes % hybridUnitMultipliers.MiB === 0) {
    return {
      unit: "MiB",
      value: String(safeBytes / hybridUnitMultipliers.MiB),
    };
  }
  if (safeBytes % hybridUnitMultipliers.KiB === 0) {
    return {
      unit: "KiB",
      value: String(safeBytes / hybridUnitMultipliers.KiB),
    };
  }
  const mib = safeBytes / hybridUnitMultipliers.MiB;
  if (mib >= 1) {
    return {
      unit: "MiB",
      value: String(Math.round(mib * 100) / 100),
    };
  }
  return {
    unit: "KiB",
    value: String(Math.max(1, Math.round(safeBytes / hybridUnitMultipliers.KiB))),
  };
}

export function parseHybridThresholdBytes(
  value: string,
  unit: HybridThresholdUnit,
): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  const bytes = Math.round(parsed * hybridUnitMultipliers[unit]);
  if (!Number.isSafeInteger(bytes) || bytes < 1) return null;
  return bytes;
}

export function syncStorageEndpointForRegionChange(
  current: {
    endpoint: string;
    region: string;
    storagePreset?: StorageProviderPreset;
  },
  nextRegion: string,
): { endpoint?: string; region: string } {
  const preset = resolveStoragePreset(current);
  const spec = STORAGE_PROVIDER_PRESET_MAP[preset];
  const previousBuilt = spec.buildEndpoint(current.region);
  if (!previousBuilt) return { region: nextRegion };
  const trimmedEndpoint = current.endpoint.trim().replace(/\/+$/, "");
  if (!trimmedEndpoint || trimmedEndpoint === previousBuilt) {
    const trimmedNext = nextRegion.trim();
    return {
      endpoint: trimmedNext ? spec.buildEndpoint(trimmedNext) : "",
      region: nextRegion,
    };
  }
  return { region: nextRegion };
}
