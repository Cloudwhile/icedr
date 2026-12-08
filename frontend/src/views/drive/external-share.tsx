"use client";

import {
  AppDialogBody,
  AppDialogHeader,
  AppDialogHeaderBadge,
  AppDialogShell,
  AppDialogTitle,
} from "@/components/ui/app-dialog-shell";
import { useRouter } from "@/compat/navigation";
import { useTimeZone, useTranslations } from "@/i18n/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMotionStagger } from "@/components/ui/motion";
import { showAppToast } from "@/components/ui/app-toast-store";
import { createDownloadPreparationKey, prepareDownload } from "@/components/ui/download-preparation-store";
import { clearStoredAuthToken, getStoredAuthToken } from "@/lib/drive-api-client";
import { ExternalSharePageLoading } from "@/components/common/ui/loading-state";
import { findDriveItem, formatDriveItemModified, formatFileSize, getItemKind, sumDriveItemSizes, palettes, type DriveItem, type Locale, type Palette, type ThemeMode } from "@/features/file/model";
import {
  createSharedDriveItemBlobUrl,
  createSharedDriveItemSourceUrl,
  createSharedPreviewIntent,
  downloadSharedDriveItem,
  fetchPreviewIntentStatus,
  type PreviewIntentResponse,
} from "@/features/file/actions";
import { getPreviewStatusMessageKey } from "@/features/file/preview-status";
import { isValidEmailAddress } from "@/features/auth/auth-input-validation";
import { storeAuthPostLoginRedirect } from "@/features/auth/auth-navigation";
import { canOpenFilePreview } from "@/features/file/open-with";
import { usePreviewLifecycle } from "@/features/file/use-preview-lifecycle";
import { formatShareEmailCooldownMessage, resolveShareEmailAccessError, type ShareEmailAccessAction, type ShareEmailAccessCooldown } from "@/features/share/email-access-errors";
import { createShareAccountAccessSession, createShareAnonymousAccessSession, DriveApiError, fetchCurrentUser, getDriveApiErrorMessage, isAuthExpiredApiError, resolvePublicSiteName, sendShareEmailCode, verifyShareEmailCode, type AuthUser, type PublicSiteSettings, type ShareAccessSession } from "@/lib/drive-api";
import { ThemeActions } from "./drive-shell";
import { ItemIcon, LocalIcon, ToolButton } from "./drive-primitives";
import { collectShareDescendants, fetchRegisteredShare, getRegisteredShareParent, getShareItems, getVisibleRegisteredShareItems, type RegisteredShare, type RegisteredShareItem } from "@/features/share/registry";
import type { ExternalSharePolicy } from "@/features/share/policy";
import { ActionButton } from "@/components/ui/action-button";
import { AppImage } from "@/components/ui/app-image";
import { LocaleToggle } from "@/components/ui/locale-toggle";
import { ApiErrorState } from "@/components/ui/app-error-boundary";
import { ReadOnlyFilePreview } from "@/components/ui/read-only-file-preview";
import { PreviewLifecycleBoundary } from "@/components/ui/preview-lifecycle-boundary";
import { ShareSummary } from "@/components/drive/share-summary";
import { ExternalShareSidePanel } from "./external-share-side-panel";
import { ShareAuthDialog } from "./external-share-auth-dialog";
import { VisitorShareBrowser } from "./external-share-browser";
type ShareMode = "single-file" | "multi-file" | "folder";
type VisitorStage = "choose" | "email" | "code" | "verified" | "waiting" | "download";
type VisitorAccessAction = "download" | "preview";
type AuthMethod = "account" | "email";
type VisitorLevel = "anonymous" | "email" | "ica";
type ExternalShareFeedback = {
  message: string;
  tone: "error" | "info" | "success";
};
type EmailAccessStatus = {
  message: string;
  tone: "error" | "info" | "success";
};
type DriveTranslator = ReturnType<typeof useTranslations>;
type IdentityExperience = {
  hasSpeedLimit: boolean;
  label: string;
  waitSeconds: number;
  speedLabel: string;
  sessionLabel: string;
};
type AccessPolicyExperience = IdentityExperience;
function formatSpeedLimit(speedLimit: {
  value: number;
  unit: "KB/s" | "MB/s" | "KiB/s" | "MiB/s";
} | null, t: DriveTranslator) {
  return speedLimit ? `${speedLimit.value} ${speedLimit.unit}` : t("share.unlimited");
}
function formatPolicyWaitSeconds(policy: ExternalSharePolicy) {
  return policy.waitUnit === "minutes" ? policy.waitValue * 60 : policy.waitValue;
}
function getVisitorLabel(level: VisitorLevel, t: DriveTranslator) {
  if (level === "ica") return t("share.visitor.icaUser");
  if (level === "email") return t("share.visitor.emailVerified");
  return t("share.visitor.anonymous");
}
function getSharePolicyExperience(share: RegisteredShare, level: VisitorLevel, accessSession: ShareAccessSession | null, t: DriveTranslator): AccessPolicyExperience {
  const policyRule = share.downloadPolicy?.rules[level];
  const policyDecision = accessSession?.policyDecision;
  const waitSeconds = policyDecision?.waitSeconds ?? policyRule?.waitSeconds ?? (accessSession ? accessSession.waitSeconds : level === "ica" ? 0 : formatPolicyWaitSeconds(share.policy));
  const speedLimit = policyDecision?.speedLimit ?? policyRule?.speedLimit ?? (accessSession ? accessSession.speedLimit : share.policy.speedValue > 0 ? {
    value: share.policy.speedValue,
    unit: share.policy.speedUnit
  } : null);
  return {
    hasSpeedLimit: Boolean(speedLimit),
    label: getVisitorLabel(level, t),
    waitSeconds,
    speedLabel: formatSpeedLimit(speedLimit, t),
    sessionLabel: formatDownloadLimitLabel(policyDecision?.maxDownloads ?? share.downloadPolicy?.maxDownloads ?? 0, policyDecision?.downloadLimit ?? share.downloadPolicy?.downloadLimit ?? share.policy.downloadLimit, t)
  };
}
function getShareAccessRequired(share: RegisteredShare) {
  return share.downloadPolicy?.requiresAccessSession ?? Boolean(share.policy.allowedDomain || share.policy.downloadLimit || formatPolicyWaitSeconds(share.policy) > 0);
}
function isShareContentLocked(share: RegisteredShare) {
  return getShareAccessRequired(share) && share.items === undefined;
}
function formatDownloadLimitLabel(maxDownloads: number, downloadLimit: string, t: DriveTranslator) {
  if (maxDownloads > 0) return t("share.downloadLimitValue", { count: maxDownloads });
  const trimmed = downloadLimit.trim();
  if (/^\d+$/.test(trimmed)) {
    const numericLimit = Number(trimmed);
    return numericLimit > 0 ? t("share.downloadLimitValue", { count: numericLimit }) : t("share.noDownloadLimit");
  }
  return trimmed || t("share.noDownloadLimit");
}
type ShareCollection = {
  title: string;
  mode: ShareMode;
  owner: string;
  rootItems: DriveItem[];
  allowedIds: Set<string>;
  dynamicRootId: string | null;
};
function getCollectionFromRegisteredShare(record: RegisteredShare, sourceItems: DriveItem[]): ShareCollection | null {
  const {
    allowed,
    rootItems
  } = getShareItems(record, sourceItems);
  if (rootItems.length === 0 && !isShareContentLocked(record)) return null;
  return {
    title: record.title,
    mode: record.mode,
    owner: record.owner,
    rootItems,
    allowedIds: allowed,
    dynamicRootId: record.dynamicRootId
  };
}
function mapRegisteredShareItemToDriveItem(item: RegisteredShareItem, share: RegisteredShare): DriveItem {
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    workspaceId: share.workspaceId,
    parentId: item.parentNodeId,
    owner: share.owner,
    modifiedAt: item.updatedAt ?? share.createdAt,
    mimeType: item.mimeType,
    hasContent: item.hasContent,
    sizeBytes: item.sizeBytes,
    shared: true,
    starred: false,
    archivedAt: item.availability === "archived" ? item.updatedAt ?? share.createdAt : null,
    previewCapability: item.previewCapability,
    colorKey: item.kind === "sheet" ? "success" : item.kind === "image" || item.kind === "video" ? "secure" : item.kind === "archive" ? "tertiary" : "primary"
  };
}
export function ExternalShareStandalone({
  initialShare,
  locale,
  setThemeMode,
  siteSettings,
  themeMode,
  token
}: {
  initialShare?: RegisteredShare;
  locale: Locale;
  setThemeMode: React.Dispatch<React.SetStateAction<ThemeMode>>;
  siteSettings: PublicSiteSettings;
  themeMode: ThemeMode;
  token: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const palette = palettes[themeMode];
  const [resolvedShare, setResolvedShare] = useState<{
    token: string;
    share: RegisteredShare | null;
  }>(() => ({
    token: initialShare?.token === token ? token : "",
    share: initialShare?.token === token ? initialShare : null
  }));
  const [loadFailure, setLoadFailure] = useState<unknown>(null);
  const [loadRevision, setLoadRevision] = useState(0);
  const [sourceItems, setSourceItems] = useState<DriveItem[]>(() => initialShare?.token === token ? initialShare.items?.map(item => mapRegisteredShareItemToDriveItem(item, initialShare)) ?? [] : []);
  const previewLoading = resolvedShare.token !== token;
  const registeredShare = previewLoading ? null : resolvedShare.share;
  const collection = useMemo(() => registeredShare ? getCollectionFromRegisteredShare(registeredShare, sourceItems) : null, [registeredShare, sourceItems]);
  const totalSize = registeredShare?.contentSummary
    ? formatFileSize(registeredShare.contentSummary.totalSizeBytes, locale)
    : collection
      ? formatFileSize(sumDriveItemSizes(collection.rootItems, sourceItems), locale)
      : "--";
  const expiresLabel = registeredShare
    ? registeredShare.policy.expiresValue === 0 && registeredShare.expiresDays === 0
      ? t("share.permanent")
      : registeredShare.policy.expiresValue > 0 && registeredShare.policy.expiresUnit === "hours"
        ? t("share.expiryValue", {
            count: registeredShare.policy.expiresValue,
            unit: t("share.units.hours"),
          })
        : t("share.expiryValue", {
            count: registeredShare.policy.expiresValue > 0 ? registeredShare.policy.expiresValue : registeredShare.expiresDays,
            unit: t("share.units.days"),
          })
    : t("share.unavailable");
  useEffect(() => {
    if (typeof document === "undefined") return;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const created = !meta;
    const previousContent = meta?.getAttribute("content") ?? null;
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "robots";
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", "noindex, nofollow");
    return () => {
      if (!meta) return;
      if (created) {
        meta.remove();
      } else if (previousContent !== null) {
        meta.setAttribute("content", previousContent);
      } else {
        meta.removeAttribute("content");
      }
    };
  }, []);
  const handleTerminalShareError = useCallback((error: unknown) => {
    if (
      error instanceof DriveApiError &&
      (error.code === "SHARE_EXPIRED" || error.code === "SHARE_REVOKED")
    ) {
      setSourceItems([]);
      setLoadFailure(error);
      setResolvedShare({
        token,
        share: null,
      });
      return true;
    }
    return false;
  }, [token]);
  const refreshRegisteredShare = useCallback(async (accessSessionId: string) => {
    try {
      const share = await fetchRegisteredShare(token, accessSessionId);
      setSourceItems(share?.items?.map(item => mapRegisteredShareItemToDriveItem(item, share)) ?? []);
      setLoadFailure(share ? null : new Error("SHARE_MISSING"));
      setResolvedShare({
        token,
        share: share ?? null,
      });
      return share;
    } catch (error) {
      if (handleTerminalShareError(error)) {
        return undefined;
      }
      throw error;
    }
  }, [handleTerminalShareError, token]);
  useEffect(() => {
    let cancelled = false;
    if (
      loadRevision === 0
      && initialShare?.token === token
    ) {
      return () => {
        cancelled = true;
      };
    }
    const loadShare = async () => {
      try {
        const share = await fetchRegisteredShare(token);
        if (!cancelled) {
          setSourceItems(share?.items?.map(item => mapRegisteredShareItemToDriveItem(item, share)) ?? []);
          setLoadFailure(share ? null : new Error("SHARE_MISSING"));
          setResolvedShare({
            token,
            share: share ?? null
          });
        }
      } catch (error) {
        if (!cancelled) {
          setSourceItems([]);
          setLoadFailure(error);
          setResolvedShare({
            token,
            share: null
          });
        }
      }
    };
    void loadShare();
    return () => {
      cancelled = true;
    };
  }, [initialShare?.token, loadRevision, token]);
  const retryLoad = useCallback(() => {
    setLoadFailure(null);
    setResolvedShare({ token: "", share: null });
    setLoadRevision((revision) => revision + 1);
  }, []);
  const loadErrorCode =
    loadFailure instanceof DriveApiError ? (loadFailure.code ?? null) : null;
  const loadError = loadFailure
    ? loadFailure instanceof Error && loadFailure.message === "SHARE_MISSING"
      ? t("errors.shareUnavailable")
      : getDriveApiErrorMessage(loadFailure, t, {
          fallbackKey: "share.unavailable",
          scope: "share",
        })
    : null;
  const isShareExpiredError = loadErrorCode === "SHARE_EXPIRED";
  const isShareRevokedError = loadErrorCode === "SHARE_REVOKED";
  return <div className="external-share-root" style={{
    minHeight: "100dvh",
    background: "transparent",
    color: palette.ink,
    fontSize: "var(--text-ui-base)",
    letterSpacing: "0px"
  }}>
      {previewLoading ? <ExternalSharePageLoading label={t("app.loading")} palette={palette} /> : !registeredShare || !collection ? (
        <ApiErrorState
          fillViewport
          homeLabel={t("notFound.openHome")}
          icon={isShareExpiredError ? "clock" : isShareRevokedError ? "link_off" : "exclamation"}
          message={
            isShareExpiredError
              ? t("share.expiredDescription")
              : isShareRevokedError
                ? t("share.revokedDescription")
                : (loadError ?? t("errors.shareUnavailable"))
          }
          onHome={() => router.push("/")}
          onRetry={isShareExpiredError || isShareRevokedError ? undefined : retryLoad}
          palette={palette}
          retryLabel={t("notFound.reload")}
          title={
            isShareExpiredError
              ? t("share.expiredTitle")
              : isShareRevokedError
                ? t("errors.shareRevoked")
                : t("share.unavailable")
          }
        />
      ) : <ExternalSharePreview key={token} collection={collection} expiresLabel={expiresLabel} locale={locale} onRefreshShare={refreshRegisteredShare} onTerminalShareError={handleTerminalShareError} registeredShare={registeredShare} palette={palette} setThemeMode={setThemeMode} siteSettings={siteSettings} sourceItems={sourceItems} themeMode={themeMode} totalSize={totalSize} />}
    </div>;
}

function ExternalSharePreview({
  collection,
  expiresLabel,
  locale,
  onRefreshShare,
  onTerminalShareError,
  palette,
  registeredShare,
  setThemeMode,
  siteSettings,
  sourceItems,
  themeMode,
  totalSize
}: {
  collection: ShareCollection;
  expiresLabel: string;
  locale: Locale;
  onRefreshShare: (accessSessionId: string) => Promise<RegisteredShare | undefined>;
  onTerminalShareError: (error: unknown) => boolean;
  palette: Palette;
  registeredShare: RegisteredShare;
  setThemeMode: React.Dispatch<React.SetStateAction<ThemeMode>>;
  siteSettings: PublicSiteSettings;
  sourceItems: DriveItem[];
  themeMode: ThemeMode;
  totalSize: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [stage, setStage] = useState<VisitorStage>("choose");
  const [visitorLevel, setVisitorLevel] = useState<VisitorLevel>("anonymous");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [authMethod, setAuthMethod] = useState<AuthMethod>("email");
  const [emailStatus, setEmailStatus] = useState<EmailAccessStatus | null>(null);
  const [emailCooldowns, setEmailCooldowns] = useState<Partial<Record<ShareEmailAccessAction, ShareEmailAccessCooldown>>>({});
  const [remaining, setRemaining] = useState(0);
  const [waitUntilMs, setWaitUntilMs] = useState<number | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [accessItem, setAccessItem] = useState<DriveItem | null>(null);
  const [accessAction, setAccessAction] = useState<VisitorAccessAction>("download");
  const [authOpen, setAuthOpen] = useState(false);
  const [feedback, setFeedback] = useState<ExternalShareFeedback | null>(null);
  const [accessSessionId, setAccessSessionId] = useState<string | null>(null);
  const [accessSession, setAccessSession] = useState<ShareAccessSession | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const actionBusyRef = useRef(false);
  const refreshingAccessSessionId = useRef<string | null>(null);
  const [preview, setPreview] = useState<{
    item: DriveItem;
    intent: PreviewIntentResponse | null;
  } | null>(null);
  const visibleItems = getVisibleRegisteredShareItems(registeredShare, folderId, sourceItems);
  const currentFolder = folderId ? findDriveItem(folderId, sourceItems) : undefined;
  const shareContentCount = registeredShare.contentSummary
    ? registeredShare.contentSummary.fileCount + registeredShare.contentSummary.folderCount
    : Math.max(0, collection.allowedIds.size - (collection.dynamicRootId && collection.allowedIds.has(collection.dynamicRootId) ? 1 : 0));
  const identityVerified = Boolean(accessSessionId) || stage === "verified" || stage === "waiting" || stage === "download";
  const accessReady = identityVerified && remaining <= 0;
  const sendCooldownSeconds = emailCooldowns.send?.remainingSeconds ?? 0;
  const verifyCooldownSeconds = emailCooldowns.verify?.remainingSeconds ?? 0;
  const activeEmailCooldown = stage === "code"
    ? emailCooldowns.verify ?? emailCooldowns.send
    : emailCooldowns.send;
  const visibleEmailStatus: EmailAccessStatus | null = activeEmailCooldown
    ? {
        message: formatShareEmailCooldownMessage(activeEmailCooldown, t),
        tone: "error",
      }
    : emailStatus;
  const accessSessionRequired = getShareAccessRequired(registeredShare);
  const requiresAuthenticatedAccount = Boolean(
    registeredShare.downloadPolicy?.requiresAuthenticatedAccount,
  );
  const requiresEmailVerification =
    !requiresAuthenticatedAccount &&
    (registeredShare.downloadPolicy?.requiresEmailVerification ??
      Boolean(registeredShare.policy.allowedDomain));
  const effectiveVisitorLevel: VisitorLevel = identityVerified
    ? visitorLevel
    : requiresAuthenticatedAccount
      ? "ica"
      : requiresEmailVerification
        ? "email"
        : "anonymous";
  const experience = getSharePolicyExperience(registeredShare, effectiveVisitorLevel, accessSession, t);
  const contentLocked = isShareContentLocked(registeredShare);
  const primaryAccessItem = getPrimaryShareAccessItem(visibleItems, sourceItems, registeredShare);
  const primaryAccessAction: VisitorAccessAction | null = registeredShare.allowDownload ? "download" : registeredShare.allowPreview ? "preview" : null;
  const visibleListRef = useMotionStagger<HTMLDivElement>([folderId]);
  const showVisitorFeedback = useCallback((nextFeedback: ExternalShareFeedback) => {
    setFeedback(nextFeedback);
    if (nextFeedback.tone === "error") {
      showAppToast({
        dedupeKey: `external-share-error:${nextFeedback.message}`,
        duration: 6000,
        title: nextFeedback.message,
        tone: "error",
      });
    }
  }, []);
  const computeRemainingSeconds = (session: ShareAccessSession) => {
    const availableAtMs = Date.parse(session.availableAt);
    if (Number.isFinite(availableAtMs)) {
      return {
        seconds: Math.max(0, Math.ceil((availableAtMs - Date.now()) / 1000)),
        targetMs: availableAtMs,
      };
    }
    const seconds = Math.max(0, Math.ceil(session.waitSeconds));
    return {
      seconds,
      targetMs: Date.now() + seconds * 1000,
    };
  };
  useEffect(() => {
    if (stage !== "waiting") return;
    const targetMs = waitUntilMs ?? Date.now();
    const syncRemaining = () => {
      const nextSeconds = Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
      setRemaining(nextSeconds);
      if (nextSeconds <= 0) {
        setWaitUntilMs(null);
        setStage("download");
      }
    };
    syncRemaining();
    const id = window.setInterval(syncRemaining, 500);
    return () => window.clearInterval(id);
  }, [stage, waitUntilMs]);
  useEffect(() => {
    if (!feedback) return;
    const delayMs = feedback.tone === "error" ? 6500 : 3500;
    const timer = window.setTimeout(() => setFeedback(null), delayMs);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  const hasEmailCooldown = Boolean(emailCooldowns.send || emailCooldowns.verify);
  useEffect(() => {
    if (!hasEmailCooldown) return;
    const timer = window.setInterval(() => {
      setEmailCooldowns((current) => {
        const next: Partial<Record<ShareEmailAccessAction, ShareEmailAccessCooldown>> = {};
        for (const action of ["send", "verify"] as const) {
          const cooldown = current[action];
          if (!cooldown || cooldown.remainingSeconds <= 1) continue;
          next[action] = {
            ...cooldown,
            remainingSeconds: cooldown.remainingSeconds - 1,
          };
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasEmailCooldown]);
  useEffect(() => {
    let cancelled = false;
    void fetchCurrentUser({ auth: "optional" }).then(user => {
      if (!cancelled) setCurrentUser(user);
    }).catch(() => {
      if (!cancelled) setCurrentUser(null);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const resetExpiredAccessSession = useCallback((error: unknown) => {
    if (
      !(error instanceof DriveApiError) ||
      (error.status !== 403 &&
        error.code !== "SHARE_ACCESS_SESSION_INVALID" &&
        error.code !== "SHARE_ACCESS_SESSION_REQUIRED" &&
        error.code !== "SHARE_ACCOUNT_REQUIRED")
    ) {
      return false;
    }
    refreshingAccessSessionId.current = null;
    setAccessSessionId(null);
    setAccessSession(null);
    setVisitorLevel("anonymous");
    setRemaining(0);
    setWaitUntilMs(null);
    const nextAuthMethod: AuthMethod =
      requiresAuthenticatedAccount || currentUser ? "account" : "email";
    setAuthMethod(nextAuthMethod);
    setStage(nextAuthMethod === "account" ? "choose" : "email");
    setAuthOpen(true);
    return true;
  }, [currentUser, requiresAuthenticatedAccount]);
  const refreshShareContent = useCallback(async () => {
    if (!accessSessionId || remaining > 0 || refreshingAccessSessionId.current === accessSessionId) return;
    refreshingAccessSessionId.current = accessSessionId;
    try {
      const refreshedShare = await onRefreshShare(accessSessionId);
      if (!refreshedShare || isShareContentLocked(refreshedShare)) {
        refreshingAccessSessionId.current = null;
        showVisitorFeedback({ message: t("share.unavailable"), tone: "error" });
      }
    } catch (error) {
      refreshingAccessSessionId.current = null;
      resetExpiredAccessSession(error);
      showVisitorFeedback({
        message: getDriveApiErrorMessage(error, t, { fallbackKey: "share.unavailable", scope: "share" }),
        tone: "error",
      });
    }
  }, [accessSessionId, onRefreshShare, remaining, resetExpiredAccessSession, showVisitorFeedback, t]);
  useEffect(() => {
    if (!contentLocked || !accessSessionId || remaining > 0) return;
    const timer = window.setTimeout(() => {
      void refreshShareContent();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [accessSessionId, contentLocked, refreshShareContent, remaining]);
  const sendCode = () => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmailAddress(normalizedEmail) || sendCooldownSeconds > 0) return;
    setAuthBusy(true);
    setEmail(normalizedEmail);
    setCode("");
    setEmailStatus(null);
    void sendShareEmailCode(registeredShare.token, normalizedEmail).then(() => {
      setStage("code");
      setEmailStatus({ message: t("share.codeSent"), tone: "success" });
    }).catch((error) => {
      const result = resolveShareEmailAccessError(error, "send", t);
      if (result.cooldown) {
        setEmailCooldowns((current) => ({ ...current, send: result.cooldown }));
        setEmailStatus(null);
      } else {
        setEmailStatus({ message: result.message, tone: result.tone });
      }
    }).finally(() => setAuthBusy(false));
  };
  const verificationPendingRef = useRef(false);
  const verifyCode = (value = code) => {
    const normalizedEmail = email.trim().toLowerCase();
    if (verificationPendingRef.current || authBusy || !isValidEmailAddress(normalizedEmail) || !/^\d{6}$/.test(value) || verifyCooldownSeconds > 0) return;
    verificationPendingRef.current = true;
    setAuthBusy(true);
    setEmailStatus(null);
    void verifyShareEmailCode(registeredShare.token, normalizedEmail, value).then(session => {
      const waitInfo = computeRemainingSeconds(session);
      setAccessSessionId(session.sessionId);
      setAccessSession(session);
      setVisitorLevel("email");
      setEmailCooldowns({});
      setRemaining(waitInfo.seconds);
      setWaitUntilMs(waitInfo.seconds > 0 ? waitInfo.targetMs : null);
      setStage("verified");
    }).catch((error) => {
      const result = resolveShareEmailAccessError(error, "verify", t);
      if (result.cooldown) {
        setEmailCooldowns((current) => ({ ...current, verify: result.cooldown }));
        setEmailStatus(null);
      } else {
        setEmailStatus({ message: result.message, tone: result.tone });
      }
    }).finally(() => { verificationPendingRef.current = false; setAuthBusy(false); });
  };
  const changeEmail = () => {
    setCode("");
    setEmailStatus(null);
    setStage("email");
  };
  const updateEmail = (value: string) => {
    setEmail(value);
    setCode("");
    setEmailStatus(null);
  };
  const goUp = () => setFolderId(getRegisteredShareParent(registeredShare, folderId, sourceItems));
  const redirectToLogin = () => {
    storeAuthPostLoginRedirect(
      `${window.location.pathname}${window.location.search}${window.location.hash}`,
    );
    router.replace("/login");
  };
  const executeVisitorAction = (
    targetItem: DriveItem | null,
    targetAction: VisitorAccessAction,
    sessionIdOverride: string | null = accessSessionId,
  ) => {
    if (actionBusyRef.current) return;
    if (!targetItem) {
      setAuthOpen(false);
      void refreshShareContent();
      return;
    }
    if (targetAction === "preview" && !canOpenFilePreview(targetItem)) {
      showAppToast({
        dedupeKey: `share-preview-no-artifact-${registeredShare.token}-${targetItem.id}`,
        title: t("preview.noArtifact"),
        tone: "info",
      });
      setAuthOpen(false);
      return;
    }
    const actionPromise = targetAction === "download" ? prepareDownload({
      key: createDownloadPreparationKey(JSON.stringify(["share", registeredShare.token, sessionIdOverride ?? null]), [targetItem.id]),
      label: t("app.preparingDownload", { name: targetItem.name }),
    }, () => downloadSharedDriveItem(registeredShare.token, targetItem, sessionIdOverride ?? undefined))?.then(() => {
      showVisitorFeedback({ message: t("app.downloaded"), tone: "success" });
    }) : createSharedPreviewIntent(registeredShare.token, targetItem.id, sessionIdOverride ?? undefined).then(intent => {
      setPreview({
        item: targetItem,
        intent
      });
    });
    if (!actionPromise) return;
    actionBusyRef.current = true;
    setActionBusy(true);
    void actionPromise
      .then(() => setAuthOpen(false))
      .catch((error) => {
        if (onTerminalShareError(error)) return;
        resetExpiredAccessSession(error);
        showVisitorFeedback({
          message: getDriveApiErrorMessage(error, t, {
            fallbackKey: targetAction === "download" ? "share.downloadFailed" : "preview.loadFailedTitle",
            scope: "share",
          }),
          tone: "error",
        });
      })
      .finally(() => {
        actionBusyRef.current = false;
        setActionBusy(false);
      });
  };
  const requestVisitorAction = (item: DriveItem | null, action: VisitorAccessAction) => {
    if (item && action === "download" && !registeredShare.allowDownload) {
      showVisitorFeedback({ message: t("share.downloadBlocked"), tone: "error" });
      return;
    }
    if (item && action === "preview" && !registeredShare.allowPreview) {
      showAppToast({
        dedupeKey: `share-preview-blocked-${registeredShare.token}-${item.id}`,
        title: t("share.previewBlocked"),
        tone: "info",
      });
      return;
    }
    if (item && action === "preview" && !canOpenFilePreview(item)) {
      showAppToast({
        dedupeKey: `share-preview-no-artifact-${registeredShare.token}-${item.id}`,
        title: t("preview.noArtifact"),
        tone: "info",
      });
      return;
    }
    setAccessItem(item);
    setAccessAction(action);
    if (!accessSessionRequired) {
      setVisitorLevel("anonymous");
      setRemaining(0);
      setWaitUntilMs(null);
      setStage("download");
      executeVisitorAction(item, action, null);
      return;
    }
    if (Boolean(accessSessionId) && remaining <= 0) {
      setStage("download");
      executeVisitorAction(item, action, accessSessionId);
      return;
    }
    if (Boolean(accessSessionId) && remaining > 0) {
      setStage("waiting");
      setAuthOpen(true);
      return;
    }
    if (requiresAuthenticatedAccount) {
      if (!currentUser) {
        setAuthOpen(true);
        setCode("");
        setEmailStatus(null);
        setAuthMethod("account");
        setStage("choose");
        return;
      }
      if (authBusy) return;
      setAuthBusy(true);
      void createShareAccountAccessSession(registeredShare.token)
        .then((session) => {
          const waitInfo = computeRemainingSeconds(session);
          setAccessSessionId(session.sessionId);
          setAccessSession(session);
          setVisitorLevel("ica");
          setRemaining(waitInfo.seconds);
          setWaitUntilMs(waitInfo.seconds > 0 ? waitInfo.targetMs : null);
          if (waitInfo.seconds > 0) {
            setStage("waiting");
            setAuthOpen(true);
          } else {
            setStage("download");
            executeVisitorAction(item, action, session.sessionId);
          }
        })
        .catch((error) => {
          showVisitorFeedback({
            message: getDriveApiErrorMessage(error, t, { fallbackKey: "share.icaUnavailable", scope: "share" }),
            tone: "error",
          });
          setAuthMethod("account");
          setStage("choose");
          setAuthOpen(true);
        })
        .finally(() => setAuthBusy(false));
      return;
    }
    if (!requiresEmailVerification) {
      if (authBusy) return;
      setAuthBusy(true);
      const startSession = currentUser
        ? createShareAccountAccessSession(registeredShare.token)
            .then((session) => ({
              level: "ica" as VisitorLevel,
              session,
            }))
            .catch(() =>
              createShareAnonymousAccessSession(registeredShare.token).then((session) => ({
                level: "anonymous" as VisitorLevel,
                session,
              })),
            )
        : createShareAnonymousAccessSession(registeredShare.token).then((session) => ({
            level: "anonymous" as VisitorLevel,
            session,
          }));
      void startSession
        .then(({ level, session }) => {
          const waitInfo = computeRemainingSeconds(session);
          setAccessSessionId(session.sessionId);
          setAccessSession(session);
          setVisitorLevel(level);
          setRemaining(waitInfo.seconds);
          setWaitUntilMs(waitInfo.seconds > 0 ? waitInfo.targetMs : null);
          if (waitInfo.seconds > 0) {
            setStage("waiting");
            setAuthOpen(true);
          } else {
            setStage("download");
            executeVisitorAction(item, action, session.sessionId);
          }
        })
        .catch((error) => {
          showVisitorFeedback({
            message: getDriveApiErrorMessage(error, t, { fallbackKey: "share.unavailable", scope: "share" }),
            tone: "error",
          });
        })
        .finally(() => setAuthBusy(false));
      return;
    }
    setAuthOpen(true);
    setCode("");
    setEmailStatus(null);
    if (!accessSessionId) setAccessSession(null);
    setRemaining(experience.waitSeconds);
    setWaitUntilMs(null);
    const nextAuthMethod: AuthMethod = currentUser ? "account" : "email";
    setAuthMethod(nextAuthMethod);
    setStage(nextAuthMethod === "account" ? "choose" : "email");
  };
  const authenticateAccount = () => {
    if (!currentUser) {
      redirectToLogin();
      return;
    }
    setAuthBusy(true);
    const requestToken = getStoredAuthToken();
    void createShareAccountAccessSession(registeredShare.token).then(session => {
      if (getStoredAuthToken() !== requestToken) return;
      const waitInfo = computeRemainingSeconds(session);
      setAccessSessionId(session.sessionId);
      setAccessSession(session);
      setVisitorLevel("ica");
      setEmail(currentUser.email);
      setEmailStatus(null);
      setEmailCooldowns({});
      setRemaining(waitInfo.seconds);
      setWaitUntilMs(waitInfo.seconds > 0 ? waitInfo.targetMs : null);
      setStage(waitInfo.seconds > 0 ? "verified" : "download");
    }).catch((error) => {
      if (isAuthExpiredApiError(error)) {
        const currentToken = getStoredAuthToken();
        if (currentToken && currentToken !== requestToken) return;
        clearStoredAuthToken();
        showAppToast({
          dedupeKey: "auth-session-expired",
          title: t("share.sessionExpiredRelogin"),
          tone: "warning",
        });
        redirectToLogin();
        return;
      }
      showVisitorFeedback({
        message: getDriveApiErrorMessage(error, t, { fallbackKey: "share.icaUnavailable", scope: "share" }),
        tone: "error",
      });
    }).finally(() => setAuthBusy(false));
  };
  const selectAuthMethod = (method: AuthMethod) => {
    setAuthMethod(method);
    setCode("");
    setEmailStatus(null);
    setAccessSessionId(null);
    setAccessSession(null);
    setVisitorLevel("anonymous");
    setRemaining(0);
    setWaitUntilMs(null);
    setStage(method === "email" ? "email" : "choose");
  };
  const continueToDownload = () => {
    const currentWait = remaining;
    setRemaining(currentWait);
    if (currentWait > 0) {
      setWaitUntilMs((current) => current ?? Date.now() + currentWait * 1000);
      setStage("waiting");
    } else {
      setWaitUntilMs(null);
      setStage("download");
    }
  };
  const completeVisitorAction = () => {
    executeVisitorAction(accessItem, accessAction, accessSessionId);
  };
  const hasCustomLogo = Boolean(siteSettings.authLogoDataUrl);
  const canStartPrimaryAccess = Boolean((primaryAccessItem && primaryAccessAction) || contentLocked);
  const onStartPrimaryAccess = primaryAccessItem && primaryAccessAction
    ? () => requestVisitorAction(primaryAccessItem, primaryAccessAction)
    : contentLocked
      ? () => requestVisitorAction(null, primaryAccessAction ?? "preview")
      : undefined;
  const accessBannerMessage = accessReady
    ? t("share.unlockedHint")
    : identityVerified && remaining > 0
      ? t("share.waiting", { seconds: remaining })
      : !accessSessionRequired
        ? t("share.ready")
        : requiresAuthenticatedAccount
          ? t("share.accountRequired")
          : t("share.verificationHint");
  const accessBannerButtonLabel = contentLocked
    ? t("share.authenticate")
    : registeredShare.allowDownload
      ? accessReady || !accessSessionRequired ? t("share.openDownload") : t("share.downloadAndVerify")
      : accessReady || !accessSessionRequired ? t("share.openPreview") : t("share.authenticate");
  const accessBannerIcon = contentLocked
    ? "lock_keyhole"
    : registeredShare.allowDownload
      ? "download"
      : "visible";

  return <div className="external-share-preview" style={{
    minHeight: "100dvh"
  }}>
      <a className="icedr-skip-link" href="#main-content">
        {t("app.skipToMain")}
      </a>
      <header className="icedr-r-padding-inline external-share-topbar" style={{
      "--r-padding-inline-base": "16px",
      "--r-padding-inline-md": "24px",
      borderBottomWidth: "1px",
      borderColor: palette.hairline
    } as React.CSSProperties}>
        <div className="external-share-brand">
          <span className="external-share-brand-logo-frame" data-custom-logo={hasCustomLogo ? "true" : undefined}>
            <AppImage
              src={siteSettings.authLogoDataUrl || "/logo.png"}
              alt=""
              height={28}
              width={28}
              className="external-share-brand-logo"
            />
          </span>
          <span className="external-share-brand-name icedr-truncate">{resolvePublicSiteName(siteSettings.siteName)}</span>
        </div>
        <div className="external-share-topbar-actions">
          <span className="external-share-topbar-status">
            <LocalIcon name="lock_keyhole" size={16} />
            <span>{accessReady ? t("share.verifiedAccess") : identityVerified && remaining > 0 ? t("share.waiting", { seconds: remaining }) : t("share.title")}</span>
          </span>
          <button aria-label={t("share.returnHome")} className="external-share-topbar-home" type="button" onClick={() => router.push("/")}>
            <LocalIcon name="house" size={16} />
            <span>{t("share.returnHome")}</span>
          </button>
          <LocaleToggle palette={palette} />
          <ThemeActions palette={palette} setThemeMode={setThemeMode} themeMode={themeMode} />
        </div>
      </header>

      <div className="icedr-r-padding-inline external-share-content" style={{
      display: "grid",
      gridTemplateColumns: "1fr",
      gap: "18px",
      maxWidth: "1280px",
      "--r-padding-inline-base": "12px",
      "--r-padding-inline-md": "24px",
      paddingBlock: "26px",
      minHeight: "calc(100dvh - 56px)"
    } as React.CSSProperties}>
        <main id="main-content" tabIndex={-1} className="external-share-main-column" style={{
        display: "flex",
        flexDirection: "column",
        gap: "0px",
        minWidth: "0px"
      }}>
          <div className="external-share-workbench">
            <ShareSummary collection={collection} expiresLabel={expiresLabel} locked={contentLocked} palette={palette} totalItems={shareContentCount} totalSize={totalSize} />
            <section className="external-share-access">
              <p>{accessBannerMessage}</p>
              <ActionButton
                disabled={!canStartPrimaryAccess}
                icon={<LocalIcon name={accessBannerIcon} size={17} />}
                onClick={onStartPrimaryAccess}
                palette={palette}
                tone="primary"
              >
                {accessBannerButtonLabel}
              </ActionButton>
            </section>

            <VisitorShareBrowser activeItemId={accessItem?.id ?? null} allowDownload={registeredShare.allowDownload} allowPreview={registeredShare.allowPreview} collectionTitle={collection.title} currentFolder={currentFolder} folderId={folderId} goUp={goUp} locale={locale} locked={contentLocked} lockedHint={requiresAuthenticatedAccount ? t("share.accountRequired") : undefined} onDownloadItem={item => requestVisitorAction(item, "download")} onOpenFolder={setFolderId} onPreviewItem={item => requestVisitorAction(item, "preview")} onUnlock={onStartPrimaryAccess} palette={palette} registeredShare={registeredShare} sourceItems={sourceItems} totalItems={shareContentCount} visibleItems={visibleItems} visibleListRef={visibleListRef} />
          </div>
        </main>

        <ExternalShareSidePanel
          collectionItems={collection.rootItems}
          experience={experience}
          expiresLabel={expiresLabel}
          registeredShare={registeredShare}
          totalItems={shareContentCount}
          totalSize={totalSize}
        />
      </div>

      <ShareAuthDialog action={accessAction} accessExperience={experience} accessItem={accessItem} allowEmailAuth={!requiresAuthenticatedAccount} authMethod={authMethod} code={code} email={email} emailStatus={visibleEmailStatus} locale={locale} accountConfigured={Boolean(currentUser)} busy={authBusy || actionBusy} onAccountAuth={authenticateAccount} onChangeEmail={changeEmail} onCodeChange={(value) => { setCode(value); setEmailStatus(null); }} onClose={() => setAuthOpen(false)} onEmailChange={updateEmail} onMethodChange={selectAuthMethod} onResendCode={sendCode} onSendCode={sendCode} onVerifyCode={verifyCode} onContinue={continueToDownload} onComplete={completeVisitorAction} open={authOpen} palette={palette} remaining={remaining} sendCooldownSeconds={sendCooldownSeconds} sourceItems={sourceItems} stage={stage} verifyCooldownSeconds={verifyCooldownSeconds} />
      <SharePreviewDialog
        accessSessionId={accessSessionId}
        adjacentItems={visibleItems.filter((candidate) => {
          if (getItemKind(candidate) === "folder" || !canOpenFilePreview(candidate)) {
            return false;
          }
          const member = (registeredShare.items ?? []).find((entry) => entry.id === candidate.id);
          return !member || member.availability === "available";
        })}
        allowDownload={registeredShare.allowDownload}
        locale={locale}
        onClose={() => setPreview(null)}
        onDownloadItem={(target) => requestVisitorAction(target, "download")}
        onNavigate={(target) => setPreview({ item: target, intent: null })}
        open={Boolean(preview)}
        palette={palette}
        preview={preview}
        shareToken={registeredShare.token}
      />
      {feedback ? <div aria-live={feedback.tone === "error" ? "assertive" : "polite"} className="external-share-feedback" data-tone={feedback.tone} role={feedback.tone === "error" ? "alert" : "status"}>
          <span className="external-share-feedback-icon" aria-hidden="true">
            <LocalIcon name={feedback.tone === "error" ? "exclamation" : feedback.tone === "success" ? "tick" : "info"} size={17} />
          </span>
          <span className="external-share-feedback-text">
            {feedback.message}
          </span>
        </div> : null}
    </div>;
}
function getPrimaryShareAccessItem(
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
  return collectShareDescendants(visibleFolder, sourceItems).find((item) =>
    getItemKind(item) !== "folder" && availableIds.has(item.id)
  ) ?? null;
}

function SharePreviewDialog({
  accessSessionId,
  adjacentItems = [],
  allowDownload,
  locale,
  onClose,
  onDownloadItem,
  onNavigate,
  open,
  palette,
  preview,
  shareToken,
}: {
  accessSessionId: string | null;
  adjacentItems?: DriveItem[];
  allowDownload: boolean;
  locale: Locale;
  onClose: () => void;
  onDownloadItem: (item: DriveItem) => void;
  onNavigate: (item: DriveItem) => void;
  open: boolean;
  palette: Palette;
  preview: {
    item: DriveItem;
    intent: PreviewIntentResponse | null;
  } | null;
  shareToken: string;
}) {
  const t = useTranslations();
  const timeZone = useTimeZone();
  const item = preview?.item ?? null;
  const initialIntent = preview?.intent ?? null;
  const size = item ? formatFileSize(sumDriveItemSizes([item], [item]), locale) : "--";
  const currentIndex = item
    ? adjacentItems.findIndex((candidate) => candidate.id === item.id)
    : -1;
  const previousItem = currentIndex > 0 ? adjacentItems[currentIndex - 1] : null;
  const nextItem =
    currentIndex >= 0 && currentIndex < adjacentItems.length - 1
      ? adjacentItems[currentIndex + 1]
      : null;
  const previewIdentity = open && item ? `${shareToken}:${item.id}` : null;
  const createPreviewLifecycleIntent = useCallback(
    (signal: AbortSignal) => {
      if (!item) return Promise.reject(new Error("Preview item is unavailable"));
      return createSharedPreviewIntent(
        shareToken,
        item.id,
        accessSessionId ?? undefined,
        { signal },
      );
    },
    [accessSessionId, item, shareToken],
  );
  const pollPreviewLifecycleIntent = useCallback(
    (intent: PreviewIntentResponse, signal: AbortSignal) =>
      fetchPreviewIntentStatus(intent, {
        accessSessionId: accessSessionId ?? undefined,
        shared: true,
        signal,
      }),
    [accessSessionId],
  );
  const previewLifecycle = usePreviewLifecycle({
    createIntent: createPreviewLifecycleIntent,
    enabled: Boolean(previewIdentity),
    identity: previewIdentity,
    initialIntent,
    pollIntent: pollPreviewLifecycleIntent,
  });
  const statusLabel = t(
    getPreviewStatusMessageKey(
      previewLifecycle.intent,
      previewLifecycle.intent?.capability ?? item?.previewCapability,
    ),
  );
  const loadBlobUrl = useCallback(
    (
      targetItem: DriveItem,
      options?: { expectedMode?: "pdf" | "default"; signal?: AbortSignal },
    ) =>
      createSharedDriveItemBlobUrl(
        shareToken,
        targetItem,
        accessSessionId ?? undefined,
        options,
      ),
    [accessSessionId, shareToken],
  );
  const loadSourceUrl = useCallback(
    (targetItem: DriveItem, options?: { signal?: AbortSignal }) =>
      createSharedDriveItemSourceUrl(
        shareToken,
        targetItem,
        accessSessionId ?? undefined,
        options,
      ),
    [accessSessionId, shareToken],
  );
  const handleDownload = useMemo(
    () => (allowDownload && item ? () => onDownloadItem(item) : undefined),
    [allowDownload, item, onDownloadItem],
  );

  useEffect(() => {
    if (!open || (!previousItem && !nextItem)) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable
      ) {
        return;
      }
      if (event.key === "ArrowLeft" && previousItem) {
        event.preventDefault();
        onNavigate(previousItem);
      } else if (event.key === "ArrowRight" && nextItem) {
        event.preventDefault();
        onNavigate(nextItem);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [nextItem, onNavigate, open, previousItem]);

  return (
    <AppDialogShell
      className="icedr-external-share-preview-dialog"
      open={open}
      onOpenChange={(nextOpen) => !nextOpen && onClose()}
      palette={palette}
      size="lg"
    >
      <AppDialogHeader>
        <div className="icedr-dialog-heading">
          <AppDialogHeaderBadge tone="accent">
            {item ? (
              <ItemIcon item={item} palette={palette} size={18} />
            ) : (
              <LocalIcon name="visible" size={17} />
            )}
          </AppDialogHeaderBadge>
          <div className="icedr-dialog-heading-copy">
            <AppDialogTitle className="icedr-truncate">
              {item?.name ?? t("preview.title")}
            </AppDialogTitle>
            <span className="icedr-dialog-subtitle icedr-truncate">
              {item
                ? `${formatDriveItemModified(item, locale, timeZone)} · ${size}`
                : statusLabel}
            </span>
          </div>
        </div>
        <div className="icedr-share-preview-header-actions">
          {adjacentItems.length > 1 ? (
            <>
              <ToolButton
                disabled={!previousItem}
                label={t("preview.previous")}
                onClick={() => previousItem && onNavigate(previousItem)}
                palette={palette}
                size="sm"
                visual="quiet"
              >
                <LocalIcon name="arrow_left" size={15} />
              </ToolButton>
              <ToolButton
                disabled={!nextItem}
                label={t("preview.next")}
                onClick={() => nextItem && onNavigate(nextItem)}
                palette={palette}
                size="sm"
                visual="quiet"
              >
                <LocalIcon name="arrow_right" size={15} />
              </ToolButton>
            </>
          ) : null}
          {handleDownload ? (
            <ToolButton
              label={t("actions.download")}
              onClick={handleDownload}
              palette={palette}
              size="sm"
              visual="surface"
            >
              <LocalIcon name="download" size={15} />
            </ToolButton>
          ) : null}
          <ToolButton
            label={t("app.close")}
            palette={palette}
            size="sm"
            visual="quiet"
            onClick={onClose}
          >
            <LocalIcon name="cross" size={16} />
          </ToolButton>
        </div>
      </AppDialogHeader>

      <AppDialogBody>
        <PreviewLifecycleBoundary
          error={previewLifecycle.error}
          intent={previewLifecycle.intent}
          loading={previewLifecycle.loading}
          onDownload={handleDownload}
          onRetry={previewLifecycle.retry}
          palette={palette}
        >
          <ReadOnlyFilePreview
            key={item?.id ?? "empty"}
            item={item}
            loadBlobUrl={loadBlobUrl}
            loadSourceUrl={loadSourceUrl}
            locale={locale}
            onDownload={handleDownload}
            palette={palette}
            statusLabel={statusLabel}
            t={t}
          />
        </PreviewLifecycleBoundary>
      </AppDialogBody>
    </AppDialogShell>
  );
}
