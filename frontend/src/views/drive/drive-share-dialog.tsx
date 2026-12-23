"use client";

import type { CSSProperties } from "react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "@/compat/navigation";
import { ActionButton } from "@/components/ui/action-button";
import { AppAlert } from "@/components/ui/app-alert";
import { AppDialogHeaderBadge, AppDialogShell } from "@/components/ui/app-dialog-shell";
import { LoadingSpinner } from "@/components/common/ui/loading-state";
import { useMotionStagger } from "@/components/ui/motion";
import { ShareScopePicker } from "@/components/ui/share-scope-picker";
import { copyTextToClipboard, createShareUrl } from "@/features/file/actions";
import {
  findDriveItem,
  formatFileSize,
  getItemKind,
  sumDriveItemSizes,
  type DriveItem,
  type Locale,
  type LocalIconName,
  type Palette,
  type ThemeMode,
} from "@/features/file/model";
import {
  buildShareMemberScope,
  type FolderShareVisibility,
} from "@/features/share/member-scope";
import {
  collectShareDescendants,
  createRegisteredShare,
  type RegisteredShare,
  type RegisteredShareMode,
  type ShareSelectionInput,
} from "@/features/share/registry";
import { policyFromWorkspaceSettings } from "@/features/share/policy";
import { validateShareExpiryDays } from "@/features/share/expiry-validation";
import { useLocale, useTranslations } from "@/i18n/react";
import type { WorkspaceShareSettings } from "@/lib/drive-api";
import { AnimatedCheckMark, ItemIcon, LocalIcon, StatusPill, ToolButton } from "./drive-primitives";
import "./styles/drive-share-dialog.css";

const buttonTypeAttr = { type: "button" as const };

type ShareCollection = {
  allowedIds: Set<string>;
  dynamicRootId: string | null;
  folderRoot: DriveItem | null;
  isValid: boolean;
  itemCount: number;
  mode: RegisteredShareMode;
  owner: string;
  rootItems: DriveItem[];
  selection: ShareSelectionInput | null;
  title: string;
  totalSizeBytes: number | null;
};

export type DriveShareDialogProps = {
  currentDirectoryItems: DriveItem[];
  currentFolder?: DriveItem;
  onClose: () => void;
  onShareCreated?: (share: RegisteredShare) => void;
  open: boolean;
  palette: Palette;
  policyLoadError?: string | null;
  rootTitle: string;
  selectedItems: DriveItem[];
  sourceItems: DriveItem[];
  themeMode: ThemeMode;
  workspaceId?: string;
  workspaceSettings?: WorkspaceShareSettings | null;
};

export function DriveShareDialog(props: DriveShareDialogProps) {
  if (!props.open) return null;

  return (
    <DriveShareDialogContent
      key={getFolderShareRootId(props) ?? "non-folder"}
      {...props}
    />
  );
}

function DriveShareDialogContent({
  currentDirectoryItems,
  currentFolder,
  onClose,
  onShareCreated,
  palette,
  policyLoadError,
  rootTitle,
  selectedItems,
  sourceItems,
  themeMode,
  workspaceId,
  workspaceSettings,
}: DriveShareDialogProps) {
  const t = useTranslations();
  const router = useRouter();
  const locale = useLocale() as Locale;
  const dialogId = useId();
  const titleId = `${dialogId}-title`;
  const shareScopeErrorId = `${dialogId}-scope-error`;
  const shareExpiryErrorId = `${dialogId}-expiry-error`;
  const [allowDownload, setAllowDownload] = useState(true);
  const [allowPreview, setAllowPreview] = useState(true);
  const [created, setCreated] = useState(false);
  const [createdShareUrl, setCreatedShareUrl] = useState<string | null>(null);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [createFeedback, setCreateFeedback] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [expiryDaysInput, setExpiryDaysInput] = useState<string | null>(null);
  const [permanent, setPermanent] = useState(false);
  const [folderVisibility, setFolderVisibility] =
    useState<FolderShareVisibility>("entire-folder");
  const [remark, setRemark] = useState("");
  const [passcodeEnabled, setPasscodeEnabled] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState("");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const basePolicy = useMemo(() => policyFromWorkspaceSettings(workspaceSettings), [workspaceSettings]);
  const trimmedPasscode = passcodeEnabled ? passcodeInput.trim() : "";
  const passcodeInvalid =
    passcodeEnabled &&
    (trimmedPasscode.length < 4 || trimmedPasscode.length > 64);
  const policy = useMemo(
    () =>
      trimmedPasscode
        ? {
            ...basePolicy,
            passcode: trimmedPasscode,
            requirePasscode: true,
          }
        : basePolicy,
    [basePolicy, trimmedPasscode],
  );
  const maxExpiresDays = workspaceSettings?.maxExpiresDays ?? 30;
  const allowPermanent = Boolean(workspaceSettings?.allowPermanent);
  const isPermanent = allowPermanent && permanent;
  const collection = useMemo(
    () =>
      buildShareCollection({
        currentDirectoryItems,
        currentFolder,
        folderVisibility,
        rootTitle,
        selectedMemberIds,
        selectedItems,
        sourceItems,
      }),
    [
      currentDirectoryItems,
      currentFolder,
      folderVisibility,
      rootTitle,
      selectedItems,
      selectedMemberIds,
      sourceItems,
    ],
  );
  const totalSize = formatFileSize(collection.totalSizeBytes, locale);
  const shareUrl = createdShareUrl ?? (createdToken ? createShareUrl(createdToken) : "");
  const routeShareUrl = createdToken ? `/share/s/${encodeURIComponent(createdToken)}` : "";
  const expiryDays = expiryDaysInput ?? String(policy.expiresValue);
  const expiryValidation = isPermanent
    ? { error: null, value: 0 }
    : validateShareExpiryDays(expiryDays, maxExpiresDays, allowPermanent);
  const expiryError = expiryValidation.error === "over-limit"
    ? t("share.expiryAboveMaximum", { count: maxExpiresDays })
    : expiryValidation.error
      ? t("share.expiryRequired", { count: maxExpiresDays })
      : null;

  const closeShareDialog = useCallback(() => {
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!createFeedback) return;
    const timer = window.setTimeout(() => setCreateFeedback(null), 2600);
    return () => window.clearTimeout(timer);
  }, [createFeedback]);

  const createShare = () => {
    if (
      creating
      || !collection.isValid
      || !collection.selection
      || expiryValidation.value === null
      || passcodeInvalid
    ) return;
    setCreating(true);
    setCreateFeedback(null);
    const record: RegisteredShare = {
      allowDownload,
      allowPreview,
      allowedItemIds: Array.from(collection.allowedIds),
      createdAt: new Date().toISOString(),
      dynamicRootId: collection.dynamicRootId,
      expiresDays: expiryValidation.value,
      mode: collection.mode,
      owner: collection.owner,
      policy,
      remark: remark.trim(),
      rootItemIds: collection.rootItems.map((item) => item.id),
      selection: collection.selection,
      title: collection.title,
      token: "",
      workspaceId,
    };

    void createRegisteredShare(record)
      .then((createdShare) => {
        onShareCreated?.(createdShare);
        setCreatedToken(createdShare.token);
        setCreatedShareUrl(resolveCreatedShareUrl(createdShare.token, createdShare.url));
        setCreated(true);
      })
      .catch(() => setCreateFeedback(t("share.createFailed")))
      .finally(() => setCreating(false));
  };

  return (
    <AppDialogShell
      aria-labelledby={titleId}
      className="drive-share-dialog"
      containerClassName="drive-share-dialog-layer"
      isDismissable={!creating}
      isKeyboardDismissDisabled={creating}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !creating) closeShareDialog();
      }}
      open
      palette={palette}
      style={dialogVariables(palette)}
      themeMode={themeMode}
    >
      <header className="drive-share-dialog-header">
        <AppDialogHeaderBadge tone={created ? "success" : "accent"}>
          <LocalIcon name={created ? "tick" : "share2"} size={17} />
        </AppDialogHeaderBadge>
        <span className="drive-share-dialog-heading-copy">
          <h2 id={titleId} className="drive-share-dialog-title icedr-truncate" style={{ margin: 0 }}>
            {created ? t("share.createdTitle") : t("share.createTitle")}
          </h2>
          <span className="drive-share-dialog-subtitle icedr-truncate">
            {created ? shareUrl : t("share.policyApplied")}
          </span>
        </span>
        <ToolButton
          disabled={creating}
          label={t("app.close")}
          onClick={() => {
            if (!creating) closeShareDialog();
          }}
          palette={palette}
          size="sm"
          visual="quiet"
        >
          <LocalIcon name="cross" size={16} />
        </ToolButton>
      </header>

      {created ? (
        <ShareCreatedPanel
          onCopyBundle={
            trimmedPasscode
              ? () =>
                  void copyShareLink(
                    `${shareUrl}\n${t("share.createdPasscodeLabel")}: ${trimmedPasscode}`,
                    t,
                    setCreateFeedback,
                  )
              : undefined
          }
          passcode={trimmedPasscode || null}
          shareUrl={shareUrl}
        />
      ) : (
        <div className="drive-share-dialog-body">
          <ShareTargetSummary
            collection={collection}
            palette={palette}
            shareItems={collection.itemCount}
            totalSize={totalSize}
          />
          {policyLoadError ? (
            <div className="drive-share-dialog-notice">
              <AppAlert compact tone="danger">
                {policyLoadError}
              </AppAlert>
            </div>
          ) : null}
          <ShareOptions
            allowDownload={allowDownload}
            allowPermanent={allowPermanent}
            allowPreview={allowPreview}
            expiryDays={expiryDays}
            expiryError={expiryError}
            expiryErrorId={shareExpiryErrorId}
            maxDays={maxExpiresDays}
            onGeneratePasscode={() => {
              setPasscodeEnabled(true);
              setPasscodeInput(generateReadablePasscode(6));
            }}
            onToggleDownload={() => setAllowDownload((value) => !value)}
            onTogglePasscode={() => {
              setPasscodeEnabled((curr) => {
                const next = !curr;
                if (next && !passcodeInput.trim()) {
                  setPasscodeInput(generateReadablePasscode(6));
                }
                return next;
              });
            }}
            onTogglePermanent={() => setPermanent((value) => !value)}
            onTogglePreview={() => setAllowPreview((value) => !value)}
            palette={palette}
            passcode={passcodeInput}
            passcodeEnabled={passcodeEnabled}
            passcodeInvalid={passcodeInvalid}
            permanent={isPermanent}
            remark={remark}
            setExpiryDays={setExpiryDaysInput}
            setPasscode={setPasscodeInput}
            setRemark={setRemark}
          />
          {collection.folderRoot ? (
            <section className="drive-share-scope">
              <span className="drive-share-section-label">{t("share.visibleScope")}</span>
              <ShareScopePicker
                hideEntireFolderRootCard
                mode={folderVisibility}
                onModeChange={(nextMode) => {
                  setFolderVisibility(nextMode);
                  if (nextMode === "selected-items") setSelectedMemberIds([]);
                }}
                onSelectedIdsChange={setSelectedMemberIds}
                palette={palette}
                rootFolder={collection.folderRoot}
                selectedIds={selectedMemberIds}
                sourceItems={sourceItems}
                treeAriaDescribedBy={
                  collection.isValid ? undefined : shareScopeErrorId
                }
                treeAriaInvalid={!collection.isValid}
              />
              {!collection.isValid ? (
                <span
                  className="drive-share-scope-error"
                  id={shareScopeErrorId}
                  role="alert"
                >
                  {t("share.selectAtLeastOneItem")}
                </span>
              ) : null}
            </section>
          ) : collection.mode !== "single-file" ? (
            <ShareCollectionList collection={collection} locale={locale} palette={palette} sourceItems={sourceItems} />
          ) : null}
        </div>
      )}

      {createFeedback ? (
        <div className="drive-share-dialog-feedback">
          <StatusPill palette={palette} tone={created ? "accent" : "risk"}>
            {createFeedback}
          </StatusPill>
        </div>
      ) : null}

      <footer className="drive-share-dialog-footer">
        {created ? (
          <>
            <ActionButton
              icon={<LocalIcon name="visible" size={17} />}
              onClick={() => router.push(routeShareUrl)}
              palette={palette}
              tone="surface"
            >
              {t("share.openLink")}
            </ActionButton>
            <ActionButton
              icon={<LocalIcon name="copy" size={17} />}
              onClick={() => void copyShareLink(shareUrl, t, setCreateFeedback)}
              palette={palette}
              tone="primary"
            >
              {t("actions.copyLink")}
            </ActionButton>
          </>
        ) : (
          <>
            <ToolButton
              showLabel
              disabled={creating}
              label={t("share.cancel")}
              onClick={() => {
                if (!creating) closeShareDialog();
              }}
              palette={palette}
              visual="surface"
            />
            <ActionButton
              disabled={creating || !collection.isValid || expiryValidation.value === null || passcodeInvalid}
              icon={creating ? <LoadingSpinner palette={palette} size={14} /> : <LocalIcon name="link" size={17} />}
              onClick={createShare}
              palette={palette}
              tone="primary"
            >
              {creating ? t("share.creating") : t("share.createLink")}
            </ActionButton>
          </>
        )}
      </footer>
    </AppDialogShell>
  );
}

function ShareTargetSummary({
  collection,
  palette,
  shareItems,
  totalSize,
}: {
  collection: ShareCollection;
  palette: Palette;
  shareItems: number;
  totalSize: string;
}) {
  const t = useTranslations();
  const primaryItem = collection.rootItems[0];
  return (
    <section className="drive-share-target">
      <div className="drive-share-target-file">
        {primaryItem && collection.rootItems.length === 1 ? (
          <ItemIcon item={primaryItem} palette={palette} size={28} />
        ) : (
          <LocalIcon name={getShareModeIcon(collection.mode)} size={28} />
        )}
        <span className="drive-share-target-copy">
          <span className="drive-share-target-name icedr-truncate">{collection.title}</span>
          <span className="drive-share-target-meta icedr-truncate">
            {t(`share.mode.${collection.mode}`)} · {totalSize}
            {collection.mode !== "single-file" ? ` · ${t("share.itemCountValue", { count: shareItems })}` : null}
          </span>
        </span>
      </div>
    </section>
  );
}

function ShareOptions({
  allowDownload,
  allowPermanent,
  allowPreview,
  expiryDays,
  expiryError,
  expiryErrorId,
  maxDays,
  onGeneratePasscode,
  onToggleDownload,
  onTogglePasscode,
  onTogglePermanent,
  onTogglePreview,
  palette,
  passcode,
  passcodeEnabled,
  passcodeInvalid,
  permanent,
  remark,
  setExpiryDays,
  setPasscode,
  setRemark,
}: {
  allowDownload: boolean;
  allowPermanent: boolean;
  allowPreview: boolean;
  expiryDays: string;
  expiryError: string | null;
  expiryErrorId: string;
  maxDays: number;
  onGeneratePasscode: () => void;
  onToggleDownload: () => void;
  onTogglePasscode: () => void;
  onTogglePermanent: () => void;
  onTogglePreview: () => void;
  palette: Palette;
  passcode: string;
  passcodeEnabled: boolean;
  passcodeInvalid: boolean;
  permanent: boolean;
  remark: string;
  setExpiryDays: (value: string) => void;
  setPasscode: (value: string) => void;
  setRemark: (value: string) => void;
}) {
  const t = useTranslations();
  return (
    <section className="drive-share-options">
      <span className="drive-share-section-label">{t("share.permissions")}</span>
      <div className="drive-share-option-grid">
        <ShareOptionToggle
          checked={allowPreview}
          icon="visible"
          label={t("share.allowPreview")}
          onToggle={onTogglePreview}
          palette={palette}
        />
        <ShareOptionToggle
          checked={allowDownload}
          icon="download"
          label={t("share.allowDownload")}
          onToggle={onToggleDownload}
          palette={palette}
        />
      </div>

      <div className="drive-share-form-stack">
        <div className="drive-share-field">
          <div className="drive-share-field-head">
            <label htmlFor={`${expiryErrorId}-input`}>{t("share.expiry")}</label>
            {allowPermanent ? (
              <button
                {...buttonTypeAttr}
                aria-pressed={permanent}
                className="drive-share-permanent-chip"
                data-checked={permanent ? "true" : undefined}
                onClick={onTogglePermanent}
              >
                <LocalIcon name="clock" size={14} />
                <span>{t("share.permanentLink")}</span>
              </button>
            ) : null}
          </div>
          {permanent ? (
            <div className="drive-share-permanent-banner">
              <LocalIcon name="tick" size={15} />
              <span>{t("share.permanent")}</span>
            </div>
          ) : (
            <>
              <span className="drive-share-expiry-control">
                <input
                  id={`${expiryErrorId}-input`}
                  aria-describedby={expiryErrorId}
                  aria-invalid={Boolean(expiryError)}
                  className="drive-share-input"
                  inputMode="numeric"
                  max={maxDays}
                  min={1}
                  step={1}
                  type="number"
                  value={expiryDays}
                  onChange={(event) => setExpiryDays(event.target.value)}
                />
                <span className="drive-share-unit">{t("share.units.days")}</span>
              </span>
              <span
                className="drive-share-field-note"
                data-risk={expiryError ? "true" : undefined}
                id={expiryErrorId}
                role={expiryError ? "alert" : undefined}
              >
                {expiryError ?? t("share.maximumAllowed", { count: maxDays })}
              </span>
            </>
          )}
        </div>
        <label className="drive-share-field">
          <span>{t("share.remark")}</span>
          <input
            className="drive-share-note-input"
            maxLength={200}
            onChange={(event) => setRemark(event.target.value)}
            placeholder={t("share.optional")}
            type="text"
            value={remark}
          />
        </label>

        <div className="drive-share-field">
          <div className="drive-share-field-head">
            <label htmlFor={`${expiryErrorId}-passcode`}>
              {t("share.passcodeProtection")}
            </label>
            <button
              {...buttonTypeAttr}
              aria-pressed={passcodeEnabled}
              className="drive-share-permanent-chip"
              data-checked={passcodeEnabled ? "true" : undefined}
              onClick={onTogglePasscode}
            >
              <LocalIcon name="key" size={14} />
              <span>{t("share.authScheme.passcode")}</span>
            </button>
          </div>
          {passcodeEnabled ? (
            <>
              <div className="drive-share-passcode-row">
                <input
                  aria-invalid={passcodeInvalid}
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="drive-share-note-input"
                  id={`${expiryErrorId}-passcode`}
                  maxLength={64}
                  onChange={(event) => setPasscode(event.target.value)}
                  placeholder={t("share.passcodePlaceholder")}
                  spellCheck={false}
                  type="text"
                  value={passcode}
                />
                <button
                  {...buttonTypeAttr}
                  className="drive-share-permanent-chip"
                  onClick={onGeneratePasscode}
                >
                  <LocalIcon name="refresh" size={13} />
                  <span>{t("share.generatePasscode")}</span>
                </button>
              </div>
              {passcodeInvalid ? (
                <span className="drive-share-field-note" data-risk="true" role="alert">
                  {t("share.passcodeLengthError")}
                </span>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function ShareCollectionList({
  collection,
  locale,
  palette,
  sourceItems,
}: {
  collection: ShareCollection;
  locale: Locale;
  palette: Palette;
  sourceItems: DriveItem[];
}) {
  const t = useTranslations();
  const listRef = useMotionStagger<HTMLDivElement>([collection.mode]);
  const visibleItems = collection.rootItems.slice(0, 4);
  const extraCount = collection.rootItems.length - visibleItems.length;
  return (
    <section className="drive-share-collection">
      <div className="drive-share-collection-head">
        <span className="drive-share-section-label">{t("share.collection")}</span>
        <StatusPill palette={palette}>{t("share.itemCountValue", { count: collection.itemCount })}</StatusPill>
      </div>
      <div ref={listRef} className="drive-share-collection-list">
        {visibleItems.map((item) => (
          <div key={item.id} className="drive-share-collection-row" data-motion-row>
            <ItemIcon item={item} palette={palette} size={20} />
            <span className="drive-share-collection-copy">
              <span className="icedr-truncate">{item.name}</span>
              <span>{t(`files.kind.${getItemKind(item)}`)}</span>
            </span>
            <span className="drive-share-collection-size">{formatFileSize(sumDriveItemSizes([item], sourceItems), locale)}</span>
          </div>
        ))}
        {extraCount > 0 ? (
          <div className="drive-share-collection-more">
            {t("share.viewAllItems", { count: collection.rootItems.length })}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ShareCreatedPanel({
  onCopyBundle,
  passcode,
  shareUrl,
}: {
  onCopyBundle?: () => void;
  passcode?: string | null;
  shareUrl: string;
}) {
  const t = useTranslations();
  return (
    <div className="drive-share-dialog-body drive-share-dialog-created">
      <div className="drive-share-created-mark" aria-hidden="true">
        <AnimatedCheckMark size={24} />
      </div>
      <div className="drive-share-created-copy">
        <span>{t("share.createdTitle")}</span>
        <span>{t("share.createdSubtitle")}</span>
      </div>
      <div className="drive-share-link-field">
        <span className="icedr-truncate">{shareUrl}</span>
      </div>
      {passcode ? (
        <div className="drive-share-created-passcode">
          <span>
            {t("share.createdPasscodeLabel")}: <code>{passcode}</code>
          </span>
          {onCopyBundle ? (
            <button
              {...buttonTypeAttr}
              className="drive-share-permanent-chip"
              onClick={onCopyBundle}
            >
              <LocalIcon name="copy" size={13} />
              <span>{t("share.copyLinkWithPasscode")}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function generateReadablePasscode(length = 6): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(length);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

function ShareOptionToggle({
  checked,
  icon,
  label,
  onToggle,
  palette,
}: {
  checked: boolean;
  icon: LocalIconName;
  label: string;
  onToggle: () => void;
  palette: Palette;
}) {
  return (
    <button
      {...buttonTypeAttr}
      aria-pressed={checked}
      className="drive-share-option-toggle"
      data-checked={checked ? "true" : undefined}
      onClick={onToggle}
      style={
        {
          "--share-option-focus": palette.focusOutline ?? "var(--ui-focus-outline)",
        } as CSSProperties
      }
    >
      <LocalIcon name={icon} size={16} />
      <span className="icedr-truncate">{label}</span>
      <span className="drive-share-option-check" aria-hidden="true">
        {checked ? <AnimatedCheckMark size={12} /> : null}
      </span>
    </button>
  );
}

async function copyShareLink(
  shareUrl: string,
  t: ReturnType<typeof useTranslations>,
  onCopyFeedback: (message: string | null) => void,
) {
  await copyTextToClipboard(shareUrl);
  onCopyFeedback(t("app.copied"));
}

export function buildShareCollection({
  currentDirectoryItems,
  currentFolder,
  folderVisibility,
  rootTitle,
  selectedMemberIds,
  selectedItems,
  sourceItems,
}: {
  currentDirectoryItems: DriveItem[];
  currentFolder?: DriveItem;
  folderVisibility: FolderShareVisibility;
  rootTitle: string;
  selectedMemberIds: string[];
  selectedItems: DriveItem[];
  sourceItems: DriveItem[];
}): ShareCollection {
  if (selectedItems.length === 1 && getItemKind(selectedItems[0]) !== "folder") {
    const item = selectedItems[0];
    return {
      allowedIds: new Set([item.id]),
      dynamicRootId: null,
      folderRoot: null,
      isValid: true,
      itemCount: 1,
      mode: "single-file",
      owner: item.owner,
      rootItems: [item],
      selection: { type: "single-file", itemId: item.id },
      title: item.name,
      totalSizeBytes: Math.max(0, item.sizeBytes ?? 0),
    };
  }

  if (selectedItems.length === 1 && getItemKind(selectedItems[0]) === "folder") {
    return buildFolderShareCollection(
      selectedItems[0],
      sourceItems,
      folderVisibility,
      selectedMemberIds,
    );
  }

  if (selectedItems.length > 1) {
    return buildMultiItemShareCollection(selectedItems, sourceItems, rootTitle);
  }

  if (currentFolder) {
    return buildFolderShareCollection(
      currentFolder,
      sourceItems,
      folderVisibility,
      selectedMemberIds,
    );
  }

  return buildMultiItemShareCollection(currentDirectoryItems, sourceItems, rootTitle);
}

function buildFolderShareCollection(
  folder: DriveItem,
  sourceItems: DriveItem[],
  folderVisibility: FolderShareVisibility,
  selectedMemberIds: string[],
): ShareCollection {
  const scope = buildShareMemberScope({
    rootFolder: folder,
    sourceItems,
    mode: folderVisibility,
    selectedIds: selectedMemberIds,
  });
  const isValid =
    folderVisibility === "entire-folder" ||
    scope.normalizedSelectedIds.length > 0;

  return {
    allowedIds: new Set(scope.visibleMemberIds),
    dynamicRootId: folder.id,
    folderRoot: folder,
    isValid,
    itemCount: scope.fileCount + scope.folderCount,
    mode: "folder",
    owner: folder.owner,
    rootItems: [folder],
    selection: {
      type: "folder",
      folderId: folder.id,
      visibility: folderVisibility,
      ...(folderVisibility === "selected-items"
        ? { selectedItemIds: scope.normalizedSelectedIds }
        : {}),
    },
    title: folder.name,
    totalSizeBytes: scope.totalSizeBytes,
  };
}

function buildMultiItemShareCollection(
  requestedItems: DriveItem[],
  sourceItems: DriveItem[],
  rootTitle: string,
): ShareCollection {
  const rootItems = normalizeShareRoots(requestedItems, sourceItems);
  const allowedItems = rootItems.flatMap((item) => [
    item,
    ...collectShareDescendants(item, sourceItems),
  ]);
  const allowedIds = new Set(allowedItems.map((item) => item.id));
  const parentId =
    rootItems.length > 0 &&
    rootItems.every((item) => item.parentId === rootItems[0].parentId)
      ? rootItems[0].parentId
      : null;
  const parent = parentId ? findDriveItem(parentId, sourceItems) : undefined;
  const owner =
    rootItems.length > 0 &&
    rootItems.every((item) => item.owner === rootItems[0].owner)
      ? rootItems[0].owner
      : "";

  return {
    allowedIds,
    dynamicRootId: null,
    folderRoot: null,
    isValid: rootItems.length > 0,
    itemCount: allowedIds.size,
    mode: "multi-file",
    owner,
    rootItems,
    selection:
      rootItems.length > 0
        ? { type: "multi-item", itemIds: rootItems.map((item) => item.id) }
        : null,
    title: parent?.name ?? rootTitle,
    totalSizeBytes: sumDriveItemSizes(rootItems, sourceItems),
  };
}

function normalizeShareRoots(items: DriveItem[], sourceItems: DriveItem[]) {
  const requestedById = new Map(items.map((item) => [item.id, item]));

  return items.filter((item, index) => {
    if (items.findIndex((candidate) => candidate.id === item.id) !== index) {
      return false;
    }
    let parentId = item.parentId;
    const visited = new Set([item.id]);

    while (parentId && !visited.has(parentId)) {
      visited.add(parentId);
      const parent = findDriveItem(parentId, sourceItems);
      if (!parent) return true;
      if (
        getItemKind(parent) === "folder" &&
        requestedById.has(parent.id)
      ) {
        return false;
      }
      parentId = parent.parentId;
    }
    return true;
  });
}

function resolveCreatedShareUrl(token: string, apiUrl?: string) {
  if (apiUrl) {
    try {
      const url = new URL(apiUrl);
      const isDefaultLoopbackFallback =
        url.hostname === "localhost" &&
        url.port === "13000" &&
        typeof window !== "undefined" &&
        window.location.origin !== "http://localhost:13000";
      if (!isDefaultLoopbackFallback && url.pathname.includes("/share/s/")) {
        return apiUrl;
      }
    } catch {
      return createShareUrl(token);
    }
  }
  return createShareUrl(token);
}

function getFolderShareRootId({
  currentFolder,
  selectedItems,
}: Pick<DriveShareDialogProps, "currentFolder" | "selectedItems">) {
  if (
    selectedItems.length === 1 &&
    getItemKind(selectedItems[0]) === "folder"
  ) {
    return selectedItems[0].id;
  }

  return selectedItems.length === 0 ? (currentFolder?.id ?? null) : null;
}

function getShareModeIcon(mode: RegisteredShareMode): LocalIconName {
  if (mode === "folder") return "folder";
  if (mode === "multi-file") return "files";
  return "link";
}

function dialogVariables(palette: Palette) {
  return {
    "--share-dialog-accent": palette.primary,
    "--share-dialog-accent-hover": palette.primaryText ?? palette.primaryHover,
    "--share-dialog-backdrop": palette.backdrop,
    "--share-dialog-bg": palette.overlay,
    "--share-dialog-border": palette.hairline,
    "--share-dialog-border-strong": palette.hairlineStrong,
    "--share-dialog-control-border": palette.controlBorder ?? "var(--ui-control-border)",
    "--share-dialog-canvas": palette.canvas,
    "--share-dialog-danger": palette.dangerText ?? palette.danger,
    "--share-dialog-focus": palette.focusOutline ?? "var(--ui-focus-outline)",
    "--share-dialog-muted": palette.muted,
    "--share-dialog-on-accent": palette.onPrimary,
    "--share-dialog-selected": palette.selected,
    "--share-dialog-shadow": palette.shadowDialog,
    "--share-dialog-subtle": palette.subtle,
    "--share-dialog-surface": palette.surface1,
    "--share-dialog-surface-2": palette.surface2,
    "--share-dialog-text": palette.ink,
  } as CSSProperties;
}
