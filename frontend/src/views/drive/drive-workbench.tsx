"use client";

import { useDriveDrop } from "@/components/drive/use-drive-drop";
import { readViewPreference, persistViewPreference } from "@/features/file/view-preference";
import { usePathname, useRouter } from "@/compat/navigation";
import { isAdminUser, isWorkspaceManager } from "@/features/auth/permissions";
import { resolveDrivePermissions } from "@/features/drive/workspace-permissions";
import { useTranslations } from "@/i18n/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MotionPresence, MotionSurface } from "@/components/ui/motion";
import { showAppToast } from "@/components/ui/app-toast-store";
import { showWorkspaceNotification, type WorkspaceNotificationTone } from "@/components/ui/workspace-notification-store";
import { WorkspaceNotificationStack } from "@/components/ui/workspace-notifications";
import { DriveFilePreviewDialog } from "@/components/ui/drive-file-preview-dialog";
import { FileOpenWithDialog } from "@/components/ui/file-open-with-dialog";
import { DriveUploadHud } from "@/components/ui/drive-upload-hud";
import { DriveHiddenFileInput } from "@/components/ui/drive-hidden-file-input";
import { DriveDestructiveDialogs } from "@/components/drive/drive-destructive-dialogs";
import { DriveFilterPanel } from "@/components/drive/drive-filter-panel";
import { DriveTagsBar } from "@/components/drive/drive-tags-bar";
import { FileTagManageDialog } from "@/components/drive/file-tag-manage-dialog";
import { UploadConflictDialogs } from "@/components/drive/upload-conflict-dialogs";
import { WorkspaceRefreshStatus } from "@/components/drive/workspace-refresh-status";
import { AppLoading, LdrsLoadingState, WorkspaceSkeleton } from "@/components/common/ui/loading-state";
import { DriveFileCollectionSkeleton } from "@/components/drive/file-collection-skeleton";
import { findDriveItem, getChildItems, getFolderPath, getItemKind, type DriveItem, type DriveUserNav, type LanguageOption, type Locale, type Palette, type ThemeMode, type ThemePreference } from "@/features/file/model";
import { createDriveThemeVariables } from "@/features/file/theme-tokens";
import { copyTextToClipboard, createShareUrl } from "@/features/file/actions";
import {
  canOpenFilePreview,
  getDefaultFileOpenWith,
  getFileOpenWithOptions,
  getFileOpenWithStorageKey,
  isMarkdownFile,
  type FileOpenWithApp,
} from "@/features/file/open-with";
import { clearStoredAuthToken, defaultPublicSiteSettings, fetchFileNode, fetchFileNodesByState, fetchPublicSiteSettings, fetchWorkspaces, fetchWorkspaceShareSettings, getDriveApiErrorMessage, logoutLocalUser, resolvePublicSiteName, type AuthUser, type DriveSpaceScope, type PublicSiteSettings, type WorkspaceResponse, type WorkspaceShareSettings } from "@/lib/drive-api";
import { safeSetLocalStorage } from "@/lib/safe-storage";
import { mapFileNodeToDriveItem } from "@/features/file/mappers";
import { DriveShareDialog } from "./drive-share-dialog";
import {
  batchRevokeRegisteredShares,
  fetchRegisteredSharesForWorkspace,
  renewRegisteredShare,
  revokeRegisteredShare,
  type RegisteredShare,
} from "@/features/share/registry";
import { DetailsPanel } from "./drive-details-panel";
import { AppHeader, Sidebar, WorkspaceBar } from "./drive-layout";
import type { AppMenuItem } from "@/components/ui/app-menu";
import { FilesModule } from "./drive-files";
import { LinksModule } from "./drive-modules";
import { TransfersModule } from "./drive-transfers";
import { LocalIcon } from "./drive-primitives";
import { DriveSettingsWorkspace } from "./drive-settings";
import { defaultDriveSearchFilters } from "./drive-search-model";
import { useDriveTransfers } from "./use-drive-transfers";
import { useDriveSearch } from "./use-drive-search";
import { useDriveTagSelection, useDriveTags } from "./use-drive-tags";
import { useDriveFileActions } from "./use-drive-file-actions";
import { useDriveDetailsPanel } from "./use-drive-details-panel";
import { createLatestDriveItemsRequestRunner } from "./drive-items-refresh";
import {
  driveRefreshFailed,
  driveRefreshSkipped,
  driveRefreshSucceeded,
  driveRefreshSuperseded,
} from "./drive-refresh-result";
import { useDriveRefreshFeedback } from "./use-drive-refresh-feedback";
import { useDriveWorkspaceRefresh } from "./use-drive-workspace-refresh";
import { useDriveStar } from "./use-drive-star";
import { useDriveItemCreation } from "./use-drive-item-creation";
import { useDriveItemRename } from "./use-drive-item-rename";
import {
  driveNavPaths,
  getPreviewOpenWith,
  getRememberedFileOpenWith,
  isThemePreferenceValue,
  isTimeZonePreferenceValue,
  localizeWorkspaceName,
  normalizeDrivePathname,
  withShareFlags,
  type DriveWorkspaceModule,
} from "./drive-workbench-helpers";

export function DriveWorkbench({
  currentUser,
  initialActiveNav,
  initialPreviewItemId,
  languageOptions,
  locale,
  palette,
  setLocale,
  setThemePreference,
  setTimeZonePreference,
  themeMode,
  themePreference,
  timeZone,
  timeZonePreference
}: {
  currentUser: AuthUser | null;
  initialPreviewItemId?: string | null;
  languageOptions: LanguageOption[];
  locale: Locale;
  palette: Palette;
  setLocale: React.Dispatch<React.SetStateAction<Locale>>;
  setThemePreference: React.Dispatch<React.SetStateAction<ThemePreference>>;
  setTimeZonePreference: React.Dispatch<React.SetStateAction<string>>;
  themeMode: ThemeMode;
  themePreference: ThemePreference;
  timeZone: string;
  timeZonePreference: string;
  initialActiveNav?: DriveUserNav;
}) {
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const activeNav = initialActiveNav ?? "drive";
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceResponse[]>([]);
  const [driveItems, setDriveItems] = useState<DriveItem[]>([]);
  const [archivedItems, setArchivedItems] = useState<DriveItem[]>([]);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [spaceScope, setSpaceScope] = useState<DriveSpaceScope>("workspace");
  const [viewMode, setViewMode] = useState<"list" | "grid">(readViewPreference);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [registeredShares, setRegisteredShares] = useState<RegisteredShare[]>([]);
  const [linksError, setLinksError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [focusedItemId, setFocusedItemId] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<{ itemId: string; openWith: FileOpenWithApp | null } | null>(null);
  const [directPreviewItem, setDirectPreviewItem] = useState<DriveItem | null>(null);
  const [openWithDialogItem, setOpenWithDialogItem] = useState<DriveItem | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootLoadingStage, setBootLoadingStage] = useState<"progress" | "blocking" | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [profileUserOverride, setProfileUserOverride] = useState<AuthUser | null>(null);
  const [shareSettings, setShareSettings] = useState<WorkspaceShareSettings | null>(null);
  const [shareSettingsError, setShareSettingsError] = useState<string | null>(null);
  const [siteSettings, setSiteSettings] = useState<PublicSiteSettings>(defaultPublicSiteSettings);
  const [transfersAttentionRequestKey, setTransfersAttentionRequestKey] = useState(0);
  const spaceSwitchRequestRef = useRef(0);
  const bootLoadingStartedRef = useRef(0);
  const initialPreviewOpenedRef = useRef<string | null>(null);
  const serverSearchActiveRef = useRef(false);
  const retrySearchRef = useRef<() => void>(() => undefined);
  const refreshDriveItemsRef = useRef<
    (
      targetWorkspaceId?: string | null,
      targetSpaceScope?: DriveSpaceScope,
      options?: { skipTagsRefresh?: boolean },
    ) => Promise<unknown>
  >(() => Promise.resolve());
  const refreshStorageUsageRef = useRef<
    (
      targetWorkspaceId?: string | null,
      targetSpaceScope?: DriveSpaceScope,
    ) => Promise<unknown>
  >(() => Promise.resolve());
  const refreshFileTagsRef = useRef<
    (
      targetWorkspaceId?: string | null,
      targetSpaceScope?: DriveSpaceScope,
      options?: { dedupeInFlight?: boolean; throwOnError?: boolean },
    ) => Promise<unknown>
  >(() => Promise.resolve([]));
  const fileTagsLoadedContextRef = useRef("");
  const workspaceIdRef = useRef<string | null>(null);
  const spaceScopeRef = useRef<DriveSpaceScope>("workspace");
  const registeredSharesRef = useRef<RegisteredShare[]>([]);
  const registeredSharesWorkspaceIdRef = useRef<string | null>(null);
  const shareSettingsWorkspaceIdRef = useRef<string | null>(null);
  const driveItemsContextRef = useRef("");
  const runLatestDriveItemsRequest = useMemo(() => createLatestDriveItemsRequestRunner(), []);
  const runLatestSharesRequest = useMemo(() => createLatestDriveItemsRequestRunner(), []);
  const runLatestShareSettingsRequest = useMemo(() => createLatestDriveItemsRequestRunner(), []);
  const activeUser = profileUserOverride?.id === currentUser?.id ? profileUserOverride : currentUser;
  const activeUserId = activeUser?.id;
  const activateNav = useCallback((nextNav: DriveUserNav, navigation: "push" | "replace" = "push") => {
    const nextPath = driveNavPaths[nextNav] ?? "/";
    if (nextNav !== "drive") setCurrentFolderId(null);
    if (normalizeDrivePathname(pathname) === nextPath) return;
    if (navigation === "replace") {
      router.replace(nextPath);
      return;
    }
    router.push(nextPath);
  }, [pathname, router]);
  const activeUserLocale = activeUser?.locale;
  const activeUserTheme = activeUser?.theme;
  const activeUserTimeZone = activeUser?.timezone;
  const uploadActor = activeUser?.displayName || activeUser?.email || undefined;
  const brandLogo = siteSettings.authLogoDataUrl || "/logo.png";
  const currentWorkspace = workspaces.find(workspace => workspace.id === workspaceId);
  const currentWorkspaceName = localizeWorkspaceName(currentWorkspace, t);
  const currentSpaceRootLabel = spaceScope === "personal" ? t("nav.drive") : t("app.workspaceSpace");
  const allKnownItems = useMemo(() => [...driveItems, ...archivedItems], [archivedItems, driveItems]);
  const selectedItems = useMemo(() => allKnownItems.filter(item => selected.includes(item.id)), [allKnownItems, selected]);
  const activeItem = selectedItems[0];
  const focusedItem = focusedItemId ? findDriveItem(focusedItemId, allKnownItems) : undefined;
  const previewItem = useMemo(() => {
    if (!previewState?.itemId) return undefined;
    return (
      findDriveItem(previewState.itemId, allKnownItems) ??
      (directPreviewItem?.id === previewState.itemId ? directPreviewItem : undefined)
    );
  }, [allKnownItems, directPreviewItem, previewState]);
  const folderPath = useMemo(() => getFolderPath(currentFolderId, allKnownItems), [allKnownItems, currentFolderId]);
  const currentFolder = folderPath.at(-1);
  const currentDirectoryItems = useMemo(() => getChildItems(currentFolderId, driveItems), [currentFolderId, driveItems]);
  const linkRows = useMemo(() => registeredShares.filter(share => share.status !== "revoked" && !share.revokedAt), [registeredShares]);
  const requestedModule: DriveWorkspaceModule = ["links", "transfers", "settings"].includes(activeNav) ? activeNav as DriveWorkspaceModule : "drive";
  const activeModule: DriveWorkspaceModule = requestedModule;
  const activeNavForView = activeModule === requestedModule ? activeNav : "drive";
  const detailsTargetAvailable = Boolean(focusedItem || selectedItems.length > 0 || currentFolder);
  const showDetailsPanel = detailsOpen && activeModule !== "settings" && detailsTargetAvailable;
  const { closeDetailsPanel, openDetailsPanel } = useDriveDetailsPanel({
    loading: workspaceLoading,
    open: showDetailsPanel,
    setOpen: setDetailsOpen,
  });
  const workspaceRefreshLoading = workspaceLoading || bootLoading;
  const showSettingsSkeleton = workspaceRefreshLoading && activeModule === "settings";
  const showWorkspaceLoader = workspaceRefreshLoading && activeModule !== "settings";
  const workspaceBlocking = showSettingsSkeleton || showWorkspaceLoader;
  const getApiFeedback = useCallback((
    error: unknown,
    fallbackKey = "errors.unknown",
    scope: "form" | "global" | "share" = "global",
  ) => {
    return getDriveApiErrorMessage(error, t, { fallbackKey, scope });
  }, [t]);
  const { selectedTagId, setActiveTagId } = useDriveTagSelection(workspaceId, spaceScope);
  const {
    applyDriveSort,
    clearSearchFilters,
    fileModuleSourceItems,
    filteredFiles,
    filtersActive,
    hasSearchFilters,
    loadMoreSearchResults,
    query,
    resetSearchResults,
    retrySearch,
    searchCanLoadMore,
    searchError,
    searchFilters,
    searchLoading,
    searchLoadingMore,
    searchScopeLabel,
    searchTotal,
    serverSearchActive,
    setQuery,
    setSearchFilters,
    toggleFilters,
  } = useDriveSearch({
    activeNav: activeNavForView,
    activeTagId: selectedTagId,
    allKnownItems,
    archivedItems,
    currentFolderId,
    currentFolderName: currentFolder?.name,
    currentSpaceRootLabel,
    driveItems,
    getApiFeedback,
    registeredSharesRef,
    searchEnabled: activeModule === "drive",
    spaceScope,
    workspaceId,
  });
  const resetFilterValues = useCallback(() => {
    setSearchFilters((current) => ({
      ...defaultDriveSearchFilters,
      sortBy: current.sortBy,
      sortDirection: current.sortDirection,
    }));
  }, [setSearchFilters]);
  const clearSearchContext = useCallback(() => {
    setQuery("");
    clearSearchFilters();
    resetSearchResults();
  }, [clearSearchFilters, resetSearchResults, setQuery]);
  const selectionSearchContextKey = JSON.stringify({
    created: searchFilters.created,
    query: query.trim(),
    shared: searchFilters.shared,
    size: searchFilters.size,
    state: searchFilters.state,
    tagId: activeNavForView === "tags" ? selectedTagId : null,
    type: searchFilters.type,
    updated: searchFilters.updated,
  });
  const selectionSearchContextRef = useRef(selectionSearchContextKey);
  const directoryOperationContextKey = JSON.stringify([workspaceId, spaceScope, activeNavForView, currentFolderId, selectionSearchContextKey]);

  useEffect(() => {
    if (selectionSearchContextRef.current === selectionSearchContextKey) return;
    selectionSearchContextRef.current = selectionSearchContextKey;
    setSelected([]);
    setFocusedItemId(null);
    setDetailsOpen(false);
  }, [selectionSearchContextKey]);

  useEffect(() => {
    if (!activeUserId) return;
    if (activeUserLocale) setLocale(activeUserLocale);
    if (isThemePreferenceValue(activeUserTheme)) setThemePreference(activeUserTheme);
    if (isTimeZonePreferenceValue(activeUserTimeZone)) setTimeZonePreference(activeUserTimeZone);
  }, [activeUserId, activeUserLocale, activeUserTheme, activeUserTimeZone, setLocale, setThemePreference, setTimeZonePreference]);

  useEffect(() => {
    workspaceIdRef.current = workspaceId;
  }, [workspaceId]);
  useEffect(() => {
    spaceScopeRef.current = spaceScope;
  }, [spaceScope]);
  useEffect(() => {
    registeredSharesRef.current = registeredShares;
  }, [registeredShares]);
  useEffect(() => {
    serverSearchActiveRef.current = serverSearchActive;
  }, [serverSearchActive]);
  useEffect(() => {
    retrySearchRef.current = retrySearch;
  }, [retrySearch]);
  useEffect(() => {
    if (!initialPreviewItemId) {
      const previousPreviewId = initialPreviewOpenedRef.current;
      if (previousPreviewId) {
        initialPreviewOpenedRef.current = null;
        setPreviewState((current) =>
          current?.itemId === previousPreviewId ? null : current,
        );
      }
      return;
    }
    if (initialPreviewOpenedRef.current === initialPreviewItemId || bootLoading) {
      return;
    }
    let cancelled = false;
    let settled = false;

    const openInitialPreview = async () => {
      const knownItem = findDriveItem(initialPreviewItemId, allKnownItems);
      const targetItem = knownItem ?? await fetchFileNode(initialPreviewItemId)
        .then(mapFileNodeToDriveItem)
        .catch(() => null);

      if (cancelled) return;
      settled = true;
      initialPreviewOpenedRef.current = initialPreviewItemId;

      if (!targetItem) {
        showAppToast({
          description: t("preview.missingHint"),
          dedupeKey: `preview-missing-${initialPreviewItemId}`,
          title: t("preview.missing"),
          tone: "error",
        });
        router.replace("/");
        return;
      }

      setDirectPreviewItem(targetItem);
      if (targetItem.spaceScope && targetItem.spaceScope !== spaceScopeRef.current) {
        const targetWorkspaceId = targetItem.workspaceId ?? workspaceIdRef.current;
        spaceScopeRef.current = targetItem.spaceScope;
        setSpaceScope(targetItem.spaceScope);
        driveItemsContextRef.current = "";
        fileTagsLoadedContextRef.current = "";
        if (targetWorkspaceId) {
          void Promise.all([
            refreshDriveItemsRef.current?.(targetWorkspaceId, targetItem.spaceScope),
            refreshStorageUsageRef.current?.(targetWorkspaceId, targetItem.spaceScope),
            refreshFileTagsRef.current(targetWorkspaceId, targetItem.spaceScope),
          ]);
        }
      }
      if (targetItem.parentId) {
        setCurrentFolderId(targetItem.parentId);
      }
      setDetailsOpen(false);
      setFocusedItemId(null);
      setSelected([targetItem.id]);

      setPreviewState({
        itemId: targetItem.id,
        openWith: getPreviewOpenWith(targetItem),
      });
    };

    void openInitialPreview();

    return () => {
      cancelled = true;
      if (!settled && initialPreviewOpenedRef.current === initialPreviewItemId) {
        initialPreviewOpenedRef.current = null;
      }
    };
  }, [allKnownItems, bootLoading, initialPreviewItemId, router, t]);
  useEffect(() => {
    let cancelled = false;
    void fetchPublicSiteSettings().then(settings => {
      if (!cancelled) setSiteSettings(settings);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const refreshWorkspaceList = useCallback(async () => {
    const nextWorkspaces = await fetchWorkspaces();
    const nextWorkspaceId = nextWorkspaces[0]?.id ?? null;
    const resolvedWorkspaceId = workspaceIdRef.current ?? nextWorkspaceId;
    workspaceIdRef.current = resolvedWorkspaceId;
    setWorkspaces(nextWorkspaces);
    setWorkspaceId(current => current ?? nextWorkspaceId);
    return resolvedWorkspaceId;
  }, []);
  const refreshDriveItems = useCallback(async (
    targetWorkspaceId = workspaceIdRef.current,
    targetSpaceScope = spaceScopeRef.current,
    options?: { skipTagsRefresh?: boolean },
  ) => {
    if (!targetWorkspaceId) return driveRefreshSkipped("files");
    const targetContext = `${targetWorkspaceId}:${targetSpaceScope}`;
    const stale = driveItemsContextRef.current === targetContext;
    let failureMessage = "";
    const result = await runLatestDriveItemsRequest(() => Promise.all([fetchFileNodesByState({
      workspaceId: targetWorkspaceId,
      spaceScope: targetSpaceScope,
      state: "active"
    }), fetchFileNodesByState({
      workspaceId: targetWorkspaceId,
      spaceScope: targetSpaceScope,
      state: "archived"
    })]), ([activeNodes, archivedNodes]) => {
      const latestShares = registeredSharesRef.current;
      setDriveItems(withShareFlags(activeNodes.map(mapFileNodeToDriveItem), latestShares));
      setArchivedItems(withShareFlags(archivedNodes.map(mapFileNodeToDriveItem), latestShares));
      driveItemsContextRef.current = targetContext;
      setFilesError(null);
      if (stale && !options?.skipTagsRefresh) {
        void refreshFileTagsRef.current(targetWorkspaceId, targetSpaceScope);
      }
      if (stale && serverSearchActiveRef.current) {
        retrySearchRef.current();
      }
    }, (error) => {
      if (!stale) {
        setDriveItems([]);
        setArchivedItems([]);
      }
      failureMessage = getApiFeedback(error, "files.loadFailed");
      setFilesError(failureMessage);
    });

    if (result.status === "success") return driveRefreshSucceeded("files");
    if (result.status === "superseded") return driveRefreshSuperseded("files");
    return driveRefreshFailed("files", failureMessage || getApiFeedback(result.error, "files.loadFailed"), stale);
  }, [getApiFeedback, runLatestDriveItemsRequest]);
  const refreshShares = useCallback(async (targetWorkspaceId = workspaceIdRef.current) => {
    if (!targetWorkspaceId) return driveRefreshSkipped("shares");
    const stale = registeredSharesWorkspaceIdRef.current === targetWorkspaceId;
    let failureMessage = "";
    const result = await runLatestSharesRequest(
      () => fetchRegisteredSharesForWorkspace(targetWorkspaceId),
      (shares) => {
        registeredSharesWorkspaceIdRef.current = targetWorkspaceId;
        registeredSharesRef.current = shares;
        setRegisteredShares(shares);
        setLinksError(null);
        setDriveItems(current => withShareFlags(current, shares));
        setArchivedItems(current => withShareFlags(current, shares));
      },
      (error) => {
        failureMessage = getApiFeedback(error, "share.apiUnavailable");
        if (!stale) {
          registeredSharesWorkspaceIdRef.current = null;
          registeredSharesRef.current = [];
          setRegisteredShares([]);
          setDriveItems(current => withShareFlags(current, []));
          setArchivedItems(current => withShareFlags(current, []));
        }
        setLinksError(failureMessage);
      },
    );

    if (result.status === "success") return driveRefreshSucceeded("shares");
    if (result.status === "superseded") return driveRefreshSuperseded("shares");
    return driveRefreshFailed(
      "shares",
      failureMessage || getApiFeedback(result.error, "share.apiUnavailable"),
      stale,
    );
  }, [getApiFeedback, runLatestSharesRequest]);
  const refreshShareSettings = useCallback(async (targetWorkspaceId = workspaceIdRef.current) => {
    if (!targetWorkspaceId) return driveRefreshSkipped("shareSettings");
    const stale = shareSettingsWorkspaceIdRef.current === targetWorkspaceId;
    let failureMessage = "";
    const result = await runLatestShareSettingsRequest(
      () => fetchWorkspaceShareSettings(targetWorkspaceId),
      (settings) => {
        shareSettingsWorkspaceIdRef.current = targetWorkspaceId;
        setShareSettings(settings);
        setShareSettingsError(null);
      },
      (error) => {
        failureMessage = getApiFeedback(error, "admin.loadFailed");
        if (!stale) setShareSettings(null);
        setShareSettingsError(failureMessage);
      },
    );

    if (result.status === "success") return driveRefreshSucceeded("shareSettings");
    if (result.status === "superseded") return driveRefreshSuperseded("shareSettings");
    return driveRefreshFailed(
      "shareSettings",
      failureMessage || getApiFeedback(result.error, "admin.loadFailed"),
      stale,
    );
  }, [getApiFeedback, runLatestShareSettingsRequest]);
  const showFeedback = useCallback((message: string, tone: WorkspaceNotificationTone) => {
    showWorkspaceNotification({
      title: message,
      tone,
    });
  }, []);
  const {
    activeTagId,
    allTaggedCount,
    fileTags,
    handleCreateAndAssignTag,
    handleCreateTag,
    handleDeleteTag,
    handleMergeTag,
    handleUpdateItemTags,
    handleUpdateTag,
    loadedTagsScopeKey,
    refreshFileTags,
    setTagManageOpen,
    tagManageOpen,
  } = useDriveTags({
    driveItems,
    getApiFeedback,
    refreshDriveItems,
    retrySearch,
    selectedTagId,
    serverSearchActive,
    setActiveTagId,
    setDriveItems,
    showFeedback,
    spaceScope,
    workspaceId,
  });
  useEffect(() => {
    refreshDriveItemsRef.current = refreshDriveItems;
  }, [refreshDriveItems]);
  useEffect(() => {
    refreshFileTagsRef.current = refreshFileTags;
  }, [refreshFileTags]);
  useEffect(() => {
    fileTagsLoadedContextRef.current = loadedTagsScopeKey;
  }, [loadedTagsScopeKey]);
  const {
    cancelUploadTransfer,
    cancelUploadConflictDiscard,
    clearStorageUsage,
    confirmUploadConflictDiscard,
    controllableTransferIds,
    deleteTransferRow,
    dismissUploadConflictPrompt,
    handleUploadFiles, handleUploadPickerCancel, uploadDroppedFiles,
    pauseUploadTransfer,
    refreshStorageUsage,
    refreshTransfers,
    resolveUploadConflictPrompt,
    retryUploadTransfer,
    resumeUploadTransfer,
    showStorageInsufficient,
    startUploadFile,
    storageUsage,
    triggerUpload,
    uploadConflictPrompt,
    uploadConflictDiscardOpen,
    uploadInputRef,
    visibleTransferRows,
  } = useDriveTransfers({
    activateNav,
    currentDirectoryItems,
    currentFolderId,
    getApiFeedback,
    refreshDriveItems,
    showFeedback,
    spaceScope,
    uploadActor,
    uploadOwnerUserId: activeUser?.id,
    workspaceId,
  });
  useEffect(() => {
    refreshStorageUsageRef.current = refreshStorageUsage;
  }, [refreshStorageUsage]);
  const {
    archiveItems,
    archivePending,
    canPasteClipboard,
    cancelPermanentDelete,
    cancelRestoreToRoot,
    confirmPermanentDelete,
    confirmRestoreToRoot,
    copyItem,
    copyItems,
    copyItemsLink,
    cutItems,
    deletePermanentlyItems,
    downloadItems,
    fileMutationPending,
    getActionItems,
    moveItem, moveItemsToFolder,
    pasteClipboard,
    permanentDeleteItems,
    permanentDeleteOpen,
    permanentDeletePending,
    restoreItems,
    restorePending,
    restoreToRootItems,
    restoreToRootOpen,
    restoreToRootPending,
  } = useDriveFileActions({
    activeItem,
    activeNav: activeNavForView,
    contextKey: selectionSearchContextKey,
    currentFolderId,
    driveItems,
    getApiFeedback,
    refreshDriveItems,
    refreshStorageUsage,
    setSelected,
    showFeedback,
    spaceScope,
    workspaceId,
  });
  const {
    cancelExtensionRename,
    commitRenameItem,
    confirmExtensionRename,
    extensionRenamePending,
    extensionRenamePrompt,
    renamingItemId,
    requestRenameItem: startRenameItem,
    setRenamingItemId,
  } = useDriveItemRename({
    contextKey: directoryOperationContextKey,
    getApiFeedback,
    refreshDriveItems,
    setSelected,
    showFeedback,
  });
  const toggleStar = useDriveStar({
    contextKey: JSON.stringify([workspaceId, spaceScope]), getApiFeedback, items: allKnownItems,
    setArchivedItems, setDriveItems, showFeedback,
  });
  const { createFolder, createGeneratedFile, creatingFolder } = useDriveItemCreation({
    activateNav, contextKey: directoryOperationContextKey, currentDirectoryItems, currentFolderId,
    disabled: workspaceBlocking, getApiFeedback, refreshDriveItems, refreshStorageUsage,
    setFocusedItemId, setRenamingItemId, setSelected, showFeedback, showStorageInsufficient,
    spaceScope, startUploadFile, uploadActor, workspaceId,
  });
  const refreshTags = useCallback(async (
    targetWorkspaceId = workspaceIdRef.current,
    targetSpaceScope = spaceScopeRef.current,
  ) => {
    if (!targetWorkspaceId) return driveRefreshSkipped("tags");
    const targetContext = `${targetWorkspaceId}:${targetSpaceScope}`;
    const stale = fileTagsLoadedContextRef.current === targetContext;
    try {
      await refreshFileTagsRef.current(targetWorkspaceId, targetSpaceScope, {
        throwOnError: true,
      });
      fileTagsLoadedContextRef.current = targetContext;
      return driveRefreshSucceeded("tags");
    } catch (error) {
      return driveRefreshFailed(
        "tags",
        getApiFeedback(error, "errors.unknown"),
        stale,
      );
    }
  }, [getApiFeedback]);
  const handleWorkspaceRefreshComplete = useDriveRefreshFeedback(locale);
  const refreshTasks = useMemo(() => ({
    files: () => refreshDriveItems(undefined, undefined, { skipTagsRefresh: true }),
    shares: () => refreshShares(),
    shareSettings: () => refreshShareSettings(),
    storage: () => refreshStorageUsage(),
    tags: () => refreshTags(),
    transfers: () => refreshTransfers(),
  }), [refreshDriveItems, refreshShareSettings, refreshShares, refreshStorageUsage, refreshTags, refreshTransfers]);
  const {
    lastSummary: workspaceRefreshSummary,
    refreshing: workspaceRefreshing,
    refreshWorkspace,
  } = useDriveWorkspaceRefresh({
    contextKey: JSON.stringify([workspaceId, spaceScope]),
    disabled: bootLoading,
    onComplete: handleWorkspaceRefreshComplete,
    tasks: refreshTasks,
  });
  const workspaceBusy = workspaceBlocking || workspaceRefreshing || fileMutationPending || creatingFolder;
  useEffect(() => {
    let cancelled = false;
    const progressTimer = window.setTimeout(() => {
      if (!cancelled) setBootLoadingStage("progress");
    }, 150);
    const blockingTimer = window.setTimeout(() => {
      if (!cancelled) setBootLoadingStage("blocking");
    }, 320);
    window.queueMicrotask(() => {
      bootLoadingStartedRef.current = window.performance.now();
      void refreshWorkspaceList().then(async initialWorkspaceId => {
        if (!initialWorkspaceId) return;
        await refreshShares(initialWorkspaceId);
        await Promise.all([refreshDriveItems(initialWorkspaceId), refreshShareSettings(initialWorkspaceId), refreshTransfers(initialWorkspaceId), refreshStorageUsage(initialWorkspaceId)]);
      }).catch((error) => {
        if (cancelled) return;
        const message = getApiFeedback(error, "files.loadFailed");
        setFilesError(message);
        showFeedback(message, "error");
      }).finally(() => {
        const elapsed = window.performance.now() - bootLoadingStartedRef.current;
        const remaining = Math.max(0, 220 - elapsed);
        window.setTimeout(() => {
          if (!cancelled) {
            setBootLoading(false);
            setBootLoadingStage(null);
          }
        }, remaining);
      });
    });
    return () => {
      cancelled = true;
      window.clearTimeout(progressTimer);
      window.clearTimeout(blockingTimer);
    };
  }, [getApiFeedback, refreshDriveItems, refreshShareSettings, refreshShares, refreshStorageUsage, refreshTransfers, refreshWorkspaceList, showFeedback]);
  const selectSpaceScope = (nextSpaceScope: DriveSpaceScope) => {
    if (nextSpaceScope === spaceScopeRef.current) return;
    const switchRequest = ++spaceSwitchRequestRef.current;
    spaceScopeRef.current = nextSpaceScope;
    setSpaceScope(nextSpaceScope);
    activateNav("drive");
    setCurrentFolderId(null);
    setSelected([]);
    setRenamingItemId(null);
    setFocusedItemId(null);
    setDetailsOpen(false);
    setSidebarOpen(false);
    setDriveItems([]);
    setArchivedItems([]);
    setFilesError(null);
    driveItemsContextRef.current = "";
    resetSearchResults();
    clearStorageUsage();
    setWorkspaceLoading(true);
    void Promise.all([
      refreshDriveItems(workspaceIdRef.current, nextSpaceScope),
      refreshStorageUsage(workspaceIdRef.current, nextSpaceScope),
    ]).finally(() => {
      if (spaceSwitchRequestRef.current === switchRequest) setWorkspaceLoading(false);
    });
  };
  const openSearchResult = (item: DriveItem) => {
    setSelected([item.id]);
    setFocusedItemId(null);
    if (getItemKind(item) === "folder") {
      openFolder(item.id);
      return;
    }
    openPreview(item.id);
  };
  const openAdmin = () => {
    if (isAdminUser(activeUser)) {
      router.push("/admin");
      return;
    }
    if (isWorkspaceManager(activeUser, workspaceId)) {
      router.push("/admin/members");
    }
  };
  const openTransfers = () => {
    activateNav("transfers");
    setCurrentFolderId(null);
    setSelected([]);
    setRenamingItemId(null);
    setFocusedItemId(null);
    setDetailsOpen(false);
    setSidebarOpen(false);
  };
  const openLinks = () => {
    activateNav("links");
    setCurrentFolderId(null);
    setSelected([]);
    setRenamingItemId(null);
    setFocusedItemId(null);
    setDetailsOpen(false);
    setSidebarOpen(false);
  };
  const openFailedTransfers = () => {
    setTransfersAttentionRequestKey((current) => current + 1);
    openTransfers();
  };
  const clearTransfersAttentionRequest = useCallback(() => {
    setTransfersAttentionRequestKey(0);
  }, []);
  const applyCommittedShareUpdates = useCallback((updates: RegisteredShare[]) => {
    if (updates.length === 0) return;
    const updatesByToken = new Map(updates.map((share) => [share.token, share]));
    const nextShares = registeredSharesRef.current.map((existing) => {
      const updated = updatesByToken.get(existing.token);
      if (!updated) return existing;
      const nextRevokedAt = updated.revokedAt ?? existing.revokedAt ?? null;
      const maxDownloads =
        updated.downloadPolicy?.maxDownloads ??
        existing.downloadPolicy?.maxDownloads ??
        0;
      const maxViews =
        updated.policy?.maxViews ?? existing.policy?.maxViews ?? 0;
      const downloadCount =
        updated.downloadCount ?? existing.downloadCount ?? 0;
      const visitCount = updated.visitCount ?? existing.visitCount ?? 0;
      const exhausted =
        (maxDownloads > 0 && downloadCount >= maxDownloads) ||
        (maxViews > 0 && visitCount >= maxViews);
      const nextStatus: RegisteredShare["status"] = nextRevokedAt
        ? "revoked"
        : updated.expiresDays > 0 &&
            updated.expiresAt &&
            Date.parse(updated.expiresAt) <= Date.now()
          ? "expired"
          : exhausted
            ? "exhausted"
            : "active";
      return {
        ...existing,
        ...updated,
        contentSummary: updated.contentSummary ?? existing.contentSummary,
        creatorName: updated.creatorName ?? existing.creatorName,
        creatorUserId: updated.creatorUserId ?? existing.creatorUserId,
        downloadCount: updated.downloadCount ?? existing.downloadCount,
        items: updated.items ?? existing.items,
        lastAccessAt: updated.lastAccessAt ?? existing.lastAccessAt,
        revokedAt: nextRevokedAt,
        riskLevel: updated.riskLevel ?? existing.riskLevel,
        status: updated.status ?? nextStatus,
        visitCount: updated.visitCount ?? existing.visitCount,
      };
    });
    registeredSharesRef.current = nextShares;
    setRegisteredShares(nextShares);
    setDriveItems((current) => withShareFlags(current, nextShares));
    setArchivedItems((current) => withShareFlags(current, nextShares));
  }, []);
  const closeShareLink = (id: string) =>
    revokeRegisteredShare(id)
      .then(async (revokedShare) => {
        applyCommittedShareUpdates([revokedShare]);
        const refreshOutcome = await refreshShares();
        if (refreshOutcome.status === "failed") {
          setLinksError(refreshOutcome.message);
        } else {
          setLinksError(null);
        }
        showFeedback(t("links.linkClosed"), "success");
        return true;
      })
      .catch((error) => {
        const message = getApiFeedback(error, "links.closeFailed");
        setLinksError(message);
        showFeedback(message, "error");
        return false;
      });
  const batchCloseShareLinks = (tokens: string[]) =>
    batchRevokeRegisteredShares(tokens)
      .then(async (result) => {
        applyCommittedShareUpdates(result.revoked);
        const refreshOutcome = await refreshShares();
        return { refreshOutcome, result };
      })
      .then(({ refreshOutcome, result }) => {
        if (result.failedCount > 0) {
          const message =
            result.revokedCount > 0
              ? t("links.batchClosedPartial", {
                  closed: result.revokedCount,
                  failed: result.failedCount,
                })
              : t("links.closeFailed");
          setLinksError(message);
          showFeedback(
            message,
            result.revokedCount > 0 ? "warning" : "error",
          );
          return result.failed;
        }
        if (refreshOutcome.status === "failed") {
          setLinksError(refreshOutcome.message);
        } else {
          setLinksError(null);
        }
        showFeedback(
          t("links.batchClosed", { count: result.revokedCount }),
          "success",
        );
        return [];
      })
      .catch((error) => {
        const message = getApiFeedback(error, "links.closeFailed");
        setLinksError(message);
        showFeedback(message, "error");
        return tokens;
      });
  const renewShareLink = (id: string, extendDays: number) =>
    renewRegisteredShare(id, extendDays)
      .then(async (renewedShare) => {
        applyCommittedShareUpdates([renewedShare]);
        const refreshOutcome = await refreshShares();
        if (refreshOutcome.status === "failed") {
          setLinksError(refreshOutcome.message);
        } else {
          setLinksError(null);
        }
        showFeedback(t("links.renewed"), "success");
        return true;
      })
      .catch((error) => {
        const message = getApiFeedback(error, "links.renewFailed");
        setLinksError(message);
        showFeedback(message, "error");
        return false;
      });
  const copyShareLink = async (id: string) => {
    const link = linkRows.find(candidate => candidate.token === id);
    if (!link) return;
    await copyTextToClipboard(link.url ?? createShareUrl(link.token));
    showFeedback(t("app.copied"), "success");
  };
  const toggleSelected = (id: string, checked: boolean) => {
    setFocusedItemId(null);
    setSelected(current => checked ? [...new Set([...current, id])] : current.filter(item => item !== id));
  };
  const clearSelection = () => {
    setSelected([]);
    setFocusedItemId(null);
  };
  const requestRenameItem = (item: DriveItem) => {
    setFocusedItemId(null);
    startRenameItem(item);
  };
  const cancelRenameItem = () => {
    setRenamingItemId(null);
  };
  const editItem = (item: DriveItem) => {
    openPreview(item.id);
  };
  const openFolder = (id: string) => {
    const item = findDriveItem(id, allKnownItems);
    if (!item || getItemKind(item) !== "folder" || item.archivedAt) return;
    activateNav("drive");
    setCurrentFolderId(id);
    setSelected([]);
    setRenamingItemId(null);
    setFocusedItemId(null);
    setDetailsOpen(false);
  };
  const openRoot = () => {
    activateNav("drive");
    setCurrentFolderId(null);
    setSelected([]);
    setRenamingItemId(null);
    setFocusedItemId(null);
    setDetailsOpen(false);
    setSidebarOpen(false);
  };
  const navigateFolderPath = (id: string) => {
    const item = findDriveItem(id, allKnownItems);
    if (!item || getItemKind(item) !== "folder") return;
    activateNav("drive");
    setCurrentFolderId(id);
    setSelected([]);
    setRenamingItemId(null);
    setFocusedItemId(null);
    setDetailsOpen(false);
  };
  const goUp = () => {
    const parentId = findDriveItem(currentFolderId ?? "", allKnownItems)?.parentId ?? null;
    activateNav("drive");
    setCurrentFolderId(parentId);
    setSelected([]);
    setRenamingItemId(null);
    setFocusedItemId(null);
  };
  const setDirectoryViewMode = (mode: "list" | "grid") => {
    setViewMode(mode);
    persistViewPreference(mode);
  };
  const openPreview = (id: string) => {
    const item = findDriveItem(id, allKnownItems);
    if (!item || item.archivedAt || getItemKind(item) === "folder") return;
    setSelected([item.id]);
    setFocusedItemId(null);
    if (!canOpenFilePreview(item)) {
      setOpenWithDialogItem(null);
      setPreviewState({
        itemId: item.id,
        openWith: getDefaultFileOpenWith(item),
      });
      return;
    }
    const options = getFileOpenWithOptions(item);
    const remembered = getRememberedFileOpenWith(item);
    if (options.length > 1 && !remembered && !isMarkdownFile(item)) {
      setOpenWithDialogItem(item);
      return;
    }
    setPreviewState({
      itemId: item.id,
      openWith: remembered ?? getDefaultFileOpenWith(item),
    });
  };
  const closePreview = () => {
    setPreviewState(null);
    if (initialPreviewItemId) router.replace("/");
  };
  const openWithOptions = openWithDialogItem ? getFileOpenWithOptions(openWithDialogItem) : [];
  const selectOpenWith = (value: FileOpenWithApp, remember: boolean) => {
    if (!openWithDialogItem) return;
    if (!canOpenFilePreview(openWithDialogItem)) {
      setOpenWithDialogItem(null);
      showAppToast({
        dedupeKey: `preview-no-artifact-${openWithDialogItem.id}`,
        title: t("preview.noArtifact"),
        tone: "info",
      });
      return;
    }
    if (remember) {
      safeSetLocalStorage(getFileOpenWithStorageKey(openWithDialogItem), value);
      showFeedback(t("preview.saved"), "success");
    }
    setPreviewState({ itemId: openWithDialogItem.id, openWith: value });
    setOpenWithDialogItem(null);
  };
  const showItemDetails = (item: DriveItem) => {
    setFocusedItemId(item.id);
    openDetailsPanel(item.id);
  };
  const shareItems = (items: DriveItem[]) => {
    const actionItems = getActionItems(items).filter((item) => !item.archivedAt);
    if (actionItems.length === 0) {
      showFeedback(t("app.noSelection"), "warning");
      return;
    }
    setSelected(actionItems.map((item) => item.id));
    setFocusedItemId(null);
    setDetailsOpen(false);
    setShareOpen(true);
  };
  const drivePermissions = useMemo(
    () =>
      resolveDrivePermissions({
        spaceScope,
        user: activeUser,
        workspaceId,
      }),
    [activeUser, spaceScope, workspaceId],
  );
  const createMenuItems: AppMenuItem[] = drivePermissions.canCreate
    ? [
        { icon: <LocalIcon name="folder" size={15} />, label: t("actions.newFolder"), disabled: workspaceBlocking || creatingFolder, onClick: createFolder, value: "new-folder" },
        { icon: <LocalIcon name="document" size={15} />, label: t("actions.newTextFile"), onClick: () => createGeneratedFile("txt"), value: "new-text" },
        { icon: <LocalIcon name="document" size={15} />, label: t("actions.newMarkdownFile"), onClick: () => createGeneratedFile("md"), value: "new-markdown" },
        { icon: <LocalIcon name="document" size={15} />, label: t("actions.newWordFile"), onClick: () => createGeneratedFile("doc"), value: "new-word" },
        { icon: <LocalIcon name="grid" size={15} />, label: t("actions.newCsvFile"), onClick: () => createGeneratedFile("csv"), value: "new-csv" },
        { icon: <LocalIcon name="code" size={15} />, label: t("actions.newJsonFile"), onClick: () => createGeneratedFile("json"), value: "new-json" },
        { icon: <LocalIcon name="upload" size={15} />, label: t("app.upload"), onClick: triggerUpload, separatorBefore: true, value: "upload" },
      ]
    : [];
  const toolbarActionTargets = selectedItems.length > 0 ? selectedItems : focusedItem ? [focusedItem] : activeItem ? [activeItem] : [];
  const toolbarHasActionTarget = toolbarActionTargets.length > 0;
  const toolbarCanModifyTargets =
    toolbarHasActionTarget &&
    toolbarActionTargets.every((item) => drivePermissions.canModifyItem(item));
  const toolbarCanDeleteTargetsPermanently =
    toolbarHasActionTarget &&
    toolbarActionTargets.every((item) =>
      drivePermissions.canDeleteItemPermanently(item),
    );
  const toolbarCanUseClipboard = toolbarHasActionTarget && activeNavForView !== "trash" && toolbarActionTargets.every((item) => !item.archivedAt);
  const toolbarPasteMenuItems: AppMenuItem[] = drivePermissions.canCreate && canPasteClipboard
    ? [{ icon: <LocalIcon name="paste" size={15} />, label: t("actions.paste"), onClick: pasteClipboard, value: "paste" }]
    : [];
  const toolbarSelectionMenuItems: AppMenuItem[] = [
    { icon: <LocalIcon name="link" size={15} />, label: t("actions.copyLink"), onClick: () => copyItemsLink(toolbarActionTargets), disabled: !toolbarHasActionTarget, value: "copy-link" },
    ...(drivePermissions.canCreate
      ? [{ icon: <LocalIcon name="copy" size={15} />, label: t("actions.copy"), onClick: () => copyItems(toolbarActionTargets), disabled: !toolbarCanUseClipboard, value: "copy" }]
      : []),
    ...(toolbarCanModifyTargets
      ? [{ icon: <LocalIcon name="cut" size={15} />, label: t("actions.cut"), onClick: () => cutItems(toolbarActionTargets), disabled: !toolbarCanUseClipboard, value: "move" }]
      : []),
    ...toolbarPasteMenuItems,
    ...(activeNavForView === "trash"
      ? [
          ...(toolbarCanModifyTargets
            ? [{ icon: <LocalIcon name="restore" size={15} />, label: t("actions.restore"), onClick: () => restoreItems(toolbarActionTargets), disabled: !toolbarHasActionTarget || restorePending, value: "restore" }]
            : []),
          ...(toolbarCanDeleteTargetsPermanently
            ? [{ icon: <LocalIcon name="trash" size={15} />, label: t("actions.deletePermanently"), onClick: () => deletePermanentlyItems(toolbarActionTargets), disabled: !toolbarHasActionTarget || permanentDeletePending, separatorBefore: true, tone: "danger" as const, value: "delete" }]
            : []),
        ]
      : [
          ...(toolbarCanModifyTargets
            ? [{ icon: <LocalIcon name="trash" size={15} />, label: t("actions.archive"), onClick: () => archiveItems(toolbarActionTargets), disabled: !toolbarHasActionTarget || archivePending, separatorBefore: true, tone: "danger" as const, value: "archive" }]
            : []),
          { icon: <LocalIcon name="info" size={15} />, label: t("app.details"), onClick: () => openDetailsPanel(toolbarActionTargets[0]?.id), disabled: !toolbarHasActionTarget, value: "details" },
        ]),
  ];
  const sortMenuItems: AppMenuItem[] = [
    { checked: searchFilters.sortBy === "updatedAt" && searchFilters.sortDirection === "desc", icon: <LocalIcon name="clock" size={15} />, label: t("filters.sortUpdatedDesc"), onClick: () => applyDriveSort("updatedAt", "desc"), value: "updatedAt:desc" },
    { checked: searchFilters.sortBy === "updatedAt" && searchFilters.sortDirection === "asc", icon: <LocalIcon name="clock" size={15} />, label: t("filters.sortUpdatedAsc"), onClick: () => applyDriveSort("updatedAt", "asc"), value: "updatedAt:asc" },
    { checked: searchFilters.sortBy === "name" && searchFilters.sortDirection === "asc", icon: <LocalIcon name="abc" size={15} />, label: t("filters.sortNameAsc"), onClick: () => applyDriveSort("name", "asc"), value: "name:asc" },
    { checked: searchFilters.sortBy === "name" && searchFilters.sortDirection === "desc", icon: <LocalIcon name="abc" size={15} />, label: t("filters.sortNameDesc"), onClick: () => applyDriveSort("name", "desc"), value: "name:desc" },
    { checked: searchFilters.sortBy === "sizeBytes" && searchFilters.sortDirection === "desc", icon: <LocalIcon name="file" size={15} />, label: t("filters.sortSizeDesc"), onClick: () => applyDriveSort("sizeBytes", "desc"), value: "sizeBytes:desc" },
    { checked: searchFilters.sortBy === "sizeBytes" && searchFilters.sortDirection === "asc", icon: <LocalIcon name="file" size={15} />, label: t("filters.sortSizeAsc"), onClick: () => applyDriveSort("sizeBytes", "asc"), value: "sizeBytes:asc" },
    { checked: searchFilters.sortBy === "createdAt" && searchFilters.sortDirection === "desc", icon: <LocalIcon name="calendar" size={15} />, label: t("filters.sortCreatedDesc"), onClick: () => applyDriveSort("createdAt", "desc"), value: "createdAt:desc" },
    { checked: searchFilters.sortBy === "createdAt" && searchFilters.sortDirection === "asc", icon: <LocalIcon name="calendar" size={15} />, label: t("filters.sortCreatedAsc"), onClick: () => applyDriveSort("createdAt", "asc"), value: "createdAt:asc" },
  ];
  const openSettings = () => {
    activateNav("settings");
    setCurrentFolderId(null);
    setSelected([]);
    setRenamingItemId(null);
    setFocusedItemId(null);
    setDetailsOpen(false);
    setSidebarOpen(false);
  };
  const logout = () => {
    void logoutLocalUser().catch(() => undefined).finally(() => {
      clearStoredAuthToken();
      router.replace("/login");
    });
  };
  const dropHandlers = useDriveDrop({ enabled: drivePermissions.canCreate && !workspaceBlocking && activeModule === "drive" && activeNavForView === "drive" && !query.trim() && !hasSearchFilters,
    items: driveItems, selected, currentFolderId,
    onMove: (items, folderId) => void moveItemsToFolder(items, folderId),
    onUpload: (files, folderId) => void uploadDroppedFiles(files, folderId, driveItems.filter((item) => item.parentId === folderId)).catch((error) => showFeedback(getApiFeedback(error, "app.uploadFailed"), "error")),
  });
  const isFileDragOver = dropHandlers["data-drive-file-drag-over"] === "true";
  const collectionEmpty = !workspaceBusy && activeModule === "drive" && filteredFiles.length === 0 && !query.trim() && !hasSearchFilters;

  return <div {...dropHandlers} className="drive-shell" data-theme={themeMode} style={createDriveThemeVariables(palette) as React.CSSProperties}>
      {isFileDragOver ? (
        <div className="drive-file-drop-overlay" aria-live="polite">
          <div className="drive-file-drop-overlay-card">
            <LocalIcon name="upload" size={24} />
            <strong>{t("app.upload")}</strong>
          </div>
        </div>
      ) : null}
      <a className="drive-skip-link" href="#drive-main-content">{t("app.skipToMain")}</a>
      <AppHeader currentUser={activeUser} activeScopeLabel={searchScopeLabel} searchLoading={searchLoading} searchResultCount={serverSearchActive ? searchTotal : filteredFiles.length} searchResults={filteredFiles} brandLogo={brandLogo} onOpenSearchResult={openSearchResult} onOpenAdmin={openAdmin} onLogout={logout} onOpenSettings={openSettings} onRefresh={refreshWorkspace} onToggleTheme={() => setThemePreference(themeMode === "dark" ? "light" : "dark")} palette={palette} query={query} refreshing={workspaceRefreshing} setQuery={setQuery} showSearch={activeModule === "drive"} sidebarOpen={sidebarOpen} siteName={resolvePublicSiteName(siteSettings.siteName)} themeMode={themeMode} openSidebar={() => setSidebarOpen(true)} />

      <div className="drive-main-grid" style={{
      "--drive-grid-columns": "var(--drive-ui-sidebar-width) minmax(0, 1fr)"
    } as React.CSSProperties}>
        <Sidebar activeNav={activeNavForView} currentFolderId={currentFolderId} directoryItems={driveItems} folderPath={folderPath} rootLabel={currentSpaceRootLabel} workspaceLabel={currentWorkspaceName} onNavigateFolder={id => {
        navigateFolderPath(id);
        setSidebarOpen(false);
      }} onNavigateRoot={openRoot} onSelectPersonalSpace={() => selectSpaceScope("personal")} palette={palette} sidebarOpen={sidebarOpen} spaceScope={spaceScope} storageUsage={storageUsage} onSelectWorkspaceSpace={() => selectSpaceScope("workspace")} setActiveNav={id => {
        activateNav(id);
        if (id !== "drive") setCurrentFolderId(null);
        setSelected([]);
        setRenamingItemId(null);
        setFocusedItemId(null);
        setDetailsOpen(false);
        setSidebarOpen(false);
      }} closeSidebar={() => setSidebarOpen(false)} />

        <main id="drive-main-content" tabIndex={-1} className="drive-workspace" inert={sidebarOpen || undefined}>
          <div className="drive-workspace-scroll" data-details-open={showDetailsPanel ? "true" : undefined}>
              {activeModule !== "settings" ? (
                <WorkspaceBar
                  activeNav={activeNavForView}
                  canCreate={drivePermissions.canCreate}
                  canShare={drivePermissions.canCreateShare}
                  collectionEmpty={collectionEmpty}
                  createMenuItems={createMenuItems}
                  filterPanel={activeModule === "drive" && filtersActive ? (
                    <DriveFilterPanel
                      filters={searchFilters}
                      id="drive-filter-panel"
                      onChange={setSearchFilters}
                      onClear={resetFilterValues}
                      onClose={toggleFilters}
                      palette={palette}
                    />
                  ) : null}
                  filterPanelOpen={filtersActive}
                  filtersActive={filtersActive || hasSearchFilters}
                  folderPath={folderPath}
                  hasActionTarget={toolbarHasActionTarget}
                  onClearSelection={clearSelection}
                  onDownloadSelection={() => downloadItems(toolbarActionTargets)}
                  onNavigateFolder={navigateFolderPath}
                  onNavigateRoot={openRoot}
                  onRefresh={refreshWorkspace}
                  onShareSelection={() => shareItems(toolbarActionTargets)}
                  onToggleFilters={toggleFilters}
                  onTriggerUpload={triggerUpload}
                  operationPending={fileMutationPending || creatingFolder}
                  palette={palette}
                  refreshing={workspaceRefreshing}
                  rootLabel={currentSpaceRootLabel}
                  selectionCount={selectedItems.length}
                  selectionMenuItems={toolbarSelectionMenuItems}
                  setViewMode={setDirectoryViewMode}
                  sortMenuItems={sortMenuItems}
                  viewMode={viewMode}
                />
              ) : null}
              <WorkspaceRefreshStatus
                onRetry={() => void refreshWorkspace()}
                palette={palette}
                refreshing={workspaceRefreshing}
                summary={workspaceRefreshSummary}
              />

            <div className="drive-workspace-content" data-details-open={showDetailsPanel ? "true" : undefined}>
              <MotionSurface key={`${activeModule}-${currentFolderId ?? "root"}`} preset="surface" aria-busy={workspaceBusy} className="drive-workspace-body">
                {showSettingsSkeleton ? <WorkspaceSkeleton activeModule={activeModule} palette={palette} viewMode={viewMode} /> : showWorkspaceLoader ? activeModule === "drive" ? <DriveFileCollectionSkeleton palette={palette} viewMode={viewMode} /> : <LdrsLoadingState label={t("app.syncing")} palette={palette} minHeight="min(420px, calc(100dvh - 180px))" size={30} /> : <>
                    {activeModule === "drive" && activeNavForView === "tags" ? (
                      <DriveTagsBar
                        activeTagId={activeTagId}
                        allTaggedCount={allTaggedCount}
                        canCreateTags={drivePermissions.canCreateTags}
                        canManageTags={drivePermissions.canManageTags}
                        onOpenCreate={() => setTagManageOpen(true)}
                        onOpenManage={() => setTagManageOpen(true)}
                        onSelectTag={setActiveTagId}
                        palette={palette}
                        tags={fileTags}
                      />
                    ) : null}
                    {activeModule === "drive" ? <FilesModule onKeyboardAction={(action, items) => { if (action === "copy") copyItems(items); else if (action === "cut") cutItems(items); else if (activeNavForView === "trash") deletePermanentlyItems(items); else archiveItems(items); }} activeNav={activeNavForView} canCreate={drivePermissions.canCreate} canDeleteItemPermanently={drivePermissions.canDeleteItemPermanently} canEditContent={drivePermissions.canEditContent} canLoadMore={searchCanLoadMore} canModifyItem={drivePermissions.canModifyItem} canPaste={drivePermissions.canCreate && canPasteClipboard} canShare={drivePermissions.canCreateShare} createMenuItems={createMenuItems} destructivePending={{ archive: archivePending, delete: permanentDeletePending, restore: restorePending }} currentFolderId={currentFolderId} error={serverSearchActive ? searchError : filesError} hasQuery={query.trim().length > 0 || hasSearchFilters} items={filteredFiles} loadingMore={searchLoadingMore} onArchiveItem={item => archiveItems([item])} onBlankGoRoot={openRoot} onBlankGoUp={goUp} onBlankPaste={pasteClipboard} onBlankRefresh={refreshWorkspace} onBlankSelect={clearSelection} onCancelRenameItem={cancelRenameItem} onClearSearch={clearSearchContext} onCommitRenameItem={commitRenameItem} onDeletePermanentlyItem={item => deletePermanentlyItems([item])} onLoadMore={loadMoreSearchResults} onRestoreItem={item => restoreItems([item])} onCopyItem={item => copyItemsLink([item])} onCopyNodeItem={copyItem} onDownloadItem={item => downloadItems([item])} onEditItem={editItem} onCutItem={moveItem} onRenameItem={requestRenameItem} onRetrySearch={retrySearch} onSetViewMode={setDirectoryViewMode} onShareItem={item => {
                setSelected([item.id]);
                setShareOpen(true);
              }} onShowDetailsItem={showItemDetails} goUp={goUp} openPreview={openPreview} palette={palette} renamingItemId={renamingItemId} searchLoading={searchLoading} selected={selected} sourceItems={fileModuleSourceItems} openFolder={openFolder} sortBy={searchFilters.sortBy} sortDirection={searchFilters.sortDirection} onSortChange={applyDriveSort} toggleSelected={toggleSelected} toggleStar={toggleStar} viewMode={viewMode} /> : null}
                    {activeModule === "links" ? (
                      <LinksModule
                        allowPermanent={shareSettings?.allowPermanent ?? true}
                        error={linksError}
                        isAdmin={isAdminUser(activeUser)}
                        links={registeredShares}
                        maxExpiresDays={shareSettings?.maxExpiresDays ?? 365}
                        onBatchCloseLinks={batchCloseShareLinks}
                        onCloseLink={closeShareLink}
                        onCopyLink={copyShareLink}
                        onRenewLink={renewShareLink}
                        palette={palette}
                        sourceItems={allKnownItems}
                      />
                    ) : null}
                    {activeModule === "transfers" ? <TransfersModule attentionRequestKey={transfersAttentionRequestKey} controllableTransferIds={controllableTransferIds} onAttentionRequestHandled={clearTransfersAttentionRequest} onCancelTransfer={cancelUploadTransfer} onDeleteTransfer={deleteTransferRow} onPauseTransfer={pauseUploadTransfer} onResumeTransfer={resumeUploadTransfer} onRetryTransfer={retryUploadTransfer} palette={palette} rows={visibleTransferRows} /> : null}
                    {activeModule === "settings" ? (
                      <DriveSettingsWorkspace
                        currentUser={activeUser}
                        languageOptions={languageOptions}
                        locale={locale}
                        onLogout={logout}
                        onUserUpdated={setProfileUserOverride}
                        palette={palette}
                        setLocale={setLocale}
                        setThemePreference={setThemePreference}
                        setTimeZonePreference={setTimeZonePreference}
                        storageUsage={storageUsage}
                        themePreference={themePreference}
                        timeZone={timeZone}
                        timeZonePreference={timeZonePreference}
                        workspaceId={workspaceId}
                      />
                    ) : null}
                  </>}
              </MotionSurface>
              {showDetailsPanel && workspaceLoading ? <div className="drive-details-panel">
                  <LdrsLoadingState compact label={t("app.syncing")} palette={palette} minHeight="100%" size={24} />
                </div> : null}
              {showDetailsPanel && !workspaceLoading ? <DetailsPanel activeItem={activeItem} availableTags={fileTags} canRestoreVersion={drivePermissions.canEditContent} canShare={drivePermissions.canCreateShare} focusedItem={focusedItem} currentFolderId={currentFolderId} folderPath={folderPath} isAdmin={drivePermissions.canManageStorage} selectedItems={selectedItems} palette={palette} close={closeDetailsPanel} onCreateAndAssignTag={drivePermissions.canCreateTags && drivePermissions.canAssignTags ? handleCreateAndAssignTag : undefined} onDownloadItems={downloadItems} onFolderMountUpdated={() => void refreshDriveItems()} onOpenLinks={openLinks} onPreviewItem={(item) => openPreview(item.id)} onShareItems={drivePermissions.canCreateShare ? shareItems : undefined} onUpdateItemTags={drivePermissions.canAssignTags ? handleUpdateItemTags : undefined} quickActionMenuItems={toolbarSelectionMenuItems} onVersionRestored={() => void Promise.all([refreshDriveItems(), refreshStorageUsage()])} sourceItems={allKnownItems} workspaceId={workspaceId} /> : null}
            </div>
          </div>
          <WorkspaceNotificationStack closeLabel={t("app.close")} palette={palette} />
        </main>
      </div>

      <DriveHiddenFileInput inputRef={uploadInputRef} onCancel={handleUploadPickerCancel} onChange={handleUploadFiles} />
      <UploadConflictDialogs
        discardOpen={uploadConflictDiscardOpen}
        onCancelDiscard={cancelUploadConflictDiscard}
        onConfirmDiscard={confirmUploadConflictDiscard}
        onDismissPrompt={dismissUploadConflictPrompt}
        onSelect={resolveUploadConflictPrompt}
        palette={palette}
        prompt={uploadConflictPrompt}
      />
      <DriveDestructiveDialogs deleteItems={permanentDeleteItems} deleteOpen={permanentDeleteOpen} deletePending={permanentDeletePending} extensionPending={extensionRenamePending} extensionPrompt={extensionRenamePrompt} onCancelDelete={cancelPermanentDelete} onCancelExtension={cancelExtensionRename} onCancelRestoreToRoot={cancelRestoreToRoot} onConfirmDelete={() => void confirmPermanentDelete()} onConfirmExtension={confirmExtensionRename} onConfirmRestoreToRoot={() => void confirmRestoreToRoot()} palette={palette} restoreToRootItems={restoreToRootItems} restoreToRootOpen={restoreToRootOpen} restoreToRootPending={restoreToRootPending} />
      <DriveShareDialog currentDirectoryItems={currentDirectoryItems} currentFolder={currentFolder} onClose={() => setShareOpen(false)} onShareCreated={share => {
      setRegisteredShares(current => [share, ...current.filter(item => item.token !== share.token)]);
      setLinksError(null);
      void refreshShares();
    }} open={shareOpen} palette={palette} policyLoadError={shareSettingsError} rootTitle={currentSpaceRootLabel} selectedItems={selectedItems} sourceItems={allKnownItems} themeMode={themeMode} workspaceId={workspaceId ?? undefined} workspaceSettings={shareSettings} />
      <DriveFilePreviewDialog
        adjacentItems={filteredFiles.filter(
          (candidate) => getItemKind(candidate) !== "folder" && !candidate.archivedAt,
        )}
        canEditContent={drivePermissions.canEditContent}
        canRestoreVersion={drivePermissions.canEditContent}
        onNavigate={(item) => { setSelected([item.id]); setPreviewState({ itemId: item.id, openWith: getPreviewOpenWith(item) }); }}
        item={previewItem}
        itemId={previewState?.itemId ?? null}
        locale={locale}
        onClose={closePreview}
        onSaved={() => void Promise.all([refreshDriveItems(), refreshStorageUsage()])}
        open={Boolean(previewState)}
        openWith={previewState?.openWith ?? null}
        palette={palette}
        workspaceId={workspaceId}
      />
      <FileOpenWithDialog
        item={openWithDialogItem}
        onClose={() => setOpenWithDialogItem(null)}
        onSelect={selectOpenWith}
        open={Boolean(openWithDialogItem)}
        options={openWithOptions}
        palette={palette}
      />
      <FileTagManageDialog
        canCreateTags={drivePermissions.canCreateTags}
        canManageTags={drivePermissions.canManageTags}
        onClose={() => setTagManageOpen(false)}
        onCreateTag={handleCreateTag}
        onDeleteTag={handleDeleteTag}
        onMergeTag={handleMergeTag}
        onUpdateTag={handleUpdateTag}
        open={tagManageOpen}
        palette={palette}
        tags={fileTags}
        themeMode={themeMode}
      />
      {activeModule !== "transfers" && activeNav !== "settings" ? (
        <DriveUploadHud
          locale={locale}
          onOpenFailedTransfers={openFailedTransfers}
          onOpenTransfers={openTransfers}
          palette={palette}
          rows={visibleTransferRows}
        />
      ) : null}
      <MotionPresence show={bootLoading && bootLoadingStage !== null} preset="fade">
        {bootLoadingStage ? <AppLoading label={t(bootLoadingStage === "progress" ? "app.loading" : "app.syncing")} palette={palette} stage={bootLoadingStage} viewMode={viewMode} /> : null}
      </MotionPresence>
    </div>;
}
