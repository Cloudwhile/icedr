import { getItemKind, type DriveItem } from "@/features/file/model";
import type { ExternalSharePolicy } from "@/features/share/policy";
import {
  collectShareDescendants,
  getShareItems,
  type RegisteredShare,
  type RegisteredShareItem,
} from "@/features/share/registry";
import type { useTranslations } from "@/i18n/react";
import type { ShareAccessSession } from "@/lib/drive-api";

export type ShareMode = "single-file" | "multi-file" | "folder";
export type VisitorStage =
  | "choose"
  | "passcode"
  | "email"
  | "code"
  | "verified"
  | "waiting"
  | "download";
export type VisitorAccessAction = "download" | "preview";
export type ShareAuthMethod = "account" | "email" | "passcode";
export type VisitorLevel = "anonymous" | "passcode" | "email" | "ica";

export type DriveTranslator = ReturnType<typeof useTranslations>;

export type AccessPolicyExperience = {
  bypassPerksAvailable: boolean;
  hasSpeedLimit: boolean;
  label: string;
  sessionLabel: string;
  speedLabel: string;
  waitSeconds: number;
};

export type ShareCollection = {
  allowedIds: Set<string>;
  dynamicRootId: string | null;
  mode: ShareMode;
  owner: string;
  rootItems: DriveItem[];
  title: string;
};

export type ShareAuthRequirements = {
  accessSessionRequired: boolean;
  allowedDomains: string[];
  requiresAuthenticatedAccount: boolean;
  requiresEmailVerification: boolean;
  requiresPasscode: boolean;
};

export function formatSpeedLimit(
  speedLimit: {
    unit: "KB/s" | "MB/s" | "KiB/s" | "MiB/s";
    value: number;
  } | null,
  t: DriveTranslator,
) {
  return speedLimit ? `${speedLimit.value} ${speedLimit.unit}` : t("share.unlimited");
}

export function formatPolicyWaitSeconds(policy: ExternalSharePolicy) {
  return policy.waitUnit === "minutes" ? policy.waitValue * 60 : policy.waitValue;
}

export function getVisitorLabel(level: VisitorLevel, t: DriveTranslator) {
  if (level === "ica") return t("share.visitor.icaUser");
  if (level === "email") return t("share.visitor.emailVerified");
  if (level === "passcode") return t("share.visitor.passcodeVerified");
  return t("share.visitor.anonymous");
}

export function formatDownloadLimitLabel(
  maxDownloads: number,
  downloadLimit: string,
  t: DriveTranslator,
) {
  if (maxDownloads > 0) return t("share.downloadLimitValue", { count: maxDownloads });
  const trimmed = downloadLimit.trim();
  if (/^\d+$/.test(trimmed)) {
    const numericLimit = Number(trimmed);
    return numericLimit > 0
      ? t("share.downloadLimitValue", { count: numericLimit })
      : t("share.noDownloadLimit");
  }
  return trimmed || t("share.noDownloadLimit");
}

export function resolveShareAuthRequirements(
  share: RegisteredShare,
): ShareAuthRequirements {
  const requiresPasscode = Boolean(
    share.downloadPolicy?.requiresPasscode || share.policy.requirePasscode,
  );
  const requiresAuthenticatedAccount = Boolean(
    share.downloadPolicy?.requiresAuthenticatedAccount ||
      share.policy.requiresAuthenticatedAccount,
  );
  const requiresEmailVerification =
    !requiresAuthenticatedAccount &&
    (share.downloadPolicy?.requiresEmailVerification ??
      Boolean(share.policy.requireEmailVerification || share.policy.allowedDomain));
  const accessSessionRequired =
    requiresPasscode ||
    (share.downloadPolicy?.requiresAccessSession ??
      Boolean(
        requiresAuthenticatedAccount ||
          requiresEmailVerification ||
          share.policy.allowedDomain ||
          share.policy.downloadLimit ||
          formatPolicyWaitSeconds(share.policy) > 0,
      ));
  const allowedDomains = share.downloadPolicy?.allowedDomains?.length
    ? share.downloadPolicy.allowedDomains
    : share.policy.allowedDomain
      ? [share.policy.allowedDomain]
      : [];

  return {
    accessSessionRequired,
    allowedDomains,
    requiresAuthenticatedAccount,
    requiresEmailVerification,
    requiresPasscode,
  };
}

export function getShareAccessRequired(share: RegisteredShare) {
  return resolveShareAuthRequirements(share).accessSessionRequired;
}

export function isShareContentLocked(share: RegisteredShare) {
  return getShareAccessRequired(share) && share.items === undefined;
}

export function getSharePolicyExperience(
  share: RegisteredShare,
  level: VisitorLevel,
  accessSession: ShareAccessSession | null,
  t: DriveTranslator,
): AccessPolicyExperience {
  const policyRule =
    share.downloadPolicy?.rules[level] ?? share.downloadPolicy?.rules.anonymous;
  const policyDecision = accessSession?.policyDecision;
  const waitSeconds =
    policyDecision?.waitSeconds ??
    policyRule?.waitSeconds ??
    (accessSession
      ? accessSession.waitSeconds
      : level === "ica"
        ? 0
        : formatPolicyWaitSeconds(share.policy));
  const speedLimit =
    policyDecision?.speedLimit ??
    policyRule?.speedLimit ??
    (accessSession
      ? accessSession.speedLimit
      : share.policy.speedValue > 0
        ? {
            unit: share.policy.speedUnit,
            value: share.policy.speedValue,
          }
        : null);
  const visitorWait =
    share.downloadPolicy?.rules.anonymous.waitSeconds ??
    formatPolicyWaitSeconds(share.policy);
  const visitorSpeed =
    share.downloadPolicy?.rules.anonymous.speedLimit ??
    (share.policy.speedValue > 0
      ? { unit: share.policy.speedUnit, value: share.policy.speedValue }
      : null);

  return {
    bypassPerksAvailable: level !== "ica" && (visitorWait > 0 || Boolean(visitorSpeed)),
    hasSpeedLimit: Boolean(speedLimit),
    label: getVisitorLabel(level, t),
    sessionLabel: formatDownloadLimitLabel(
      policyDecision?.maxDownloads ?? share.downloadPolicy?.maxDownloads ?? 0,
      policyDecision?.downloadLimit ??
        share.downloadPolicy?.downloadLimit ??
        share.policy.downloadLimit,
      t,
    ),
    speedLabel: formatSpeedLimit(speedLimit, t),
    waitSeconds,
  };
}

export function getCollectionFromRegisteredShare(
  record: RegisteredShare,
  sourceItems: DriveItem[],
): ShareCollection | null {
  const { allowed, rootItems } = getShareItems(record, sourceItems);
  if (rootItems.length === 0 && !isShareContentLocked(record)) return null;
  return {
    allowedIds: allowed,
    dynamicRootId: record.dynamicRootId,
    mode: record.mode,
    owner: record.owner,
    rootItems,
    title: record.title,
  };
}

export function mapRegisteredShareItemToDriveItem(
  item: RegisteredShareItem,
  share: RegisteredShare,
): DriveItem {
  return {
    archivedAt:
      item.availability === "archived"
        ? (item.updatedAt ?? share.createdAt)
        : null,
    colorKey:
      item.kind === "sheet"
        ? "success"
        : item.kind === "image" || item.kind === "video"
          ? "secure"
          : item.kind === "archive"
            ? "tertiary"
            : "primary",
    hasContent: item.hasContent,
    id: item.id,
    kind: item.kind,
    mimeType: item.mimeType,
    modifiedAt: item.updatedAt ?? share.createdAt,
    name: item.name,
    owner: share.owner,
    parentId: item.parentNodeId,
    previewCapability: item.previewCapability,
    shared: true,
    sizeBytes: item.sizeBytes,
    starred: false,
    workspaceId: share.workspaceId,
  };
}

export function getPrimaryShareAccessItem(
  visibleItems: DriveItem[],
  sourceItems: DriveItem[],
  registeredShare: RegisteredShare,
) {
  const availableIds = new Set(
    (registeredShare.items ?? [])
      .filter((item) => item.availability === "available")
      .map((item) => item.id),
  );
  const directFile = visibleItems.find(
    (item) => getItemKind(item) !== "folder" && availableIds.has(item.id),
  );
  if (directFile) return directFile;
  const visibleFolder = visibleItems.find((item) => getItemKind(item) === "folder");
  if (!visibleFolder) return null;
  return (
    collectShareDescendants(visibleFolder, sourceItems).find(
      (item) => getItemKind(item) !== "folder" && availableIds.has(item.id),
    ) ?? null
  );
}

export function formatShareExpiresLabel(
  registeredShare: RegisteredShare | null,
  t: DriveTranslator,
) {
  if (!registeredShare) return t("share.unavailable");
  if (
    registeredShare.policy.expiresValue === 0 &&
    registeredShare.expiresDays === 0
  ) {
    return t("share.permanent");
  }
  if (
    registeredShare.policy.expiresValue > 0 &&
    registeredShare.policy.expiresUnit === "hours"
  ) {
    return t("share.expiryValue", {
      count: registeredShare.policy.expiresValue,
      unit: t("share.units.hours"),
    });
  }
  return t("share.expiryValue", {
    count:
      registeredShare.policy.expiresValue > 0
        ? registeredShare.policy.expiresValue
        : registeredShare.expiresDays,
    unit: t("share.units.days"),
  });
}
