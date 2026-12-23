"use client";

import { useLocale, useTimeZone, useTranslations } from "@/i18n/react";
import { useDriveRovingFocus } from "@/components/drive/use-drive-roving-focus";
import { useEffect, useMemo, useState } from "react";
import { MotionLayoutGroup, MotionList } from "@/components/ui/motion";
import { AppContextMenu, type AppContextMenuPosition } from "@/components/ui/app-context-menu";
import type { AppMenuItem } from "@/components/ui/app-menu";
import { DriveItemPreview } from "@/components/ui/drive-item-preview";
import { InlineRenameInput } from "@/components/ui/inline-rename-input";
import {
  DriveFileCollectionStateView,
  type DriveFileCollectionStateAction,
} from "@/components/drive/file-collection-state";
import { resolveDriveFileCollectionState } from "@/components/drive/file-collection-state-model";
import {
  DriveFileMoreActionsMenu,
  DriveFileSelectBox,
  DriveTableSortHeader,
} from "@/components/drive/file-list-controls";
import {
  DRIVE_GRID_ESTIMATED_ROW_SIZE,
  DRIVE_GRID_GAP,
  DRIVE_TABLE_HEADER_SIZE,
  DRIVE_TABLE_MOBILE_HEADER_SIZE,
  DRIVE_TABLE_MOBILE_ROW_SIZE,
  DRIVE_TABLE_ROW_SIZE,
  focusVirtualDriveItem,
  getDriveGridColumnCount,
  getRenderedDriveGridColumnCount,
  measureDriveGridRowSize,
} from "@/components/drive/drive-file-virtualization";
import { useDriveVirtualRange } from "@/components/drive/use-drive-virtual-range";
import {
  formatDriveItemModified,
  formatFileSize,
  getItemKind,
  sumDriveItemSizes,
  type DriveItem,
  type Locale,
  type Palette,
} from "@/features/file/model";
import { buildFileActionItems } from "@/components/drive/file-action-items";
import { preventDriveEntryTextSelection } from "@/features/file/drive-entry-events";
import { LocalIcon, StatusPill, ToolButton } from "./drive-primitives";
import { formatDriveItemDate, getFilePathHint } from "./drive-files-helpers";
import { handleDriveItemKeyDown, resolveDriveSelectionExtension } from "./drive-files-keyboard";
import type { DriveSortBy, DriveSortDirection } from "./drive-search-model";

const buttonTypeAttr: { type?: "button" } = {
  type: "button",
};

type FileAction = (item: DriveItem) => void;

type FileSelectionHandlers = {
  extendKeyboardSelection: (currentId: string, key: string, columnCount: number, extend?: boolean) => string | null;
  onSelectItem: (event: React.MouseEvent, item: DriveItem) => void;
  onSelectItemCheckbox: (item: DriveItem, checked: boolean) => void;
  selectSingleItem: (id: string) => void;
};

export type FilesModuleProps = {
  onKeyboardAction?: (action: "copy" | "cut" | "delete", items: DriveItem[]) => void;
  activeNav: string;
  canCreate?: boolean;
  canDeleteItemPermanently?: (item: DriveItem) => boolean;
  canEditContent?: boolean;
  canModifyItem?: (item: DriveItem) => boolean;
  canShare?: boolean;
  createMenuItems: AppMenuItem[];
  currentFolderId: string | null;
  canLoadMore?: boolean;
  canPaste: boolean;
  destructivePending?: { archive: boolean; delete: boolean; restore: boolean };
  error: string | null;
  goUp: () => void;
  hasQuery: boolean;
  items: DriveItem[];
  loadingMore?: boolean;
  searchLoading?: boolean;
  onArchiveItem: FileAction;
  onBlankGoRoot: () => void;
  onBlankGoUp: () => void;
  onBlankPaste: () => void;
  onBlankSelect: () => void;
  onBlankRefresh: () => void;
  onCancelRenameItem: () => void;
  onClearSearch?: () => void;
  onRetrySearch?: () => void;
  onCommitRenameItem: (item: DriveItem, name: string) => boolean | Promise<boolean>;
  onCopyItem: FileAction;
  onCopyNodeItem: FileAction;
  onDownloadItem: FileAction;
  onEditItem: FileAction;
  onDeletePermanentlyItem: FileAction;
  onLoadMore?: () => void;
  onCutItem: FileAction;
  onRenameItem: FileAction;
  onRestoreItem: FileAction;
  onSetViewMode: (mode: "list" | "grid") => void;
  onShareItem: FileAction;
  onShowDetailsItem: FileAction;
  onSortChange: (sortBy: DriveSortBy, sortDirection: DriveSortDirection) => void;
  openFolder: (id: string) => void;
  openPreview: (id: string) => void;
  palette: Palette;
  renamingItemId: string | null;
  selected: string[];
  sourceItems: DriveItem[];
  sortBy: DriveSortBy;
  sortDirection: DriveSortDirection;
  toggleSelected: (id: string, checked: boolean) => void;
  toggleStar: (id: string) => void;
  viewMode: "list" | "grid";
};

export function FilesModule({
  onKeyboardAction,
  activeNav,
  canCreate = true,
  canDeleteItemPermanently,
  canEditContent = true,
  canModifyItem,
  canShare = true,
  createMenuItems,
  currentFolderId,
  canLoadMore,
  canPaste,
  destructivePending,
  error,
  goUp,
  hasQuery,
  items,
  loadingMore,
  searchLoading = false,
  onArchiveItem,
  onBlankGoRoot,
  onBlankGoUp,
  onBlankPaste,
  onBlankSelect,
  onBlankRefresh,
  onCancelRenameItem,
  onClearSearch,
  onRetrySearch,
  onCommitRenameItem,
  onCopyItem,
  onCopyNodeItem,
  onDownloadItem,
  onEditItem,
  onDeletePermanentlyItem,
  onLoadMore,
  onCutItem,
  onRenameItem,
  onRestoreItem,
  onSetViewMode,
  onShareItem,
  onShowDetailsItem,
  onSortChange,
  openFolder,
  openPreview,
  palette,
  renamingItemId,
  selected,
  sourceItems,
  sortBy,
  sortDirection,
  toggleSelected,
  toggleStar,
  viewMode,
}: FilesModuleProps) {
  const t = useTranslations();
  const [blankContextMenu, setBlankContextMenu] = useState<AppContextMenuPosition | null>(null);
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const collectionState = resolveDriveFileCollectionState({
    activeNav,
    currentFolderId,
    error,
    hasQuery,
    itemCount: items.length,
    searchLoading,
  });
  const blankNavigationItems = [
    currentFolderId ? { icon: <LocalIcon name="arrow_up" size={15} />, label: t("files.parentDirectory"), onClick: onBlankGoUp, value: "go-up" } : null,
    currentFolderId ? { icon: <LocalIcon name="house" size={15} />, label: t("actions.goRoot"), onClick: onBlankGoRoot, value: "go-root" } : null,
  ].filter(Boolean) as AppMenuItem[];
  const blankCreateItems = canCreate
    ? createMenuItems.map((item, index) => ({
        ...item,
        separatorBefore: index === 0 && blankNavigationItems.length > 0 ? true : item.separatorBefore,
      }))
    : [];
  const blankPasteItem: AppMenuItem | null = canCreate && canPaste ? {
    icon: <LocalIcon name="paste" size={15} />,
    label: t("actions.paste"),
    onClick: onBlankPaste,
    value: "paste",
  } : null;
  const blankMenuItems: AppMenuItem[] = [
    ...blankNavigationItems,
    ...blankCreateItems,
    ...(blankPasteItem ? [blankPasteItem] : []),
    { icon: <LocalIcon name="refresh" size={15} />, label: t("app.refresh"), onClick: onBlankRefresh, value: "refresh" },
    { icon: <LocalIcon name="list" size={15} />, label: t("actions.listView"), onClick: () => onSetViewMode("list"), separatorBefore: true, disabled: viewMode === "list", value: "view-list" },
    { icon: <LocalIcon name="grid" size={15} />, label: t("actions.gridView"), onClick: () => onSetViewMode("grid"), disabled: viewMode === "grid", value: "view-grid" },
  ];

  const openBlankContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || isDriveBlankMenuIgnored(target)) return;
    event.preventDefault();
    event.stopPropagation();
    setBlankContextMenu({ x: event.clientX, y: event.clientY });
  };
  const clearBlankSelection = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || isDriveBlankMenuIgnored(target)) return;
    onBlankSelect();
    setSelectionAnchorId(null);
  };
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const selectSingleItem = (id: string) => {
    selected.forEach((selectedId) => {
      if (selectedId !== id) toggleSelected(selectedId, false);
    });
    if (!selectedSet.has(id)) toggleSelected(id, true);
    setSelectionAnchorId(id);
  };
  const handleItemSelection = (event: React.MouseEvent, item: DriveItem) => {
    const visibleIds = items.map((candidate) => candidate.id);
    if (event.shiftKey && selectionAnchorId) {
      const anchorIndex = visibleIds.indexOf(selectionAnchorId);
      const targetIndex = visibleIds.indexOf(item.id);
      if (anchorIndex >= 0 && targetIndex >= 0) {
        const [start, end] = anchorIndex < targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex];
        visibleIds.slice(start, end + 1).forEach((id) => {
          if (!selectedSet.has(id)) toggleSelected(id, true);
        });
        return;
      }
    }
    if (event.ctrlKey || event.metaKey) {
      toggleSelected(item.id, !selectedSet.has(item.id));
      setSelectionAnchorId(item.id);
      return;
    }
    selectSingleItem(item.id);
  };
  const handleCheckboxSelection = (item: DriveItem, checked: boolean) => {
    toggleSelected(item.id, checked);
    setSelectionAnchorId(item.id);
  };
  const extendKeyboardSelection = (currentId: string, key: string, columnCount: number, extend = true) => {
    const visibleIds = items.map((item) => item.id);
    const extension = resolveDriveSelectionExtension({
      anchorId: selectionAnchorId,
      columnCount,
      currentId,
      itemIds: visibleIds,
      key,
      viewMode,
    });
    if (!extension) return null;

    if (!extend) { setSelectionAnchorId(extension.focusId); return extension.focusId; }
    const nextSelected = new Set(extension.selectedIds);
    new Set([...selected, ...visibleIds]).forEach((id) => {
      const nextChecked = nextSelected.has(id);
      if (selectedSet.has(id) !== nextChecked) toggleSelected(id, nextChecked);
    });
    setSelectionAnchorId(extension.anchorId);
    return extension.focusId;
  };
  const handleModuleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.repeat) return;
    if ((event.target as HTMLElement).closest('input, textarea, select, [contenteditable=true], [role="menu"], [role="dialog"]')) return;
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const targets = items.filter((item) => selectedSet.has(item.id));
    if (command && !event.shiftKey && ["a", "c", "x", "v"].includes(key)) {
      event.preventDefault();
      if (key === "a") items.forEach((item) => { if (!selectedSet.has(item.id)) toggleSelected(item.id, true); });
      if (key === "v" && canCreate && canPaste) onBlankPaste();
      if (targets.length && activeNav !== "trash") {
        if (key === "c" && canCreate) onKeyboardAction?.("copy", targets);
        if (key === "x" && targets.every((item) => canModifyItem ? canModifyItem(item) : true)) onKeyboardAction?.("cut", targets);
      }
      return;
    }
    if (!command && !event.shiftKey) {
      if (event.key === "Delete" && targets.length) {
        const allowedDelete =
          activeNav === "trash"
            ? targets.every((item) => canDeleteItemPermanently ? canDeleteItemPermanently(item) : true)
            : targets.every((item) => canModifyItem ? canModifyItem(item) : true);
        if (allowedDelete) {
          event.preventDefault();
          if (!destructivePending?.archive && !destructivePending?.delete) onKeyboardAction?.("delete", targets);
        }
      }
      const focused = items.find((item) => item.id === (event.target as HTMLElement).closest<HTMLElement>("[data-drive-item-id]")?.dataset.driveItemId);
      if (
        event.key === "F2" &&
        focused &&
        activeNav !== "trash" &&
        (canModifyItem ? canModifyItem(focused) : true)
      ) {
        event.preventDefault();
        onRenameItem(focused);
      }
    }
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      selected.length === 0 ||
      document.querySelector('.drive-details-panel, [role="menu"], [role="dialog"], [role="alertdialog"]')
    ) return;
    event.preventDefault();
    onBlankSelect();
    setSelectionAnchorId(null);
  };
  const retryActiveCollection = hasQuery && onRetrySearch ? onRetrySearch : onBlankRefresh;
  const collectionStateActions: DriveFileCollectionStateAction[] = collectionState === "error"
    ? [{ icon: "refresh", label: t("app.errorBoundary.retry"), onClick: retryActiveCollection, primary: true, tone: "accent" }]
    : collectionState === "search-empty"
      ? [
          ...(onClearSearch ? [{ icon: "cross" as const, label: t("app.searchClear"), onClick: onClearSearch, primary: true }] : []),
          { icon: "refresh", label: t("app.refresh"), onClick: onRetrySearch ?? onBlankRefresh, primary: !onClearSearch },
        ]
      : collectionState === "folder-empty" || collectionState === "root-empty"
        ? ["upload", "new-folder"]
            .map((value) => createMenuItems.find((action) => action.value === value && !action.disabled && action.onClick))
            .filter((action): action is AppMenuItem => Boolean(action))
            .map((action) => ({
              icon: action.value === "upload" ? "upload" as const : "folder" as const,
              label: String(action.label),
              onClick: action.onClick!,
              primary: action.value === "upload",
            }))
        : collectionState === "trash-empty" || collectionState === "collection-empty"
          ? [{ icon: "refresh", label: t("app.refresh"), onClick: onBlankRefresh, primary: false }]
          : [];

  return (
    <MotionLayoutGroup>
      <div className="drive-files-module" role="region" aria-label={t("nav.drive")} tabIndex={items.length === 0 ? 0 : -1} onClick={clearBlankSelection} onContextMenu={openBlankContextMenu} onKeyDown={handleModuleKeyDown}>
        {error && collectionState === "ready" ? (
          <div className="drive-error-banner">
            <StatusPill palette={palette} tone="risk">
              {error}
            </StatusPill>
            <ToolButton showLabel
              label={t("app.errorBoundary.retry")}
              onClick={retryActiveCollection}
              palette={palette}
              visual="surface"
            >
              <LocalIcon name="refresh" size={16} />
            </ToolButton>
          </div>
        ) : null}

        {collectionState !== "ready" ? (
          <DriveFileCollectionStateView
            actions={collectionStateActions}
            error={error}
            kind={collectionState}
            palette={palette}
            viewMode={viewMode}
          />
        ) : viewMode === "list" ? (
          <FileTable
            activeNav={activeNav}
            canCreate={canCreate}
            canDeleteItemPermanently={canDeleteItemPermanently}
            canEditContent={canEditContent}
            canModifyItem={canModifyItem}
            canShare={canShare}
            currentFolderId={currentFolderId}
            goUp={goUp}
            items={items}
            onArchiveItem={onArchiveItem}
            onCancelRenameItem={onCancelRenameItem}
            onCommitRenameItem={onCommitRenameItem}
            onCopyItem={onCopyItem}
            onCopyNodeItem={onCopyNodeItem}
            onDownloadItem={onDownloadItem}
            onEditItem={onEditItem}
            onDeletePermanentlyItem={onDeletePermanentlyItem}
            destructivePending={destructivePending}
            onCutItem={onCutItem}
            onRenameItem={onRenameItem}
            onRestoreItem={onRestoreItem}
            onShareItem={onShareItem}
            onShowDetailsItem={onShowDetailsItem}
            onSortChange={onSortChange}
            openFolder={openFolder}
            openPreview={openPreview}
            palette={palette}
            renamingItemId={renamingItemId}
            selected={selected}
            sourceItems={sourceItems}
            sortBy={sortBy}
            sortDirection={sortDirection}
            onSelectItem={handleItemSelection}
            onSelectItemCheckbox={handleCheckboxSelection}
            selectSingleItem={selectSingleItem}
            toggleSelected={toggleSelected}
            toggleStar={toggleStar}
            extendKeyboardSelection={extendKeyboardSelection}
          />
        ) : (
          <FileGrid
            activeNav={activeNav}
            canCreate={canCreate}
            canDeleteItemPermanently={canDeleteItemPermanently}
            canEditContent={canEditContent}
            canModifyItem={canModifyItem}
            canShare={canShare}
            currentFolderId={currentFolderId}
            goUp={goUp}
            items={items}
            onArchiveItem={onArchiveItem}
            onCancelRenameItem={onCancelRenameItem}
            onCommitRenameItem={onCommitRenameItem}
            onCopyItem={onCopyItem}
            onCopyNodeItem={onCopyNodeItem}
            onDownloadItem={onDownloadItem}
            onEditItem={onEditItem}
            onDeletePermanentlyItem={onDeletePermanentlyItem}
            destructivePending={destructivePending}
            onCutItem={onCutItem}
            onRenameItem={onRenameItem}
            onRestoreItem={onRestoreItem}
            onShareItem={onShareItem}
            onShowDetailsItem={onShowDetailsItem}
            openFolder={openFolder}
            openPreview={openPreview}
            palette={palette}
            renamingItemId={renamingItemId}
            selected={selected}
            sourceItems={sourceItems}
            onSelectItem={handleItemSelection}
            onSelectItemCheckbox={handleCheckboxSelection}
            selectSingleItem={selectSingleItem}
            toggleSelected={toggleSelected}
            toggleStar={toggleStar}
            extendKeyboardSelection={extendKeyboardSelection}
          />
        )}
        {canLoadMore && onLoadMore ? (
          <div className="drive-load-more-tools">
            <ToolButton showLabel
              disabled={loadingMore}
              isPending={loadingMore}
              label={t("files.loadMoreResults")}
              onClick={onLoadMore}
              palette={palette}
              visual="surface"
            >
              <LocalIcon name="arrow_down" size={17} />
            </ToolButton>
          </div>
        ) : null}
        <div className="drive-files-blank-zone" aria-hidden="true" />
        <AppContextMenu
          ariaLabel={t("actions.more")}
          items={blankMenuItems}
          onOpenChange={(open) => {
            if (!open) setBlankContextMenu(null);
          }}
          open={Boolean(blankContextMenu)}
          palette={palette}
          position={blankContextMenu}
        />
      </div>
    </MotionLayoutGroup>
  );
}

function isDriveBlankMenuIgnored(target: HTMLElement) {
  return Boolean(
    target.closest(
      [
        "button",
        "a",
        "input",
        "textarea",
        "select",
        "thead",
        "[role='button']",
        "[role='menu']",
        "[data-drive-entry]",
        ".icedr-menu",
        ".icedr-context-menu",
      ].join(","),
    ),
  );
}

function openItemSurface(item: DriveItem, openFolder: (id: string) => void, openPreview: (id: string) => void) {
  if (getItemKind(item) === "folder") openFolder(item.id);
  else openPreview(item.id);
}

function handleParentDirectoryKeyDown(event: React.KeyboardEvent, goUp: () => void) {
  if (event.target !== event.currentTarget || event.repeat) return;
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  goUp();
}

function FileTable({
  activeNav,
  canCreate = true,
  canDeleteItemPermanently,
  canEditContent = true,
  canModifyItem,
  canShare = true,
  currentFolderId,
  destructivePending,
  goUp,
  items,
  onArchiveItem,
  onCancelRenameItem,
  onCommitRenameItem,
  onCopyItem,
  onCopyNodeItem,
  onDownloadItem,
  onEditItem,
  onDeletePermanentlyItem,
  onCutItem,
  onRenameItem,
  onRestoreItem,
  onShareItem,
  onShowDetailsItem,
  onSortChange,
  openFolder,
  openPreview,
  palette,
  renamingItemId,
  selected,
  sourceItems,
  sortBy,
  sortDirection,
  onSelectItem,
  onSelectItemCheckbox,
  selectSingleItem,
  toggleSelected,
  toggleStar,
  extendKeyboardSelection,
}: Omit<
  FilesModuleProps,
  | "createMenuItems"
  | "error"
  | "hasQuery"
  | "canPaste"
  | "onBlankGoRoot"
  | "onBlankGoUp"
  | "onBlankPaste"
  | "onBlankSelect"
  | "onBlankRefresh"
  | "onSetViewMode"
  | "viewMode"
> & FileSelectionHandlers) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const timeZone = useTimeZone();
  const [contextMenu, setContextMenu] = useState<{ item: DriveItem; position: AppContextMenuPosition } | null>(null);
  const [compactTable, setCompactTable] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 940px)").matches
      : false,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia("(max-width: 940px)");
    const handleChange = () => setCompactTable(mediaQuery.matches);
    handleChange();
    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, []);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const allFileIds = items.map((item) => item.id);
  const allSelected = allFileIds.length > 0 && allFileIds.every((id) => selectedSet.has(id));
  const indeterminate = !allSelected && allFileIds.some((id) => selectedSet.has(id));
  const tableHeaderSize = compactTable ? DRIVE_TABLE_MOBILE_HEADER_SIZE : DRIVE_TABLE_HEADER_SIZE;
  const tableRowSize = compactTable ? DRIVE_TABLE_MOBILE_ROW_SIZE : DRIVE_TABLE_ROW_SIZE;
  const resetKey = `${activeNav}:${currentFolderId ?? "root"}:${compactTable ? "compact" : "wide"}`;
  const virtualRange = useDriveVirtualRange({
    contentOffset: tableHeaderSize + (currentFolderId ? tableRowSize : 0),
    estimateRowSize: tableRowSize,
    itemCount: items.length,
    resetKey,
  });
  const visibleItems = items.slice(virtualRange.startIndex, virtualRange.endIndex);
  const rovingFocus = useDriveRovingFocus(visibleItems);

  const buildActions = (item: DriveItem) => buildFileActionItems({
    destructivePending,
    item,
    onArchive: onArchiveItem,
    onCopy: onCopyItem,
    onCopyNode: onCopyNodeItem,
    onDeletePermanently: onDeletePermanentlyItem,
    onDownload: onDownloadItem,
    onEdit: onEditItem,
    onOpen: (item) => openItemSurface(item, openFolder, openPreview),
    onCut: onCutItem,
    onRename: onRenameItem,
    onRestore: onRestoreItem,
    onShare: onShareItem,
    onShowDetails: onShowDetailsItem,
    onToggleStar: () => toggleStar(item.id),
    palette,
    permissions: {
      canCopy: canCreate,
      canDeletePermanent: canDeleteItemPermanently
        ? canDeleteItemPermanently(item)
        : true,
      canEdit: canEditContent,
      canModify: canModifyItem ? canModifyItem(item) : true,
      canShare,
    },
    t,
  });

  const openContextMenu = (event: React.MouseEvent, item: DriveItem) => {
    event.preventDefault();
    event.stopPropagation();
    if (!selectedSet.has(item.id)) selectSingleItem(item.id);
    setContextMenu({ item, position: { x: event.clientX, y: event.clientY } });
  };
  const openContextMenuFromKeyboard = (item: DriveItem, target: HTMLElement) => {
    if (!selectedSet.has(item.id)) selectSingleItem(item.id);
    const rect = target.getBoundingClientRect();
    setContextMenu({ item, position: { x: rect.left + 24, y: rect.top + Math.min(rect.height, 32) } });
  };
  const focusVirtualItem = (itemId: string, target: HTMLElement) => {
    const scope = target.closest<HTMLElement>(".drive-files-module");
    focusVirtualDriveItem({
      itemId,
      items,
      scope,
      scrollToIndex: virtualRange.scrollToIndex,
    });
  };

  const renderItemRow = (item: DriveItem) => {
    const checked = selectedSet.has(item.id);
    const isRenaming = renamingItemId === item.id;
    const itemSize = formatFileSize(sumDriveItemSizes([item], sourceItems), locale);
    const pathHint = getFilePathHint(item);
    const kindLabel = t(`files.kind.${getItemKind(item)}`);
    const modifiedLabel = activeNav === "trash" && item.archivedAt
      ? formatDriveItemDate(item.archivedAt, locale, timeZone)
      : formatDriveItemModified(item, locale, timeZone);
    const createdLabel = formatDriveItemDate(item.createdAt, locale, timeZone);
    const actionItems = buildActions(item);

    return (
      <tr
        key={item.id}
        data-drive-entry
        {...rovingFocus(item.id)}
        draggable={activeNav === "drive" && !isRenaming}
        data-drive-item-id={item.id}
        data-motion-row
        data-selected={checked ? "" : undefined}
        onClick={(event) => onSelectItem(event, item)}
        onContextMenu={(event) => openContextMenu(event, item)}
        onDoubleClick={(event) => {
          event.preventDefault();
          openItemSurface(item, openFolder, openPreview);
        }}
        onKeyDown={(event) => handleDriveItemKeyDown(event, item, checked, openFolder, openPreview, onSelectItemCheckbox, (currentId, key) => extendKeyboardSelection(currentId, key, 1, event.shiftKey), openContextMenuFromKeyboard, focusVirtualItem)}
        onMouseDown={preventDriveEntryTextSelection}
      >
        <td>
          <DriveFileSelectBox checked={checked} label={t("files.selectItem", { name: item.name })} palette={palette} visible={false} onChange={(nextChecked) => onSelectItemCheckbox(item, nextChecked)} />
        </td>
        <td>
          <span className="drive-file-name-button" data-renaming={isRenaming ? "" : undefined}>
            <DriveItemPreview className="drive-row-preview" iconSize={24} item={item} palette={palette} variant="row" />
            {isRenaming ? (
              <InlineRenameInput
                ariaLabel={t("actions.rename")}
                cancelLabel={t("actions.cancel")}
                confirmLabel={t("actions.confirm")}
                onCancel={onCancelRenameItem}
                onCommit={(name) => onCommitRenameItem(item, name)}
                palette={palette}
                selectBaseName={Boolean(item.hasContent)}
                value={item.name}
              />
            ) : (
              <>
                <button
                  {...buttonTypeAttr}
                  className="drive-file-name-text drive-file-open-button icedr-truncate"
                  onClick={(event) => {
                    event.stopPropagation();
                    openItemSurface(item, openFolder, openPreview);
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                  title={item.name}
                >
                  {item.name}
                </button>
                {item.shared ? <LocalIcon name="user_group" size={15} color={palette.subtle} /> : null}
                {item.tags && item.tags.length > 0 ? (
                  <span className="drive-file-row-tags">
                    {item.tags.slice(0, 2).map((tag) => (
                      <span
                        className="drive-file-tag-pill"
                        data-tag-color={tag.color}
                        key={tag.id}
                        title={tag.name}
                      >
                        <span aria-hidden="true" className="drive-tag-dot" />
                        <span className="icedr-truncate">{tag.name}</span>
                      </span>
                    ))}
                    {item.tags.length > 2 ? (
                      <span className="drive-file-tag-overflow">
                        +{item.tags.length - 2}
                      </span>
                    ) : null}
                  </span>
                ) : null}
                <span className="drive-file-meta-text icedr-truncate">
                  <span className="drive-file-meta-kind">{kindLabel}</span>
                  <span className="drive-file-meta-size"> · {itemSize}</span>
                  {pathHint ? <span className="drive-file-meta-path"> · {pathHint}</span> : null}
                </span>
              </>
            )}
          </span>
        </td>
        <td>
          <span className="icedr-truncate">{item.owner?.trim() || "--"}</span>
        </td>
        <td className="drive-cell-size">{itemSize}</td>
        <td>{createdLabel}</td>
        <td>{modifiedLabel}</td>
        <td onClick={(event) => event.stopPropagation()}>
          <div className="drive-row-actions">
            <ToolButton className="drive-row-star-action" label={item.starred ? t("actions.unstar") : t("actions.star")} palette={palette} size="sm" onClick={() => toggleStar(item.id)}>
              <LocalIcon filled={item.starred} name="star" size={16} color={item.starred ? palette.primaryHover : palette.subtle} />
            </ToolButton>
            <DriveFileMoreActionsMenu
              actionItems={actionItems}
              palette={palette}
            />
          </div>
        </td>
      </tr>
    );
  };

  return (
    <>
      <MotionList key={resetKey} className="drive-table-shell" containerRef={virtualRange.hostRef}>
        <table className="drive-table icedr-select-parent" aria-label={t("app.refreshTarget.files")}>
          <colgroup>
            <col className="drive-col-select" />
            <col className="drive-col-name" />
            <col className="drive-col-owner" />
            <col className="drive-col-size" />
            <col className="drive-col-created" />
            <col className="drive-col-modified" />
            <col className="drive-col-actions" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">
                <DriveFileSelectBox checked={allSelected} indeterminate={indeterminate} label={t("files.selectAll")} palette={palette} onChange={(checked) => allFileIds.forEach((id) => toggleSelected(id, checked))} />
              </th>
              <DriveTableSortHeader
                active={sortBy === "name"}
                defaultDirection="asc"
                direction={sortDirection}
                label={t("files.name")}
                onSort={() => onSortChange("name", sortBy === "name" && sortDirection === "asc" ? "desc" : "asc")}
              />
              <th scope="col">{t("files.owner")}</th>
              <DriveTableSortHeader
                active={sortBy === "sizeBytes"}
                direction={sortDirection}
                label={t("files.size")}
                onSort={() => onSortChange("sizeBytes", sortBy === "sizeBytes" && sortDirection === "desc" ? "asc" : "desc")}
              />
              <DriveTableSortHeader
                active={sortBy === "createdAt"}
                direction={sortDirection}
                label={t("filters.created")}
                onSort={() => onSortChange("createdAt", sortBy === "createdAt" && sortDirection === "desc" ? "asc" : "desc")}
              />
              <DriveTableSortHeader
                active={sortBy === "updatedAt"}
                direction={sortDirection}
                label={t("files.modified")}
                onSort={() => onSortChange("updatedAt", sortBy === "updatedAt" && sortDirection === "desc" ? "asc" : "desc")}
              />
              <th scope="col" aria-label={t("actions.more")} />
            </tr>
          </thead>
          <tbody>
            {currentFolderId ? (
              <tr
                aria-label={t("files.parentDirectory")}
                data-drive-entry
                data-motion-row
                onClick={goUp}
                onContextMenu={(event) => event.preventDefault()}
                onKeyDown={(event) => handleParentDirectoryKeyDown(event, goUp)}
                onMouseDown={preventDriveEntryTextSelection}
                tabIndex={0}
              >
                <td />
                <td>
                  <span className="drive-file-name-button drive-parent-row-label">
                    <LocalIcon name="arrow_up" size={18} color={palette.primary} />
                    <span className="icedr-truncate">{t("files.parentDirectory")}</span>
                  </span>
                </td>
                <td>--</td>
                <td className="drive-cell-size">--</td>
                <td>--</td>
                <td>--</td>
                <td />
              </tr>
            ) : null}
            {virtualRange.topSpacerSize > 0 ? (
              <tr aria-hidden="true" className="drive-virtual-table-spacer">
                <td colSpan={7} style={{ height: virtualRange.topSpacerSize }} />
              </tr>
            ) : null}
            {visibleItems.map(renderItemRow)}
            {virtualRange.bottomSpacerSize > 0 ? (
              <tr aria-hidden="true" className="drive-virtual-table-spacer">
                <td colSpan={7} style={{ height: virtualRange.bottomSpacerSize }} />
              </tr>
            ) : null}
          </tbody>
        </table>
      </MotionList>
      <AppContextMenu
        ariaLabel={t("actions.more")}
        items={contextMenu ? buildActions(contextMenu.item) : []}
        onOpenChange={(open) => {
          if (!open) setContextMenu(null);
        }}
        open={Boolean(contextMenu)}
        palette={palette}
        position={contextMenu?.position ?? null}
      />
    </>
  );
}

function FileGrid({
  activeNav,
  canCreate = true,
  canDeleteItemPermanently,
  canEditContent = true,
  canModifyItem,
  canShare = true,
  currentFolderId,
  destructivePending,
  goUp,
  items,
  onArchiveItem,
  onCancelRenameItem,
  onCommitRenameItem,
  onCopyItem,
  onCopyNodeItem,
  onDownloadItem,
  onEditItem,
  onDeletePermanentlyItem,
  onCutItem,
  onRenameItem,
  onRestoreItem,
  onShareItem,
  onShowDetailsItem,
  openFolder,
  openPreview,
  palette,
  renamingItemId,
  selected,
  sourceItems,
  onSelectItem,
  onSelectItemCheckbox,
  selectSingleItem,
  toggleStar,
  extendKeyboardSelection,
}: Omit<
  FilesModuleProps,
  | "createMenuItems"
  | "error"
  | "hasQuery"
  | "canPaste"
  | "onBlankGoRoot"
  | "onBlankGoUp"
  | "onBlankPaste"
  | "onBlankSelect"
  | "onBlankRefresh"
  | "onSortChange"
  | "onSetViewMode"
  | "sortBy"
  | "sortDirection"
  | "viewMode"
> & FileSelectionHandlers) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const [contextMenu, setContextMenu] = useState<{ item: DriveItem; position: AppContextMenuPosition } | null>(null);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const leadingItemCount = currentFolderId ? 1 : 0;
  const resetKey = `${activeNav}:${currentFolderId ?? "root"}`;
  const virtualRange = useDriveVirtualRange({
    estimateRowSize: DRIVE_GRID_ESTIMATED_ROW_SIZE,
    getColumnCount: getDriveGridColumnCount,
    itemCount: items.length,
    leadingItemCount,
    measureRowSize: measureDriveGridRowSize,
    resetKey,
  });
  const visibleItems = items.slice(
    Math.max(0, virtualRange.startIndex - leadingItemCount),
    Math.max(0, virtualRange.endIndex - leadingItemCount),
  );
  const rovingFocus = useDriveRovingFocus(visibleItems);

  const buildActions = (item: DriveItem) => buildFileActionItems({
    destructivePending,
    item,
    onArchive: onArchiveItem,
    onCopy: onCopyItem,
    onCopyNode: onCopyNodeItem,
    onDeletePermanently: onDeletePermanentlyItem,
    onDownload: onDownloadItem,
    onEdit: onEditItem,
    onOpen: (item) => openItemSurface(item, openFolder, openPreview),
    onCut: onCutItem,
    onRename: onRenameItem,
    onRestore: onRestoreItem,
    onShare: onShareItem,
    onShowDetails: onShowDetailsItem,
    onToggleStar: () => toggleStar(item.id),
    palette,
    permissions: {
      canCopy: canCreate,
      canDeletePermanent: canDeleteItemPermanently
        ? canDeleteItemPermanently(item)
        : true,
      canEdit: canEditContent,
      canModify: canModifyItem ? canModifyItem(item) : true,
      canShare,
    },
    t,
  });

  const openContextMenu = (event: React.MouseEvent, item: DriveItem) => {
    event.preventDefault();
    event.stopPropagation();
    if (!selectedSet.has(item.id)) selectSingleItem(item.id);
    setContextMenu({ item, position: { x: event.clientX, y: event.clientY } });
  };
  const openContextMenuFromKeyboard = (item: DriveItem, target: HTMLElement) => {
    if (!selectedSet.has(item.id)) selectSingleItem(item.id);
    const rect = target.getBoundingClientRect();
    setContextMenu({ item, position: { x: rect.left + 24, y: rect.top + Math.min(rect.height, 32) } });
  };
  const focusVirtualItem = (itemId: string, target: HTMLElement) => {
    const scope = target.closest<HTMLElement>(".drive-files-module");
    focusVirtualDriveItem({
      itemId,
      items,
      scope,
      scrollToIndex: virtualRange.scrollToIndex,
    });
  };

  const renderCard = (item: DriveItem) => {
    const checked = selectedSet.has(item.id);
    const isRenaming = renamingItemId === item.id;
    const itemSize = formatFileSize(sumDriveItemSizes([item], sourceItems), locale);
    const pathHint = getFilePathHint(item);
    const actionItems = buildActions(item);

    return (
      <div
        key={item.id}
        data-motion-row
        data-drive-entry
        {...rovingFocus(item.id)}
        draggable={activeNav === "drive" && !isRenaming}
        data-drive-item-id={item.id}
        data-selected={checked ? "" : undefined}
        className="drive-file-card icedr-select-parent"
        onClick={(event) => onSelectItem(event, item)}
        onContextMenu={(event) => openContextMenu(event, item)}
        onDoubleClick={(event) => {
          event.preventDefault();
          openItemSurface(item, openFolder, openPreview);
        }}
        onKeyDown={(event) => handleDriveItemKeyDown(event, item, checked, openFolder, openPreview, onSelectItemCheckbox, (currentId, key) => extendKeyboardSelection(currentId, key, getRenderedDriveGridColumnCount(event.currentTarget), event.shiftKey), openContextMenuFromKeyboard, focusVirtualItem)}
        onMouseDown={preventDriveEntryTextSelection}
        role="listitem"
      >
        <div className="drive-card-visual">
          <DriveItemPreview className="drive-card-preview" iconSize={32} item={item} palette={palette} />
          <div className="drive-card-select">
            <DriveFileSelectBox checked={checked} label={t("files.selectItem", { name: item.name })} palette={palette} visible={false} onChange={(nextChecked) => onSelectItemCheckbox(item, nextChecked)} />
          </div>
        </div>
        <div className="drive-card-body">
          <div className="drive-card-title">
            <span className="drive-card-name-block" data-renaming={isRenaming ? "" : undefined}>
              {isRenaming ? (
                <InlineRenameInput
                  ariaLabel={t("actions.rename")}
                  cancelLabel={t("actions.cancel")}
                  confirmLabel={t("actions.confirm")}
                  onCancel={onCancelRenameItem}
                  onCommit={(name) => onCommitRenameItem(item, name)}
                  palette={palette}
                  selectBaseName={Boolean(item.hasContent)}
                  value={item.name}
                />
              ) : (
                <>
                  <button
                    {...buttonTypeAttr}
                    className="drive-card-file-name drive-file-open-button"
                    onClick={(event) => {
                      event.stopPropagation();
                      openItemSurface(item, openFolder, openPreview);
                    }}
                    onDoubleClick={(event) => event.stopPropagation()}
                    title={item.name}
                  >
                    {item.name}
                  </button>
                  {pathHint ? <span className="drive-card-path icedr-truncate" title={pathHint}>{pathHint}</span> : null}
                </>
              )}
            </span>
          </div>
          <div className="drive-card-meta">
            <span className="drive-card-size icedr-truncate">{itemSize}</span>
            <div className="drive-card-actions" onClick={(event) => event.stopPropagation()}>
              <ToolButton className="drive-card-star-action" label={item.starred ? t("actions.unstar") : t("actions.star")} palette={palette} size="sm" onClick={() => toggleStar(item.id)}>
                <LocalIcon filled={item.starred} name="star" size={16} color={item.starred ? palette.primaryHover : palette.subtle} />
              </ToolButton>
              <DriveFileMoreActionsMenu
                actionItems={actionItems}
                palette={palette}
              />
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      <MotionList aria-label={t("app.refreshTarget.files")} key={resetKey} className="drive-grid" containerRef={virtualRange.hostRef} role="list">
        {virtualRange.topSpacerSize > 0 ? (
          <div
            aria-hidden="true"
            className="drive-virtual-grid-spacer"
            style={{ height: Math.max(0, virtualRange.topSpacerSize - DRIVE_GRID_GAP) }}
          />
        ) : null}
        {currentFolderId && virtualRange.startIndex === 0 ? (
          <div className="drive-parent-card-item" data-motion-row role="listitem">
            <button {...buttonTypeAttr} data-drive-entry className="drive-file-card drive-parent-card" onClick={goUp} onMouseDown={preventDriveEntryTextSelection} onContextMenu={(event) => event.preventDefault()}>
              <div className="drive-card-visual">
                <div className="drive-card-preview drive-parent-card-preview">
                  <LocalIcon name="arrow_up" size={32} color={palette.primary} />
                </div>
              </div>
              <div className="drive-card-body">
                <div className="drive-card-title">
                  <span className="drive-card-file-name drive-parent-row-label">{t("files.parentDirectory")}</span>
                </div>
                <div className="drive-card-meta drive-parent-card-meta">
                  <span>{t("files.kind.folder")}</span>
                </div>
              </div>
            </button>
          </div>
        ) : null}
        {visibleItems.map(renderCard)}
        {virtualRange.bottomSpacerSize > 0 ? (
          <div
            aria-hidden="true"
            className="drive-virtual-grid-spacer"
            style={{ height: Math.max(0, virtualRange.bottomSpacerSize - DRIVE_GRID_GAP) }}
          />
        ) : null}
      </MotionList>
      <AppContextMenu
        ariaLabel={t("actions.more")}
        items={contextMenu ? buildActions(contextMenu.item) : []}
        onOpenChange={(open) => {
          if (!open) setContextMenu(null);
        }}
        open={Boolean(contextMenu)}
        palette={palette}
        position={contextMenu?.position ?? null}
      />
    </>
  );
}
