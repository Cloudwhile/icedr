"use client";

import { useLocale, useTimeZone, useTranslations } from "@/i18n/react";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import {
  formatDriveItemModified,
  formatFileSize,
  getChildItems,
  getIntlLocale,
  getItemKind,
  sumDriveItemSizes,
  type DriveItem,
  type Locale,
  type Palette,
  getItemExtension,
} from "@/features/file/model";
import { downloadWorkspaceFileVersion } from "@/features/file/actions";
import { canOpenFilePreview } from "@/features/file/open-with";
import {
  fetchEffectiveStorageMount,
  fetchFileVersions,
  fetchStoragePolicies,
  getDriveApiErrorMessage,
  restoreFileVersion,
  updateFolderStorageMount,
  type FileTagColor,
  type FileTagItem,
  type FileVersionResponse,
  type ResolvedStoragePolicySummary,
  type StoragePolicyItem,
} from "@/lib/drive-api";
import { FileNodeTagsEditor } from "@/components/drive/file-node-tags-editor";
import { ActionButton } from "@/components/ui/action-button";
import { AppMenu, type AppMenuItem } from "@/components/ui/app-menu";
import { AppSelect } from "@/components/ui/app-select";
import { AppTabs } from "@/components/ui/app-tabs";
import { showAppToast } from "@/components/ui/app-toast-store";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { createDownloadPreparationKey, prepareDownload } from "@/components/ui/download-preparation-store";
import { DriveItemPreview } from "@/components/ui/drive-item-preview";
import { MotionList, MotionSurface } from "@/components/ui/motion";
import { AnimatedCheckMark, ItemIcon, LocalIcon, StatusPill, ToolButton } from "./drive-primitives";

type DetailsPanelTab = "details" | "share" | "versions";

export type DriveDetailsPanelProps = {
  activeItem?: DriveItem;
  availableTags?: FileTagItem[];
  canRestoreVersion?: boolean;
  canShare?: boolean;
  close: () => void;
  currentFolderId: string | null;
  focusedItem?: DriveItem;
  folderPath: DriveItem[];
  isAdmin?: boolean;
  onCreateAndAssignTag?: (
    item: DriveItem,
    input: { color?: FileTagColor; name: string },
  ) => Promise<boolean>;
  onDownloadItems?: (items: DriveItem[]) => void;
  onFolderMountUpdated?: () => void;
  onOpenLinks?: () => void;
  onPreviewItem?: (item: DriveItem) => void;
  onShareItems?: (items: DriveItem[]) => void;
  onUpdateItemTags?: (item: DriveItem, tagIds: string[]) => Promise<boolean>;
  palette: Palette;
  quickActionMenuItems?: AppMenuItem[];
  onVersionRestored?: () => void;
  selectedItems: DriveItem[];
  sourceItems: DriveItem[];
  workspaceId?: string | null;
};

export function DetailsPanel({
  activeItem,
  availableTags = [],
  canRestoreVersion = true,
  canShare: canShareProp = true,
  close,
  currentFolderId,
  focusedItem,
  folderPath,
  isAdmin = false,
  onCreateAndAssignTag,
  onDownloadItems,
  onFolderMountUpdated,
  onOpenLinks,
  onPreviewItem,
  onShareItems,
  onUpdateItemTags,
  onVersionRestored,
  palette,
  quickActionMenuItems = [],
  selectedItems,
  sourceItems,
  workspaceId = null,
}: DriveDetailsPanelProps) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const timeZone = useTimeZone();
  const multiSelect = !focusedItem && selectedItems.length > 1;
  const currentFolder = folderPath.at(-1);
  const currentDirectoryItems = getChildItems(currentFolderId, sourceItems);
  const displayItem = focusedItem ?? activeItem;
  const showingDirectorySummary = !focusedItem && selectedItems.length === 0 && !displayItem;
  const detailItems = focusedItem ? [focusedItem] : selectedItems.length > 0 ? selectedItems : displayItem ? [displayItem] : currentDirectoryItems;
  const directoryFolderCount = currentDirectoryItems.filter((item) => getItemKind(item) === "folder").length;
  const directoryFileCount = Math.max(0, currentDirectoryItems.length - directoryFolderCount);
  const displayName =
    focusedItem
      ? focusedItem.name
      : selectedItems.length > 0
      ? multiSelect
        ? t("app.selected", { count: selectedItems.length })
        : selectedItems[0].name
      : displayItem?.name ?? currentFolder?.name ?? t("nav.drive");
  const displayType =
    focusedItem
      ? t(`files.kind.${getItemKind(focusedItem)}`)
      : selectedItems.length > 0 && multiSelect
      ? selectedItems.map((item) => item.name).slice(0, 3).join(", ")
      : displayItem
        ? t(`files.kind.${getItemKind(displayItem)}`)
        : `${t("settings.fileCount")} ${directoryFileCount} / ${t("settings.folderCount")} ${directoryFolderCount}`;
  const selectedSize = formatFileSize(sumDriveItemSizes(detailItems, sourceItems), locale);
  const owner = displayItem?.owner?.trim() || currentFolder?.owner?.trim() || "--";
  const shared = displayItem?.shared ?? currentFolder?.shared;
  const sharedSelectedCount = selectedItems.filter((item) => item.shared).length;
  const hasSharedTarget = multiSelect ? sharedSelectedCount > 0 : Boolean(shared);
  const targetForKind = !multiSelect ? (displayItem ?? currentFolder) : undefined;
  const isFolderTarget = showingDirectorySummary
    || Boolean(targetForKind && getItemKind(targetForKind) === "folder")
    || (multiSelect && selectedItems.every((item) => getItemKind(item) === "folder"));
  const showVersionsTab = !isFolderTarget && !multiSelect;
  const versionItem = showVersionsTab && displayItem?.hasContent && !displayItem.archivedAt ? displayItem : null;
  const versionItemId = versionItem?.id;
  const quickActionItem = !multiSelect ? displayItem ?? currentFolder : null;
  const tagTargetItem =
    quickActionItem && !quickActionItem.archivedAt ? quickActionItem : null;
  const quickActionItems = selectedItems.length > 0 ? selectedItems : quickActionItem ? [quickActionItem] : [];
  const canPreview = Boolean(
    quickActionItem &&
      !quickActionItem.archivedAt &&
      getItemKind(quickActionItem) !== "folder" &&
      canOpenFilePreview(quickActionItem) &&
      onPreviewItem,
  );
  const previewDisabledReason =
    !canPreview && quickActionItem && getItemKind(quickActionItem) !== "folder"
      ? quickActionItem.archivedAt
        ? t("files.archivedPreviewUnavailable")
        : !canOpenFilePreview(quickActionItem)
          ? t("preview.unsupportedHint")
          : undefined
      : undefined;
  const canShare =
    canShareProp && quickActionItems.length > 0 && Boolean(onShareItems);
  const canDownload = quickActionItems.length > 0 && Boolean(onDownloadItems);
  const [versionState, setVersionState] = useState<{ itemId: string | null; versions: FileVersionResponse[] }>({
    itemId: null,
    versions: [],
  });
  const [versionError, setVersionError] = useState<string | null>(null);
  const [restoringVersionId, setRestoringVersionId] = useState<string | null>(null);
  const [pendingRestoreVersion, setPendingRestoreVersion] = useState<FileVersionResponse | null>(null);
  const [activeTab, setActiveTab] = useState<DetailsPanelTab>("details");
  const effectiveTab: DetailsPanelTab = !showVersionsTab && activeTab === "versions" ? "details" : activeTab;
  const headingId = useId();
  const tabsId = useId();
  const mountSelectId = useId();
  const versions = versionState.itemId === versionItem?.id ? versionState.versions : [];
  const mountFolderTarget = !multiSelect
    ? displayItem && getItemKind(displayItem) === "folder"
      ? displayItem
      : showingDirectorySummary && currentFolder
        ? currentFolder
        : null
    : null;
  const canManageFolderMount = Boolean(
    isAdmin &&
      workspaceId &&
      mountFolderTarget &&
      mountFolderTarget.spaceScope !== "personal" &&
      !mountFolderTarget.archivedAt,
  );
  const mountTargetFolderId = canManageFolderMount
    ? mountFolderTarget?.id ?? null
    : null;
  const [mountPolicies, setMountPolicies] = useState<StoragePolicyItem[]>([]);
  const [mountRecord, setMountRecord] = useState<{
    draftPolicyId: string;
    effective: ResolvedStoragePolicySummary;
    folderId: string;
  } | null>(null);
  const [mountSaving, setMountSaving] = useState(false);
  const effectiveMount =
    mountRecord?.folderId === mountTargetFolderId
      ? mountRecord.effective
      : null;
  const mountDraftPolicyId =
    mountRecord?.folderId === mountTargetFolderId
      ? mountRecord.draftPolicyId
      : mountFolderTarget?.mountedStoragePolicyId ?? "";

  useEffect(() => {
    if (!mountTargetFolderId || !workspaceId) {
      return;
    }
    let cancelled = false;
    void Promise.all([
      fetchStoragePolicies(),
      fetchEffectiveStorageMount(workspaceId, mountTargetFolderId),
    ])
      .then(([policiesRes, effective]) => {
        if (cancelled) return;
        setMountPolicies(policiesRes.policies);
        setMountRecord({
          draftPolicyId:
            mountFolderTarget?.mountedStoragePolicyId ??
            effective.explicitPolicyId ??
            "",
          effective,
          folderId: mountTargetFolderId,
        });
      })
      .catch(() => {
        if (!cancelled) setMountRecord(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    mountFolderTarget?.mountedStoragePolicyId,
    mountTargetFolderId,
    workspaceId,
  ]);

  const handleSaveFolderMount = async () => {
    if (!mountTargetFolderId || !workspaceId || mountSaving) return;
    setMountSaving(true);
    try {
      await updateFolderStorageMount(
        mountTargetFolderId,
        mountDraftPolicyId || null,
      );
      const nextEffective = await fetchEffectiveStorageMount(
        workspaceId,
        mountTargetFolderId,
      );
      setMountRecord({
        draftPolicyId: mountDraftPolicyId,
        effective: nextEffective,
        folderId: mountTargetFolderId,
      });
      onFolderMountUpdated?.();
      showAppToast({ title: t("admin.saved"), tone: "success" });
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.saveFailed",
          scope: "form",
        }),
        tone: "error",
      });
    } finally {
      setMountSaving(false);
    }
  };
  const extension = displayItem ? getItemExtension(displayItem) : "";
  const availableTabs: ReadonlyArray<{ value: DetailsPanelTab; label: string }> = [
    { value: "details", label: t("app.details") },
    { value: "share", label: t("actions.share") },
    ...(showVersionsTab ? [{ value: "versions" as const, label: t("files.versions") }] : []),
  ];
  const detailRows = showingDirectorySummary
    ? [
        [t("settings.fileCount"), String(directoryFileCount)],
        [t("settings.folderCount"), String(directoryFolderCount)],
        [t("files.size"), selectedSize],
        [t("files.shared"), String(currentDirectoryItems.filter((item) => item.shared).length)],
      ]
    : [
        [t("files.owner"), owner],
        [
          t("files.modified"),
          displayItem
            ? formatDriveItemModified(displayItem, locale, timeZone)
            : currentFolder
              ? formatDriveItemModified(currentFolder, locale, timeZone)
              : "--",
        ],
        ...(displayItem?.createdAt ? [[t("preview.createdAt"), formatDriveItemModified({ ...displayItem, modifiedAt: displayItem.createdAt }, locale, timeZone)]] : []),
        [t("files.size"), selectedSize],
        ...(!isFolderTarget && displayItem?.mimeType && displayItem.mimeType !== "inode/directory" ? [[t("preview.mimeType"), displayItem.mimeType]] : []),
        ...(extension ? [[t("preview.extension"), extension.toUpperCase()]] : []),
        ...(typeof displayItem?.sizeBytes === "number" ? [[t("preview.sizeBytes"), new Intl.NumberFormat(locale === "zh" ? "zh-CN" : locale.replace(/_/g, "-")).format(displayItem.sizeBytes)]] : []),
        [
          t("files.shared"),
          multiSelect ? `${sharedSelectedCount}/${selectedItems.length}` : shared ? t("files.yes") : t("files.no"),
        ],
        ...(displayItem?.originalPath ? [[t("files.originalPath"), displayItem.originalPath]] : []),
        ...(displayItem?.archivedAt ? [[t("files.deletedAt"), formatDriveItemModified({ ...displayItem, modifiedAt: displayItem.archivedAt }, locale, timeZone)]] : []),
        ...(displayItem?.archivedBy ? [[t("files.deletedBy"), displayItem.archivedBy]] : []),
      ];

  useEffect(() => {
    if (!versionItemId) {
      return;
    }
    let cancelled = false;
    void fetchFileVersions(versionItemId).then((items) => {
      if (!cancelled) {
        setVersionState({ itemId: versionItemId, versions: items });
        setVersionError(null);
      }
    }).catch(() => {
      if (!cancelled) {
        setVersionState({ itemId: versionItemId, versions: [] });
        setVersionError(t("files.versionsLoadFailed"));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [t, versionItemId]);

  const handlePanelKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) {
      return;
    }
    if (!event.currentTarget.contains(event.target as Node)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    close();
  };

  const downloadVersion = (version: FileVersionResponse) => {
    if (!versionItem) return;
    const pending = prepareDownload({
      key: createDownloadPreparationKey(`version:${versionItem.id}`, [version.id]),
      label: t("app.preparingDownload", { name: versionItem.name }),
    }, () => downloadWorkspaceFileVersion(versionItem, version.id));
    if (!pending) return;
    setVersionError(null);
    void pending
      .then(() => showAppToast({ title: t("app.downloaded"), tone: "success" }))
      .catch(() => setVersionError(t("share.downloadFailed")));
  };

  const restoreVersion = (version: FileVersionResponse) => {
    if (!versionItem || restoringVersionId) return;
    setRestoringVersionId(version.id);
    setVersionError(null);
    void restoreFileVersion(versionItem.id, version.id).then(() => {
      showAppToast({ title: t("audit.actions.file.version_restored"), tone: "success" });
      onVersionRestored?.();
      return fetchFileVersions(versionItem.id);
    }).then((items) => {
      setVersionState({ itemId: versionItem.id, versions: items });
      setVersionError(null);
    }).catch(() => setVersionError(t("files.restoreVersionFailed")))
      .finally(() => setRestoringVersionId(null));
  };
  const formatVersionDate = (value: string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "--";
    return new Intl.DateTimeFormat(getIntlLocale(locale), {
      day: "numeric",
      month: "short",
      year: "numeric",
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  };

  const shareStatusLabel = multiSelect
    ? `${sharedSelectedCount}/${selectedItems.length}`
    : hasSharedTarget
      ? t("links.status.active")
      : t("filters.unsharedOnly");

  return (
    <MotionSurface
      preset="panel-right"
      className="drive-details-panel"
      aria-labelledby={headingId}
      onKeyDown={handlePanelKeyDown}
      role="region"
    >
      <div className="drive-details-inner">
        <div className="drive-details-header">
          <h2
            className="drive-details-heading"
            data-drive-details-focus
            id={headingId}
            tabIndex={-1}
          >
            <span className="drive-details-heading-icon" aria-hidden="true">
              {multiSelect ? (
                <AnimatedCheckMark size={16} strokeWidth={2.3} />
              ) : displayItem || currentFolder ? (
                <ItemIcon item={(displayItem ?? currentFolder) as DriveItem} palette={palette} size={17} />
              ) : (
                <LocalIcon name="folder" size={17} color={palette.primaryHover} />
              )}
            </span>
            <span className="icedr-truncate">{displayName}</span>
          </h2>
          <ToolButton label={t("app.close")} palette={palette} onClick={close}>
            <LocalIcon name="cross" size={17} />
          </ToolButton>
        </div>

        <MotionList className="drive-details-body" preset="list">
          <AppTabs
            id={tabsId}
            className="drive-details-tabs"
            label={t("app.details")}
            value={effectiveTab}
            onChange={setActiveTab}
            tabs={availableTabs}
          />
          <div
            className="drive-details-tab-content"
            role="tabpanel"
            id={`${tabsId}-panel-${effectiveTab}`}
            aria-labelledby={`${tabsId}-tab-${effectiveTab}`}
            tabIndex={0}
          >
            {effectiveTab === "details" ? (
              <>
                <div data-motion-row className="drive-details-preview">
                  {multiSelect ? (
                    <div
                      className="drive-details-preview-fallback"
                      aria-hidden="true"
                    >
                      <span className="drive-details-preview-badge">
                        <AnimatedCheckMark size={28} strokeWidth={2.1} />
                      </span>
                    </div>
                  ) : displayItem || currentFolder ? (
                    canPreview && quickActionItem ? (
                      <button
                        aria-label={`${t("preview.title")}: ${quickActionItem.name}`}
                        className="drive-details-preview-trigger"
                        onClick={() => onPreviewItem?.(quickActionItem)}
                        type="button"
                      >
                        <DriveItemPreview
                          className="drive-details-preview-frame"
                          iconSize={30}
                          item={(displayItem ?? currentFolder) as DriveItem}
                          palette={palette}
                        />
                      </button>
                    ) : (
                      <DriveItemPreview
                        className="drive-details-preview-frame"
                        iconSize={30}
                        item={(displayItem ?? currentFolder) as DriveItem}
                        palette={palette}
                      />
                    )
                  ) : null}
                </div>

                {multiSelect || showingDirectorySummary ? (
                  <div className="drive-details-title-block" data-motion-row>
                    <span className="drive-details-title">
                      {displayName}
                    </span>
                    <span className="drive-details-subtitle">
                      {displayType}
                    </span>
                  </div>
                ) : null}

                <section className="drive-details-section" data-motion-row>
                  <div className="drive-details-section-title">
                    <span>{t("share.quickFacts")}</span>
                  </div>
                  <div className="drive-details-list">
                    {detailRows.map(([label, value]) => (
                      <div key={label}>
                        <span>{label}</span>
                        <span>{value}</span>
                      </div>
                    ))}
                  </div>
                </section>

                {tagTargetItem ? (
                  <section className="drive-details-section" data-motion-row>
                    <div className="drive-details-section-title">
                      <span>{t("tags.sectionTitle")}</span>
                    </div>
                    <FileNodeTagsEditor
                      availableTags={availableTags}
                      item={tagTargetItem}
                      onCreateAndAssignTag={onCreateAndAssignTag}
                      onUpdateItemTags={onUpdateItemTags}
                      palette={palette}
                    />
                  </section>
                ) : null}

                {canManageFolderMount ? (
                  <section className="drive-details-section" data-motion-row>
                    <div className="drive-details-section-title">
                      <span>{t("storagePolicies.folderMountSection")}</span>
                    </div>
                    <div className="drive-details-mount-box">
                      {effectiveMount ? (
                        <div className="drive-details-list">
                          <div>
                            <span>{t("storagePolicies.mounts.effectiveNow")}</span>
                            <span>{effectiveMount.policyName}</span>
                          </div>
                          <div>
                            <span>{t("storagePolicies.mountSourceLabel")}</span>
                            <span>
                              {t(`storagePolicies.mountSource.${effectiveMount.source}`)}
                            </span>
                          </div>
                        </div>
                      ) : null}
                      <label
                        className="drive-details-mount-label"
                        htmlFor={mountSelectId}
                      >
                        {t("storagePolicies.mounts.boundPolicy")}
                      </label>
                      <div className="drive-details-mount-controls">
                        <AppSelect
                          id={mountSelectId}
                          onChange={(event) => {
                            const nextVal = event.target.value;
                            setMountRecord((current) =>
                              current && current.folderId === mountTargetFolderId
                                ? { ...current, draftPolicyId: nextVal }
                                : current,
                            );
                          }}
                          options={[
                            {
                              label: t("storagePolicies.inheritParentMount"),
                              value: "",
                            },
                            ...mountPolicies
                              .filter(
                                (policy) =>
                                  policy.status === "active" ||
                                  policy.id === mountDraftPolicyId,
                              )
                              .map((policy) => ({
                                label: policy.name,
                                value: policy.id,
                              })),
                          ]}
                          palette={palette}
                          value={mountDraftPolicyId}
                        />
                        <ToolButton
                          disabled={mountSaving}
                          isPending={mountSaving}
                          label={t("admin.save")}
                          onClick={() => void handleSaveFolderMount()}
                          palette={palette}
                          showLabel
                          size="sm"
                          tone="accent"
                          visual="solid"
                        >
                          <LocalIcon name="tick" size={15} />
                        </ToolButton>
                      </div>
                    </div>
                  </section>
                ) : null}

                <section className="drive-details-section" data-motion-row>
                  <div className="drive-details-section-title">
                    <span>{t("settings.quickActions")}</span>
                  </div>
                  <div className="drive-details-quick-actions">
                    <ToolButton
                      showLabel
                      disabled={!canPreview}
                      disabledReason={previewDisabledReason}
                      label={t("preview.title")}
                      palette={palette}
                      visual="surface"
                      onClick={() => quickActionItem && onPreviewItem?.(quickActionItem)}
                    >
                      <LocalIcon name="visible" size={17} />
                    </ToolButton>
                    <ToolButton showLabel disabled={!canDownload} label={t("actions.download")} palette={palette} visual="surface" onClick={() => onDownloadItems?.(quickActionItems)}>
                      <LocalIcon name="download" size={17} />
                    </ToolButton>
                    <ToolButton showLabel disabled={!canShare} label={t("actions.share")} palette={palette} visual="surface" onClick={() => onShareItems?.(quickActionItems)}>
                      <LocalIcon name="share2" size={17} />
                    </ToolButton>
                    <AppMenu ariaLabel={t("actions.more")} items={quickActionMenuItems} palette={palette}>
                      <button
                        aria-label={t("actions.more")}
                        className="icedr-tool-button icedr-tool-button-md icedr-tool-button-surface icedr-tool-button-labeled drive-details-more-trigger"
                        type="button"
                      >
                        <LocalIcon name="menu7" size={17} />
                        <span className="icedr-tool-button-label">{t("actions.more")}</span>
                      </button>
                    </AppMenu>
                  </div>
                </section>
              </>
            ) : null}

            {effectiveTab === "share" ? (
              <section className="drive-details-section" data-motion-row>
                <div className="drive-details-section-title">
                  <span>{t("share.shareInformation")}</span>
                </div>
                <div className="drive-details-share-card">
                  <div className="drive-details-share-status">
                    <span className="drive-details-share-icon" aria-hidden="true">
                      <LocalIcon name={hasSharedTarget ? "link" : "share2"} size={18} />
                    </span>
                    <div className="drive-details-share-copy">
                      <div className="drive-details-share-topline">
                        <span>{t("files.shared")}</span>
                        <StatusPill palette={palette} tone={hasSharedTarget ? "secure" : "neutral"}>
                          {shareStatusLabel}
                        </StatusPill>
                      </div>
                      <span className="drive-details-share-hint">
                        {hasSharedTarget ? t("share.policyApplied") : t("links.emptyHint")}
                      </span>
                    </div>
                  </div>
                  {(canShare || (hasSharedTarget && onOpenLinks)) ? (
                    <div className="drive-details-share-actions">
                      {hasSharedTarget && onOpenLinks ? (
                        <>
                          <ActionButton
                            icon={<LocalIcon name="link" size={16} />}
                            onClick={onOpenLinks}
                            palette={palette}
                            tone="primary"
                          >
                            {t("links.summary")}
                          </ActionButton>
                          {canShare ? (
                            <ActionButton
                              icon={<LocalIcon name="share2" size={16} />}
                              onClick={() => onShareItems?.(quickActionItems)}
                              palette={palette}
                              tone="surface"
                            >
                              {t("share.createLink")}
                            </ActionButton>
                          ) : null}
                        </>
                      ) : canShare ? (
                        <ActionButton
                          icon={<LocalIcon name="link" size={16} />}
                          onClick={() => onShareItems?.(quickActionItems)}
                          palette={palette}
                          tone="primary"
                        >
                          {t("share.createLink")}
                        </ActionButton>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </section>
            ) : null}

            {effectiveTab === "versions" && versionItem ? (
              <div className="drive-version-list" data-motion-row>
                <div className="drive-version-list-header">
                  <span>{t("files.versions")}</span>
                  <span>{versions.length}</span>
                </div>
                {versionError ? <span className="drive-version-error" role="alert">{versionError}</span> : null}
                {versions.length === 0 && !versionError ? <span className="drive-version-empty">{t("files.noVersions")}</span> : null}
                {versions.map((version) => (
                  <div key={version.id} className="drive-version-row">
                    <div className="drive-version-meta">
                      <span>{t("files.versionNumber", { number: version.versionNumber })}</span>
                      <span>{formatFileSize(version.sizeBytes, locale)} · {formatVersionDate(version.createdAt)}</span>
                      {version.uploadedBy ? <span>{version.uploadedBy}</span> : null}
                      {version.remark ? <span>{version.remark}</span> : null}
                    </div>
                    <div className="drive-version-actions">
                      <ToolButton label={t("actions.download")} palette={palette} size="sm" onClick={() => downloadVersion(version)}>
                        <LocalIcon name="download" size={15} />
                      </ToolButton>
                      {canRestoreVersion ? (
                        <ToolButton
                          showLabel
                          disabled={Boolean(restoringVersionId)}
                          isPending={restoringVersionId === version.id}
                          label={t("actions.restore")}
                          palette={palette}
                          size="sm"
                          visual="surface"
                          onClick={() => setPendingRestoreVersion(version)}
                        >
                          <LocalIcon name="restore" size={15} />
                        </ToolButton>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : effectiveTab === "versions" ? (
              <div className="drive-version-list" data-motion-row>
                <div className="drive-version-list-header">
                  <span>{t("files.versions")}</span>
                  <span>0</span>
                </div>
                <span className="drive-version-empty">{t("files.noVersions")}</span>
              </div>
            ) : null}
          </div>
        </MotionList>
      </div>
      <ConfirmationDialog
        confirmLabel={t("actions.restore")}
        description={t("files.restoreVersionConfirmDescription", {
          name: versionItem?.name ?? displayName,
          number: pendingRestoreVersion?.versionNumber ?? 1,
        })}
        icon="restore"
        isPending={Boolean(restoringVersionId)}
        onClose={() => setPendingRestoreVersion(null)}
        onConfirm={() => {
          if (!pendingRestoreVersion) return;
          const target = pendingRestoreVersion;
          setPendingRestoreVersion(null);
          restoreVersion(target);
        }}
        open={Boolean(pendingRestoreVersion)}
        palette={palette}
        title={t("files.restoreVersionConfirmTitle")}
        tone="warning"
      />
    </MotionSurface>
  );
}
