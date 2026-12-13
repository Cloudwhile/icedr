import { isValidEmailAddress } from "@/features/auth/auth-input-validation";
import {
  MAIL_PROVIDER_PRESET_MAP,
  resolveMailPreset,
  resolveMailSecurityMode,
} from "@/extensions/mail/mail-provider-catalog";
import {
  resolveStorageMode,
  resolveStoragePreset,
  STORAGE_PROVIDER_PRESET_MAP,
} from "@/extensions/storage/provider-catalog";
import type {
  MailProviderPreset,
  MailSecurityMode,
  StorageMode,
  StorageProviderPreset,
} from "@/lib/drive-api-types";

export type ConnectionValidation = {
  errorKey: string | null;
  valid: boolean;
};

const rfc1123LabelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function hasAsciiControlChars(value: string) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function hasNonAscii(value: string) {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) > 0x7f) return true;
  }
  return false;
}

export function isValidSmtpHost(rawHost: string) {
  const trimmed = rawHost.trim();
  if (!trimmed || hasAsciiControlChars(trimmed) || /\s/.test(trimmed)) {
    return false;
  }
  if (
    trimmed.includes("://") ||
    trimmed.includes("/") ||
    trimmed.includes("?") ||
    trimmed.includes("#") ||
    trimmed.includes("@") ||
    trimmed.includes("%")
  ) {
    return false;
  }
  const bare =
    trimmed.startsWith("[") && trimmed.endsWith("]")
      ? trimmed.slice(1, -1)
      : trimmed;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(bare)) {
    return bare
      .split(".")
      .every((part) => Number(part) >= 0 && Number(part) <= 255);
  }
  if (bare.includes(":")) {
    return /^[0-9a-f:.]+$/i.test(bare) && bare.includes(":");
  }
  const withoutTrailingDot = bare.replace(/\.$/, "");
  if (
    !withoutTrailingDot ||
    withoutTrailingDot.includes("..") ||
    withoutTrailingDot.length > 253
  ) {
    return false;
  }
  return withoutTrailingDot
    .split(".")
    .every((label) => rfc1123LabelPattern.test(label) || hasNonAscii(label));
}

export function isValidEhloDomain(rawDomain: string) {
  const trimmed = rawDomain.trim().replace(/\.$/, "");
  if (!trimmed) return true;
  if (
    hasAsciiControlChars(trimmed) ||
    /\s/.test(trimmed) ||
    trimmed.includes("://") ||
    trimmed.includes("/") ||
    trimmed.includes("@") ||
    trimmed.includes(":") ||
    trimmed.includes("..") ||
    /^(?:\d{1,3}\.){3}\d{1,3}$/.test(trimmed)
  ) {
    return false;
  }
  const labels = trimmed.split(".");
  if (labels.length < 2 || trimmed.length > 253) return false;
  return (
    labels.every(
      (label) => rfc1123LabelPattern.test(label) || hasNonAscii(label),
    ) && labels[labels.length - 1].length >= 2
  );
}

export type MailStaticWarningKey =
  | "admin.mailWarnCloudflareTls465"
  | "admin.mailWarnFixedUsername"
  | "admin.mailWarnPlaintextInternalOnly"
  | "admin.mailWarnSenderUsernameMismatch";

export function getMailStaticWarnings(input: {
  enabled: boolean;
  fromEmail: string;
  host: string;
  port: number;
  providerPreset?: MailProviderPreset;
  secure?: boolean;
  securityMode?: MailSecurityMode;
  username: string;
}): MailStaticWarningKey[] {
  if (!input.enabled) return [];
  const warnings: MailStaticWarningKey[] = [];
  const securityMode = resolveMailSecurityMode({
    securityMode: input.securityMode,
    secure: input.secure,
  });
  const preset = resolveMailPreset({
    providerPreset: input.providerPreset,
    host: input.host,
  });
  const spec = MAIL_PROVIDER_PRESET_MAP[preset];

  if (securityMode === "none") {
    warnings.push("admin.mailWarnPlaintextInternalOnly");
  }
  if (spec.requiresImplicitTls465 && (securityMode !== "tls" || input.port !== 465)) {
    warnings.push("admin.mailWarnCloudflareTls465");
  }
  const trimmedUsername = input.username.trim();
  if (spec.fixedUsername && trimmedUsername && trimmedUsername !== spec.fixedUsername) {
    warnings.push("admin.mailWarnFixedUsername");
  }
  const normalizedFrom = input.fromEmail.trim().toLowerCase();
  const normalizedUser = trimmedUsername.toLowerCase();
  if (
    !spec.fixedUsername &&
    normalizedFrom &&
    normalizedUser.includes("@") &&
    normalizedFrom !== normalizedUser &&
    spec.strictSenderMatchesUsername
  ) {
    warnings.push("admin.mailWarnSenderUsernameMismatch");
  }
  return warnings;
}

export function validateMailSettingsDraft(
  input: {
    clearPassword?: boolean;
    ehloDomain?: string;
    enabled: boolean;
    envelopeFrom?: string;
    fromEmail: string;
    host: string;
    passwordConfigured: boolean;
    port: number;
    replyTo: string;
    secure?: boolean;
    securityMode?: MailSecurityMode;
    username: string;
  },
  password: string,
): ConnectionValidation {
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
    return invalid("admin.smtpPortInvalid");
  }
  if (!input.enabled) return valid();
  if (!input.host.trim()) return invalid("admin.smtpHostRequired");
  if (!isValidSmtpHost(input.host)) return invalid("admin.smtpHostInvalid");

  const securityMode = resolveMailSecurityMode({
    securityMode: input.securityMode,
    secure: input.secure,
  });
  if (input.port === 465 && securityMode !== "tls") {
    return invalid("admin.smtpTlsPortMismatch");
  }
  if (input.port === 587 && securityMode !== "starttls") {
    return invalid("admin.smtpTlsPortMismatch");
  }
  if (!isValidEmailAddress(input.fromEmail)) {
    return invalid("admin.smtpSenderInvalid");
  }
  if (input.envelopeFrom?.trim() && !isValidEmailAddress(input.envelopeFrom)) {
    return invalid("admin.smtpEnvelopeFromInvalid");
  }
  if (input.replyTo.trim() && !isValidEmailAddress(input.replyTo)) {
    return invalid("admin.smtpReplyToInvalid");
  }
  if (input.ehloDomain?.trim() && !isValidEhloDomain(input.ehloDomain)) {
    return invalid("admin.smtpEhloDomainInvalid");
  }
  const hasUsername = Boolean(input.username.trim());
  const hasEffectivePassword =
    password.length > 0 || (input.passwordConfigured && !input.clearPassword);
  if (securityMode === "none" && (hasUsername || hasEffectivePassword)) {
    return invalid("admin.smtpPlaintextAuthForbidden");
  }
  if (hasUsername && !hasEffectivePassword) {
    return invalid("admin.smtpPasswordRequired");
  }
  if (!hasUsername && hasEffectivePassword) {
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
