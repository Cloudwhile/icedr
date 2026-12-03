import { isValidEmailAddress } from "@/features/auth/auth-input-validation";
import {
  resolveStorageMode,
  resolveStoragePreset,
  STORAGE_PROVIDER_PRESET_MAP,
} from "@/extensions/storage/provider-catalog";
import type { StorageMode, StorageProviderPreset } from "@/lib/drive-api-types";

export type ConnectionValidation = {
  errorKey: string | null;
  valid: boolean;
};

export function validateMailSettingsDraft(
  input: {
    clearPassword?: boolean;
    enabled: boolean;
    fromEmail: string;
    host: string;
    passwordConfigured: boolean;
    port: number;
    replyTo: string;
    secure?: boolean;
    username: string;
  },
  password: string,
): ConnectionValidation {
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
    return invalid("admin.smtpPortInvalid");
  }
  if (!input.enabled) return valid();
  if (!input.host.trim()) return invalid("admin.smtpHostRequired");
  if (input.secure !== undefined) {
    if (input.port === 465 && !input.secure) {
      return invalid("admin.smtpTlsPortMismatch");
    }
    if (input.port === 587 && input.secure) {
      return invalid("admin.smtpTlsPortMismatch");
    }
  }
  if (!isValidEmailAddress(input.fromEmail)) {
    return invalid("admin.smtpSenderInvalid");
  }
  if (input.replyTo.trim() && !isValidEmailAddress(input.replyTo)) {
    return invalid("admin.smtpReplyToInvalid");
  }
  const hasUsername = Boolean(input.username.trim());
  const hasEffectivePassword =
    password.length > 0 || (input.passwordConfigured && !input.clearPassword);
  if (hasUsername && !hasEffectivePassword) {
    return invalid("admin.smtpPasswordRequired");
  }
  if (!hasUsername && password.length > 0) {
    return invalid("admin.smtpUsernameRequired");
  }
  return valid();
}

export function validateObjectStorageDraft(input: {
  accessKeyId: string;
  bucket: string;
  clearSecret?: boolean;
  distributedStorageEnabled: boolean;
  endpoint: string;
  forcePathStyle?: boolean;
  hybridObjectThresholdBytes?: number | null;
  region: string;
  secretAccessKeyConfigured: boolean;
  storageMode?: StorageMode;
  storagePreset?: StorageProviderPreset;
}, secret: string): ConnectionValidation {
  const mode = resolveStorageMode({
    distributedStorageEnabled: input.distributedStorageEnabled,
    storageMode: input.storageMode,
  });
  if (mode === "local") return valid();
  if (mode === "hybrid") {
    const threshold = input.hybridObjectThresholdBytes;
    if (
      threshold !== undefined &&
      (threshold === null ||
        !Number.isSafeInteger(threshold) ||
        threshold < 1)
    ) {
      return invalid("admin.storageHybridThresholdInvalid");
    }
  }
  if (!isRfc3986StorageEndpoint(input.endpoint)) {
    return invalid("admin.storageEndpointInvalid");
  }
  const region = input.region.trim();
  if (!region) return invalid("admin.storageRegionRequired");
  if (
    region.length > 63 ||
    !/^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/.test(region)
  ) {
    return invalid("admin.storageRegionInvalid");
  }
  const bucket = input.bucket.trim();
  if (!bucket) return invalid("admin.storageBucketRequired");
  if (!isRfc1123S3BucketName(bucket)) {
    return invalid("admin.storageBucketInvalid");
  }
  const preset = resolveStoragePreset({
    endpoint: input.endpoint,
    storagePreset: input.storagePreset,
  });
  const presetSpec = STORAGE_PROVIDER_PRESET_MAP[preset];
  const parsedEndpoint = new URL(input.endpoint.trim());
  if (
    !input.forcePathStyle &&
    parsedEndpoint.protocol === "https:" &&
    bucket.includes(".")
  ) {
    return invalid("admin.storageBucketNoDotsForHttpsVirtualHost");
  }
  if (
    (preset === "aliyun-oss" ||
      preset === "tencent-cos" ||
      preset === "cloudflare-r2") &&
    bucket.includes(".")
  ) {
    return invalid("admin.storageBucketNoDotsForProvider");
  }
  if (
    input.forcePathStyle &&
    presetSpec.requiresVirtualHostedOnOfficialEndpoint &&
    presetSpec.matchesOfficialHost(parsedEndpoint.hostname)
  ) {
    return invalid("admin.storagePresetRequiresVirtualHost");
  }
  if (!input.accessKeyId.trim()) return invalid("admin.storageAccessKeyRequired");
  const hasEffectiveSecret =
    Boolean(secret.trim()) || (input.secretAccessKeyConfigured && !input.clearSecret);
  if (!hasEffectiveSecret) {
    return invalid("admin.storageSecretRequired");
  }
  return valid();
}

export function isRfc3986StorageEndpoint(value: string) {
  try {
    const url = new URL(value.trim());
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

export function isRfc1123S3BucketName(bucket: string) {
  if (
    bucket.length < 3 ||
    bucket.length > 63 ||
    !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(bucket) ||
    bucket.includes("..") ||
    bucket.includes(".-") ||
    bucket.includes("-.") ||
    /^(?:\d{1,3}\.){3}\d{1,3}$/.test(bucket)
  ) {
    return false;
  }
  if (
    bucket.startsWith("xn--") ||
    bucket.startsWith("sthree-") ||
    bucket.startsWith("amzn-s3-demo-") ||
    bucket.endsWith("-s3alias") ||
    bucket.endsWith("--ol-s3") ||
    bucket.endsWith(".mrap") ||
    bucket.endsWith("--x-s3") ||
    bucket.endsWith("--table-s3")
  ) {
    return false;
  }
  return true;
}

export function isHttpUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function invalid(errorKey: string): ConnectionValidation {
  return { errorKey, valid: false };
}

function valid(): ConnectionValidation {
  return { errorKey: null, valid: true };
}
