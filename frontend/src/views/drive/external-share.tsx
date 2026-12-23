"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useRouter } from "@/compat/navigation";
import { ExternalSharePageLoading } from "@/components/common/ui/loading-state";
import { ShareSummary } from "@/components/drive/share-summary";
import { ActionButton } from "@/components/ui/action-button";
import { ApiErrorState } from "@/components/ui/app-error-boundary";
import { AppImage } from "@/components/ui/app-image";
import { showAppToast } from "@/components/ui/app-toast-store";
import { LocaleToggle } from "@/components/ui/locale-toggle";
import { useMotionStagger } from "@/components/ui/motion";
import {
  copyTextToClipboard,
  createShareUrl,
  type PreviewIntentResponse,
} from "@/features/file/actions";
import {
  findDriveItem,
  formatFileSize,
  getItemKind,
  palettes,
  sumDriveItemSizes,
  type DriveItem,
  type Locale,
  type Palette,
  type ThemeMode,
} from "@/features/file/model";
import {
  fetchRegisteredShare,
  getRegisteredShareParent,
  getVisibleRegisteredShareItems,
  type RegisteredShare,
} from "@/features/share/registry";
import { useTranslations } from "@/i18n/react";
import {
  DriveApiError,
  getDriveApiErrorMessage,
  resolvePublicSiteName,
  type PublicSiteSettings,
} from "@/lib/drive-api";
import { LocalIcon } from "./drive-primitives";
import { ThemeActions } from "./drive-shell";
import { ShareAuthDialog } from "./external-share-auth-dialog";
import { VisitorShareBrowser } from "./external-share-browser";
import { ExternalShareSidePanel } from "./external-share-side-panel";
import {
  formatShareExpiresLabel,
  getCollectionFromRegisteredShare,
  getPrimaryShareAccessItem,
  mapRegisteredShareItemToDriveItem,
  type ShareCollection,
  type VisitorAccessAction,
} from "./external-share/external-share-policy-utils";
import { SharePreviewDialog } from "./external-share/external-share-preview-dialog";
import { readStoredShareAccessSession } from "./external-share/share-session-store";
import { useExternalShareAuth } from "./external-share/use-external-share-auth";

export function ExternalShareStandalone({
  initialShare,
  locale,
  setThemeMode,
  siteSettings,
  themeMode,
  token,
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
    share: RegisteredShare | null;
    token: string;
  }>(() => ({
    share: initialShare?.token === token ? initialShare : null,
    token: initialShare?.token === token ? token : "",
  }));
  const [loadFailure, setLoadFailure] = useState<unknown>(null);
  const [loadRevision, setLoadRevision] = useState(0);
  const [sourceItems, setSourceItems] = useState<DriveItem[]>(() =>
    initialShare?.token === token
      ? (initialShare.items?.map((item) =>
          mapRegisteredShareItemToDriveItem(item, initialShare),
        ) ?? [])
      : [],
  );

  const previewLoading = resolvedShare.token !== token;
  const registeredShare = previewLoading ? null : resolvedShare.share;
  const collection = useMemo(
    () =>
      registeredShare
        ? getCollectionFromRegisteredShare(registeredShare, sourceItems)
        : null,
    [registeredShare, sourceItems],
  );
  const totalSize = registeredShare?.contentSummary
    ? formatFileSize(registeredShare.contentSummary.totalSizeBytes, locale)
    : collection
      ? formatFileSize(sumDriveItemSizes(collection.rootItems, sourceItems), locale)
      : "--";
  const expiresLabel = formatShareExpiresLabel(registeredShare, t);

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

  const handleTerminalShareError = useCallback(
    (error: unknown) => {
      if (
        error instanceof DriveApiError &&
        (error.code === "SHARE_EXPIRED" || error.code === "SHARE_REVOKED")
      ) {
        setSourceItems([]);
        setLoadFailure(error);
        setResolvedShare({
          share: null,
          token,
        });
        return true;
      }
      return false;
    },
    [token],
  );

  const refreshRegisteredShare = useCallback(
    async (accessSessionId: string) => {
      try {
        const share = await fetchRegisteredShare(token, accessSessionId);
        setSourceItems(
          share?.items?.map((item) =>
            mapRegisteredShareItemToDriveItem(item, share),
          ) ?? [],
        );
        setLoadFailure(share ? null : new Error("SHARE_MISSING"));
        setResolvedShare({
          share: share ?? null,
          token,
        });
        return share;
      } catch (error) {
        if (handleTerminalShareError(error)) {
          return undefined;
        }
        throw error;
      }
    },
    [handleTerminalShareError, token],
  );

  useEffect(() => {
    let cancelled = false;
    if (loadRevision === 0 && initialShare?.token === token) {
      return () => {
        cancelled = true;
      };
    }
    const loadShare = async () => {
      try {
        const storedSession = readStoredShareAccessSession(token);
        const share = await fetchRegisteredShare(token, storedSession?.sessionId);
        if (!cancelled) {
          setSourceItems(
            share?.items?.map((item) =>
              mapRegisteredShareItemToDriveItem(item, share),
            ) ?? [],
          );
          setLoadFailure(share ? null : new Error("SHARE_MISSING"));
          setResolvedShare({
            share: share ?? null,
            token,
          });
        }
      } catch (error) {
        if (!cancelled) {
          setSourceItems([]);
          setLoadFailure(error);
          setResolvedShare({
            share: null,
            token,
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
    setResolvedShare({ share: null, token: "" });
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

  return (
    <div
      className="external-share-root"
      style={{
        background: "transparent",
        color: palette.ink,
        fontSize: "var(--text-ui-base)",
        letterSpacing: "0px",
        minHeight: "100dvh",
      }}
    >
      {previewLoading ? (
        <ExternalSharePageLoading label={t("app.loading")} palette={palette} />
      ) : !registeredShare || !collection ? (
        <ApiErrorState
          fillViewport
          homeLabel={t("notFound.openHome")}
          icon={
            isShareExpiredError
              ? "clock"
              : isShareRevokedError
                ? "link_off"
                : "exclamation"
          }
          message={
            isShareExpiredError
              ? t("share.expiredDescription")
              : isShareRevokedError
                ? t("share.revokedDescription")
                : (loadError ?? t("errors.shareUnavailable"))
          }
          onHome={() => router.push("/")}
          onRetry={
            isShareExpiredError || isShareRevokedError ? undefined : retryLoad
          }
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
      ) : (
        <ExternalSharePreview
          collection={collection}
          expiresLabel={expiresLabel}
          key={token}
          locale={locale}
          onRefreshShare={refreshRegisteredShare}
          onTerminalShareError={handleTerminalShareError}
          palette={palette}
          registeredShare={registeredShare}
          setThemeMode={setThemeMode}
          siteSettings={siteSettings}
          sourceItems={sourceItems}
          themeMode={themeMode}
          totalSize={totalSize}
        />
      )}
    </div>
  );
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
  totalSize,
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
  const [folderId, setFolderId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    intent: PreviewIntentResponse | null;
    item: DriveItem;
  } | null>(null);

  const auth = useExternalShareAuth({
    onOpenPreview: setPreview,
    onRefreshShare,
    onTerminalShareError,
    registeredShare,
    t,
  });

  const visibleItems = getVisibleRegisteredShareItems(
    registeredShare,
    folderId,
    sourceItems,
  );
  const currentFolder = folderId
    ? findDriveItem(folderId, sourceItems)
    : undefined;
  const shareContentCount = registeredShare.contentSummary
    ? registeredShare.contentSummary.fileCount +
      registeredShare.contentSummary.folderCount
    : Math.max(
        0,
        collection.allowedIds.size -
          (collection.dynamicRootId &&
          collection.allowedIds.has(collection.dynamicRootId)
            ? 1
            : 0),
      );

  const primaryAccessItem = getPrimaryShareAccessItem(
    visibleItems,
    sourceItems,
    registeredShare,
  );
  const primaryAccessAction: VisitorAccessAction | null =
    registeredShare.allowDownload
      ? "download"
      : registeredShare.allowPreview
        ? "preview"
        : null;
  const visibleListRef = useMotionStagger<HTMLDivElement>([folderId]);
  const goUp = () =>
    setFolderId(getRegisteredShareParent(registeredShare, folderId, sourceItems));

  const hasCustomLogo = Boolean(siteSettings.authLogoDataUrl);
  const canStartPrimaryAccess = Boolean(
    (primaryAccessItem && primaryAccessAction) || auth.contentLocked,
  );
  const onStartPrimaryAccess =
    primaryAccessItem && primaryAccessAction
      ? () => auth.requestVisitorAction(primaryAccessItem, primaryAccessAction)
      : auth.contentLocked
        ? () =>
            auth.requestVisitorAction(
              null,
              primaryAccessAction ?? "preview",
            )
        : undefined;

  const accessBannerMessage = auth.accessReady
    ? t("share.unlockedHint")
    : auth.identityVerified && auth.remaining > 0
      ? t("share.waiting", { seconds: auth.remaining })
      : !auth.requirements.accessSessionRequired
        ? t("share.ready")
        : auth.requirements.requiresPasscode
          ? t("share.passcodeAccessHint")
          : auth.requirements.requiresAuthenticatedAccount
            ? t("share.accountRequired")
            : t("share.verificationHint");

  const accessBannerButtonLabel = auth.contentLocked
    ? t("share.authenticate")
    : registeredShare.allowDownload
      ? auth.accessReady || !auth.requirements.accessSessionRequired
        ? t("share.openDownload")
        : t("share.downloadAndVerify")
      : auth.accessReady || !auth.requirements.accessSessionRequired
        ? t("share.openPreview")
        : t("share.authenticate");

  const accessBannerIcon = auth.contentLocked
    ? auth.requirements.requiresPasscode
      ? "key"
      : "lock_keyhole"
    : registeredShare.allowDownload
      ? "download"
      : "visible";

  const copyShareUrl = () => {
    const url =
      typeof window !== "undefined"
        ? window.location.href
        : createShareUrl(registeredShare.token);
    void copyTextToClipboard(url)
      .then(() => showAppToast({ title: t("app.copied"), tone: "success" }))
      .catch(() => showAppToast({ title: t("app.copyFailed"), tone: "error" }));
  };

  return (
    <div className="external-share-preview" style={{ minHeight: "100dvh" }}>
      <a className="icedr-skip-link" href="#main-content">
        {t("app.skipToMain")}
      </a>
      <header
        className="icedr-r-padding-inline external-share-topbar"
        style={
          {
            "--r-padding-inline-base": "16px",
            "--r-padding-inline-md": "24px",
            borderBottomWidth: "1px",
            borderColor: palette.hairline,
          } as CSSProperties
        }
      >
        <div className="external-share-brand">
          <span
            className="external-share-brand-logo-frame"
            data-custom-logo={hasCustomLogo ? "true" : undefined}
          >
            <AppImage
              alt=""
              className="external-share-brand-logo"
              height={28}
              src={siteSettings.authLogoDataUrl || "/logo.png"}
              width={28}
            />
          </span>
          <span className="external-share-brand-name icedr-truncate">
            {resolvePublicSiteName(siteSettings.siteName)}
          </span>
        </div>
        <div className="external-share-topbar-actions">
          <span className="external-share-topbar-status">
            <LocalIcon
              name={
                auth.accessReady
                  ? "shield"
                  : auth.requirements.requiresPasscode
                    ? "key"
                    : "lock_keyhole"
              }
              size={16}
            />
            <span>
              {auth.accessReady
                ? t("share.verifiedAccess")
                : auth.identityVerified && auth.remaining > 0
                  ? t("share.waiting", { seconds: auth.remaining })
                  : t("share.title")}
            </span>
          </span>
          <button
            aria-label={t("actions.copyLink")}
            className="external-share-topbar-home"
            onClick={copyShareUrl}
            title={t("actions.copyLink")}
            type="button"
          >
            <LocalIcon name="copy" size={16} />
            <span>{t("actions.copyLink")}</span>
          </button>
          <button
            aria-label={t("share.returnHome")}
            className="external-share-topbar-home"
            onClick={() => router.push("/")}
            type="button"
          >
            <LocalIcon name="house" size={16} />
            <span>{t("share.returnHome")}</span>
          </button>
          <LocaleToggle palette={palette} />
          <ThemeActions
            palette={palette}
            setThemeMode={setThemeMode}
            themeMode={themeMode}
          />
        </div>
      </header>

      <div
        className="icedr-r-padding-inline external-share-content"
        style={
          {
            "--r-padding-inline-base": "12px",
            "--r-padding-inline-md": "24px",
            display: "grid",
            gap: "18px",
            gridTemplateColumns: "1fr",
            maxWidth: "1280px",
            minHeight: "calc(100dvh - 56px)",
            paddingBlock: "26px",
          } as CSSProperties
        }
      >
        <main
          className="external-share-main-column"
          id="main-content"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0px",
            minWidth: "0px",
          }}
          tabIndex={-1}
        >
          <div className="external-share-workbench">
            <ShareSummary
              collection={collection}
              expiresLabel={expiresLabel}
              locked={auth.contentLocked}
              palette={palette}
              totalItems={shareContentCount}
              totalSize={totalSize}
            />
            <section className="external-share-access">
              <div className="external-share-access-copy">
                <p>{accessBannerMessage}</p>
                {auth.accessReady && auth.accessSession ? (
                  <span className="external-share-verified-pill">
                    <LocalIcon name="tick" size={13} />
                    <span>{auth.experience.label}</span>
                  </span>
                ) : null}
              </div>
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

            <VisitorShareBrowser
              activeItemId={auth.accessItem?.id ?? null}
              allowDownload={registeredShare.allowDownload}
              allowPreview={registeredShare.allowPreview}
              collectionTitle={collection.title}
              currentFolder={currentFolder}
              folderId={folderId}
              goUp={goUp}
              locale={locale}
              locked={auth.contentLocked}
              lockedHint={
                auth.requirements.requiresPasscode
                  ? t("share.passcodeAccessHint")
                  : auth.requirements.requiresAuthenticatedAccount
                    ? t("share.accountRequired")
                    : undefined
              }
              onDownloadItem={(item) => auth.requestVisitorAction(item, "download")}
              onOpenFolder={setFolderId}
              onPreviewItem={(item) => auth.requestVisitorAction(item, "preview")}
              onUnlock={onStartPrimaryAccess}
              palette={palette}
              registeredShare={registeredShare}
              sourceItems={sourceItems}
              totalItems={shareContentCount}
              visibleItems={visibleItems}
              visibleListRef={visibleListRef}
            />
          </div>
        </main>

        <ExternalShareSidePanel
          collectionItems={collection.rootItems}
          experience={auth.experience}
          expiresLabel={expiresLabel}
          registeredShare={registeredShare}
          totalItems={shareContentCount}
          totalSize={totalSize}
        />
      </div>

      <ShareAuthDialog
        accessExperience={auth.experience}
        accessItem={auth.accessItem}
        accountConfigured={Boolean(auth.currentUser)}
        action={auth.accessAction}
        allowEmailAuth={!auth.requirements.requiresAuthenticatedAccount}
        authMethod={auth.authMethod}
        busy={auth.authBusy || auth.actionBusy}
        code={auth.code}
        email={auth.email}
        emailStatus={auth.visibleEmailStatus}
        locale={locale}
        onAccountAuth={auth.authenticateAccount}
        onChangeEmail={auth.changeEmail}
        onClose={() => auth.setAuthOpen(false)}
        onCodeChange={(value) => {
          auth.setCode(value);
          auth.setEmailStatus(null);
        }}
        onComplete={auth.completeVisitorAction}
        onContinue={auth.continueToDownload}
        onEmailChange={auth.updateEmail}
        onMethodChange={auth.selectAuthMethod}
        onPasscodeChange={auth.setPasscode}
        onResendCode={auth.sendCode}
        onSendCode={auth.sendCode}
        onVerifyCode={auth.verifyCode}
        onVerifyPasscode={auth.submitPasscode}
        open={auth.authOpen}
        palette={palette}
        passcode={auth.passcode}
        passcodeStatus={auth.passcodeStatus}
        remaining={auth.remaining}
        requiresPasscode={auth.requirements.requiresPasscode}
        sendCooldownSeconds={auth.sendCooldownSeconds}
        sourceItems={sourceItems}
        stage={auth.stage}
        verifyCooldownSeconds={auth.verifyCooldownSeconds}
      />

      <SharePreviewDialog
        accessSessionId={auth.accessSessionId}
        adjacentItems={visibleItems.filter((candidate) => {
          if (getItemKind(candidate) === "folder") return false;
          const member = (registeredShare.items ?? []).find(
            (entry) => entry.id === candidate.id,
          );
          return !member || member.availability === "available";
        })}
        allowDownload={registeredShare.allowDownload}
        locale={locale}
        onClose={() => setPreview(null)}
        onDownloadItem={(target) => auth.requestVisitorAction(target, "download")}
        onNavigate={(target) => setPreview({ intent: null, item: target })}
        open={Boolean(preview)}
        palette={palette}
        preview={preview}
        shareToken={registeredShare.token}
      />

      {auth.feedback ? (
        <div
          aria-live={auth.feedback.tone === "error" ? "assertive" : "polite"}
          className="external-share-feedback"
          data-tone={auth.feedback.tone}
          role={auth.feedback.tone === "error" ? "alert" : "status"}
        >
          <span aria-hidden="true" className="external-share-feedback-icon">
            <LocalIcon
              name={
                auth.feedback.tone === "error"
                  ? "exclamation"
                  : auth.feedback.tone === "success"
                    ? "tick"
                    : "info"
              }
              size={17}
            />
          </span>
          <span className="external-share-feedback-text">
            {auth.feedback.message}
          </span>
        </div>
      ) : null}
    </div>
  );
}
