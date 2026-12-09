"use client";

import { useLocale, useTranslations } from "@/i18n/react";
import { DriveSearchBox } from "@/components/drive/drive-search-bar";
import { FileOperationStatus } from "@/components/drive/file-operation-status";
import { useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { UserAccountMenu } from "@/components/ui/user-account-menu";
import { ActionButton } from "@/components/ui/action-button";
import { MotionSurface } from "@/components/ui/motion";
import { ProgressMeter } from "@/components/ui/progress-meter";
import { SegmentedToolGroup } from "@/components/ui/segmented-tool-group";
import { AppMenu, type AppMenuItem } from "@/components/ui/app-menu";
import { AppImage } from "@/components/ui/app-image";
import { DriveDirectoryTree } from "@/components/drive/drive-directory-tree";
import { ResponsiveBreadcrumbs } from "@/components/drive/responsive-breadcrumbs";
import { formatFileSize, navItems, type DriveItem, type DriveUserNav, type Locale, type LocalIconName, type Palette, type ThemeMode } from "@/features/file/model";
import type { AuthUser, StorageUsage } from "@/lib/drive-api";
import { LocalIcon, Tip, ToolButton } from "./drive-primitives";

const buttonTypeAttr: { type?: "button" } = {
  type: "button",
};

const workspaceShortcutNavIds = ["shared", "recent", "starred", "tags", "trash"] as const;
const userFunctionNavIds = ["links", "transfers"] as const;

export type DriveViewMode = "list" | "grid";

export type DriveHeaderProps = {
  activeScopeLabel: string;
  brandLogo: string;
  currentUser: AuthUser | null;
  searchLoading: boolean;
  searchResultCount: number;
  searchResults: DriveItem[];
  onOpenSearchResult: (item: DriveItem) => void;
  onOpenAdmin: () => void;
  onLogout: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  onToggleTheme?: () => void;
  openSidebar: () => void;
  palette: Palette;
  query: string;
  refreshing: boolean;
  setQuery: Dispatch<SetStateAction<string>>;
  showSearch?: boolean;
  sidebarOpen?: boolean;
  siteName: string;
  themeMode?: ThemeMode;
};

export function AppHeader({
  activeScopeLabel,
  brandLogo,
  currentUser,
  onOpenSearchResult,
  onOpenAdmin,
  onLogout,
  onOpenSettings,
  onRefresh,
  onToggleTheme,
  openSidebar,
  palette,
  query,
  refreshing,
  searchLoading,
  searchResultCount,
  searchResults,
  setQuery,
  showSearch = true,
  sidebarOpen = false,
  siteName,
  themeMode,
}: DriveHeaderProps) {
  const t = useTranslations();

  return (
    <header className="drive-header" inert={sidebarOpen || undefined}>
      <div className="drive-header-brand">
        <div className="drive-mobile-only">
          <ToolButton active={sidebarOpen} label={t("app.menu")} palette={palette} tooltipPlacement="bottom start" onClick={openSidebar}>
            <LocalIcon name="menu" size={17} />
          </ToolButton>
        </div>
        <AppImage
          src={brandLogo}
          alt={siteName}
          height={28}
          width={28}
          className="drive-brand-logo"
        />
        <span className="drive-brand-name icedr-truncate">{siteName}</span>
      </div>

      <div className="drive-header-search-wrap">
        {showSearch ? (
          <DriveSearchBox
            activeScopeLabel={activeScopeLabel}
            loading={searchLoading}
            onOpenResult={onOpenSearchResult}
            palette={palette}
            query={query}
            resultCount={searchResultCount}
            results={searchResults}
            setQuery={setQuery}
          />
        ) : null}
      </div>

      <div className="drive-header-actions">
        <div className="drive-header-secondary">
          <ToolButton disabled={refreshing} isPending={refreshing} label={t("app.refresh")} palette={palette} tooltipPlacement="bottom" onClick={onRefresh}>
            <LocalIcon name="refresh" size={17} />
          </ToolButton>
          {onToggleTheme ? (
            <ToolButton label={t("app.theme")} palette={palette} tooltipPlacement="bottom" onClick={onToggleTheme}>
              <LocalIcon name={themeMode === "dark" ? "sun" : "dark_mode"} size={17} />
            </ToolButton>
          ) : null}
        </div>

        <UserAccountMenu
          currentUser={currentUser}
          onLogout={onLogout}
          onOpenAdmin={onOpenAdmin}
          onOpenSettings={onOpenSettings}
          palette={palette}
          t={t}
        />
      </div>
    </header>
  );
}

export type DriveSidebarProps = {
  activeNav: DriveUserNav;
  closeSidebar: () => void;
  currentFolderId: string | null;
  directoryItems: DriveItem[];
  folderPath: DriveItem[];
  onNavigateFolder: (id: string) => void;
  onNavigateRoot: () => void;
  onSelectPersonalSpace: () => void;
  onSelectWorkspaceSpace: () => void;
  palette: Palette;
  rootLabel: string;
  workspaceLabel: string;
  setActiveNav: (id: DriveUserNav) => void;
  sidebarOpen: boolean;
  spaceScope: "workspace" | "personal";
  storageUsage: StorageUsage | null;
};

export function Sidebar({
  activeNav,
  closeSidebar,
  currentFolderId,
  directoryItems,
  folderPath,
  onNavigateFolder,
  onNavigateRoot,
  onSelectPersonalSpace,
  onSelectWorkspaceSpace,
  palette,
  rootLabel,
  workspaceLabel,
  setActiveNav,
  sidebarOpen,
  spaceScope,
  storageUsage,
}: DriveSidebarProps) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const storageLabel = storageUsage?.quotaBytes
    ? `${formatFileSize(storageUsage.usedBytes, locale)} / ${formatFileSize(storageUsage.quotaBytes, locale)}`
    : storageUsage
      ? `${formatFileSize(storageUsage.usedBytes, locale)} / ${t("settings.unlimitedQuota")}`
      : t("app.storageUsage");
  const storageProgress = Math.max(0, Math.min(100, storageUsage?.usagePercent ?? 0));

  const navById = new Map(navItems.map((item) => [item.id, item]));
  const activeSpaceLabel = spaceScope === "workspace" ? t("app.workspaceSpace") : t("app.personalSpace");
  const activeSpaceMeta = storageLabel;
  const activeSpaceIcon: LocalIconName = spaceScope === "workspace" ? "folder_open" : "user_avatar";

  const renderSection = (label: string | null, ids: readonly string[], secondary = false) => (
    <div className={`drive-sidebar-section${secondary ? " drive-sidebar-secondary-section" : ""}`}>
      {label ? <span className="drive-sidebar-section-label">{label}</span> : null}
      {ids.map((id) => {
        const item = navById.get(id as (typeof navItems)[number]["id"]);
        if (!item) return null;
        return (
          <SidebarNavButton
            key={item.id}
            active={activeNav === item.id}
            icon={item.icon}
            label={t(`nav.${item.id}`)}
            onClick={() => setActiveNav(item.id)}
          />
        );
      })}
    </div>
  );

  const navList = (
    <nav className="drive-sidebar-nav" aria-label={t("app.name")}>
      <div className="drive-space-panel">
        <SpaceScopeSelector
          activeIcon={activeSpaceIcon}
          activeLabel={activeSpaceLabel}
          activeMeta={activeSpaceMeta}
          onSelectPersonalSpace={onSelectPersonalSpace}
          onSelectWorkspaceSpace={onSelectWorkspaceSpace}
          palette={palette}
          spaceScope={spaceScope}
          storageLabel={storageLabel}
          storageProgress={storageProgress}
          workspaceLabel={workspaceLabel}
        />

        <DriveDirectoryTree
          activeNav={activeNav}
          currentFolderId={currentFolderId}
          folderPath={folderPath}
          items={directoryItems}
          onNavigateFolder={onNavigateFolder}
          onNavigateRoot={onNavigateRoot}
          palette={palette}
          rootLabel={rootLabel}
          spaceLabel={activeSpaceLabel}
        />
      </div>

      {renderSection(null, workspaceShortcutNavIds, true)}

      <div className="drive-sidebar-section drive-sidebar-secondary-section">
        <span className="drive-sidebar-section-label">{t("app.userFunctions")}</span>
        {userFunctionNavIds.map((id) => {
          const item = navById.get(id);
          if (!item) return null;
          return (
            <SidebarNavButton
              key={item.id}
              active={activeNav === item.id}
              icon={item.icon}
              label={t(`nav.${item.id}`)}
              onClick={() => setActiveNav(item.id)}
            />
          );
        })}
        <SidebarNavButton active={activeNav === "settings"} icon="slider" label={t("app.settings")} onClick={() => setActiveNav("settings")} />
      </div>
    </nav>
  );

  return (
    <>
      <aside className="drive-sidebar">
        {navList}
      </aside>

      {sidebarOpen ? (
        <div className="drive-mobile-sidebar">
          <button
            {...buttonTypeAttr}
            aria-label={t("app.close")}
            className="drive-mobile-sidebar-backdrop"
            onClick={closeSidebar}
            tabIndex={-1}
          />
          <MobileSidebarPanel ariaLabel={t("app.name")} onClose={closeSidebar}>
            <div className="drive-mobile-sidebar-header">
              <span className="drive-mobile-sidebar-title">{t("app.name")}</span>
              <ToolButton className="drive-mobile-sidebar-close" label={t("app.close")} palette={palette} onClick={closeSidebar}>
                <LocalIcon name="cross" size={17} />
              </ToolButton>
            </div>
            {navList}
          </MobileSidebarPanel>
        </div>
      ) : null}
    </>
  );
}

function SpaceScopeSelector({
  activeIcon,
  activeLabel,
  activeMeta,
  onSelectWorkspaceSpace,
  onSelectPersonalSpace,
  palette,
  spaceScope,
  storageLabel,
  storageProgress,
  workspaceLabel,
}: {
  activeIcon: LocalIconName;
  activeLabel: string;
  activeMeta: string;
  onSelectPersonalSpace: () => void;
  onSelectWorkspaceSpace: () => void;
  palette: Palette;
  spaceScope: "workspace" | "personal";
  storageLabel: string;
  storageProgress: number;
  workspaceLabel: string;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const selectorRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const activeItem = menuRef.current?.querySelector<HTMLButtonElement>('[data-active="true"]')
      ?? menuRef.current?.querySelector<HTMLButtonElement>("button");
    activeItem?.focus({ preventScroll: true });

    const closeOnOutsidePress = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && selectorRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
        return;
      }
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
      if (!items.length) return;
      const currentIndex = items.findIndex((item) => item === document.activeElement);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const nextIndex = currentIndex < 0 ? 0 : (currentIndex + delta + items.length) % items.length;
        items[nextIndex]?.focus({ preventScroll: true });
      } else if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        items[event.key === "Home" ? 0 : items.length - 1]?.focus({ preventScroll: true });
      }
    };

    window.addEventListener("pointerdown", closeOnOutsidePress, true);
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("pointerdown", closeOnOutsidePress, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div className="drive-space-switcher" ref={selectorRef}>
      <button
        {...buttonTypeAttr}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`${activeLabel}, ${t("app.spaceScope")}`}
        className="drive-space-trigger"
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        ref={triggerRef}
      >
        <span className="drive-space-trigger-main">
          <span className="drive-space-trigger-icon">
            <LocalIcon name={activeIcon} size={17} />
          </span>
          <span className="drive-space-trigger-text">
            <span className="drive-space-trigger-label icedr-truncate">{activeLabel}</span>
            <span className="drive-space-trigger-meta icedr-truncate">{activeMeta}</span>
          </span>
        </span>
        <LocalIcon name={open ? "arrow_up" : "arrow_down"} size={14} color={palette.subtle} />
        <span className="drive-space-trigger-progress">
          <ProgressMeter ariaLabel={storageLabel} className="drive-space-meter" decorative palette={palette} value={storageProgress} />
        </span>
      </button>
      {open ? (
        <div className="drive-space-inline-menu" ref={menuRef} role="menu" aria-label={t("app.spaceScope")}>
          <button
            {...buttonTypeAttr}
            className="drive-space-inline-item"
            data-active={spaceScope === "workspace" ? "true" : undefined}
            onClick={() => {
              onSelectWorkspaceSpace();
              setOpen(false);
            }}
            role="menuitemradio"
            aria-checked={spaceScope === "workspace"}
          >
            <LocalIcon name="folder_open" size={15} />
            <span className="drive-space-menu-text">
              <span className="icedr-truncate">{t("app.workspaceSpace")}</span>
              <span className="icedr-truncate">{workspaceLabel}</span>
            </span>
          </button>
          <button
            {...buttonTypeAttr}
            className="drive-space-inline-item"
            data-active={spaceScope === "personal" ? "true" : undefined}
            onClick={() => {
              onSelectPersonalSpace();
              setOpen(false);
            }}
            role="menuitemradio"
            aria-checked={spaceScope === "personal"}
          >
            <LocalIcon name="user_avatar" size={15} />
            <span className="drive-space-menu-text">
              <span className="icedr-truncate">{t("app.personalSpace")}</span>
              <span className="icedr-truncate">{t("nav.drive")}</span>
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function MobileSidebarPanel({
  ariaLabel,
  children,
  onClose,
}: {
  ariaLabel: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const closeButton = panelRef.current?.querySelector<HTMLButtonElement>(".drive-mobile-sidebar-close")
      ?? panelRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    closeButton?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [onClose]);

  return (
    <MotionSurface
      aria-label={ariaLabel}
      aria-modal="true"
      className="drive-mobile-sidebar-panel"
      preset="panel-left"
      ref={panelRef}
      role="dialog"
    >
      {children}
    </MotionSurface>
  );
}

function SidebarNavButton({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: LocalIconName;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      {...buttonTypeAttr}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className="drive-sidebar-item"
      data-active={active ? "true" : undefined}
    >
      <LocalIcon name={icon} size={17} />
      <span className="icedr-truncate">{label}</span>
    </button>
  );
}

export type WorkspaceBarProps = {
  operationPending?: boolean;
  activeNav: DriveUserNav;
  canCreate?: boolean;
  canShare?: boolean;
  collectionEmpty?: boolean;
  createMenuItems: AppMenuItem[];
  filterPanel?: ReactNode;
  filterPanelOpen?: boolean;
  filtersActive: boolean;
  folderPath: DriveItem[];
  hasActionTarget: boolean;
  onDownloadSelection: () => void;
  onClearSelection: () => void;
  onNavigateFolder: (id: string) => void;
  onNavigateRoot: () => void;
  onRefresh: () => void;
  onShareSelection: () => void;
  onToggleFilters: () => void;
  onTriggerUpload: () => void;
  palette: Palette;
  refreshing: boolean;
  rootLabel: string;
  selectionCount: number;
  selectionMenuItems: AppMenuItem[];
  sortMenuItems: AppMenuItem[];
  setViewMode: (mode: DriveViewMode) => void;
  viewMode: DriveViewMode;
};

export function WorkspaceBar({
  operationPending = false,
  activeNav,
  canCreate = true,
  canShare = true,
  collectionEmpty = false,
  createMenuItems,
  filterPanel,
  filterPanelOpen = false,
  filtersActive,
  folderPath,
  hasActionTarget,
  onClearSelection,
  onDownloadSelection,
  onNavigateFolder,
  onNavigateRoot,
  onRefresh,
  onShareSelection,
  onToggleFilters,
  onTriggerUpload,
  palette,
  refreshing,
  rootLabel,
  selectionCount,
  selectionMenuItems,
  sortMenuItems,
  setViewMode,
  viewMode,
}: WorkspaceBarProps) {
  const t = useTranslations();
  const isPathView = activeNav === "drive";
  const isFileListView = !["links", "transfers", "settings"].includes(activeNav);
  const activeLabel = activeNav === "drive"
    ? folderPath.at(-1)?.name ?? t("nav.drive")
    : activeNav === "links"
      ? t("links.pageTitle")
      : activeNav === "settings"
        ? t("app.settings")
        : t(`nav.${activeNav}`);
  const activeNavIcon = navItems.find((item) => item.id === activeNav)?.icon ?? "folder";
  const moduleSubtitleKey = activeNav === "transfers" ? "transfers.subtitle" : null;
  const pathItems = isPathView ? folderPath : [];
  const hasWorkspaceTools = isPathView || isFileListView;
  const currentDirectoryLabel = pathItems.at(-1)?.name ?? rootLabel;
  const directoryLabel = t("app.directoryStructure");
  const hasSelection = selectionCount > 0;
  const trashRestoreAction = selectionMenuItems.find((item) => item.value === "restore");
  const trashDeleteAction = selectionMenuItems.find((item) => item.value === "delete");
  const mobileOverflowItems: AppMenuItem[] = [
    ...sortMenuItems,
    ...(!collectionEmpty
      ? [
          {
            icon: <LocalIcon name={viewMode === "list" ? "grid" : "list"} size={15} />,
            label: t(viewMode === "list" ? "files.gridView" : "files.listView"),
            onClick: () => setViewMode(viewMode === "list" ? "grid" : "list"),
            separatorBefore: sortMenuItems.length > 0,
            value: "toggle-view-mode",
          },
        ]
      : []),
  ];
  const toolTriggerStyle = {
    "--tool-bg": palette.surface1,
    "--tool-border": palette.hairline,
    "--tool-color": palette.subtle,
    "--tool-focus": palette.focusOutline ?? "var(--ui-focus-outline)",
    "--tool-hover-bg": palette.surface2,
    "--tool-hover-border": palette.hairlineStrong,
    "--tool-hover-color": palette.ink,
  } as React.CSSProperties;

  return (
    <div className="drive-workspace-bar" data-module={activeNav}>
      <div className="drive-workspace-context">
        {isPathView ? (
          <div className="drive-workspace-heading-stack">
            <div className="drive-workspace-title-row">
              <h1 className="drive-page-title icedr-truncate">{activeLabel}</h1>
              {operationPending ? <FileOperationStatus palette={palette} /> : null}
            </div>
            <ResponsiveBreadcrumbs
              ancestorMenuLabel={`${directoryLabel}: ${t("actions.more")}`}
              ariaLabel={directoryLabel}
              currentAnnouncement={`${directoryLabel}: ${currentDirectoryLabel}`}
              items={pathItems}
              onNavigateFolder={onNavigateFolder}
              onNavigateRoot={onNavigateRoot}
              palette={palette}
              rootLabel={rootLabel}
            />
          </div>
        ) : (
          <div className="drive-module-heading" aria-label={activeLabel}>
            <span className="drive-module-heading-icon" aria-hidden="true">
              <LocalIcon name={activeNavIcon} size={18} />
            </span>
            <div className="drive-module-heading-copy">
              <h1 className="drive-page-title icedr-truncate">{activeLabel}</h1>
              {moduleSubtitleKey ? <span className="drive-module-subtitle icedr-truncate">{t(moduleSubtitleKey)}</span> : null}
            </div>
          </div>
        )}
      </div>

      {hasWorkspaceTools ? (
        <>
          <div className="drive-toolbar drive-workspace-tools drive-workspace-tools-desktop" role="toolbar" aria-label={activeLabel}>
            {hasSelection ? (
              <div className="drive-toolbar-group">
                <span aria-live="polite" role="status">{t("app.selected", { count: selectionCount })}</span>
                <ToolButton label={t("actions.clearSelection")} palette={palette} onClick={onClearSelection}>
                  <LocalIcon name="cross" size={17} />
                </ToolButton>
              </div>
            ) : null}
            {isPathView && canCreate ? (
              <div className="drive-toolbar-group drive-toolbar-primary-group">
                <ActionButton className="drive-upload-trigger" icon={<LocalIcon name="upload" size={17} />} palette={palette} tone="primary" onClick={onTriggerUpload}>
                  {t("app.upload")}
                </ActionButton>
                <AppMenu ariaLabel={t("actions.create")} items={createMenuItems} palette={palette}>
                  <ActionButton className="drive-create-trigger" icon={<LocalIcon name="plus" size={17} />} palette={palette}>
                    {t("actions.create")}
                  </ActionButton>
                </AppMenu>
              </div>
            ) : null}
            {isFileListView ? (
              <>
                {hasActionTarget ? (
                  <div className="drive-toolbar-group drive-toolbar-action-group">
                    {activeNav === "trash" ? (
                      <>
                        {trashRestoreAction ? (
                          <ToolButton showLabel disabled={trashRestoreAction.disabled} label={t("actions.restore")} palette={palette} visual="surface" onClick={trashRestoreAction.onClick}>
                            <LocalIcon name="restore" size={17} />
                          </ToolButton>
                        ) : null}
                        {trashDeleteAction ? (
                          <ToolButton showLabel disabled={trashDeleteAction.disabled} label={t("actions.deletePermanently")} palette={palette} tone="danger" visual="surface" onClick={trashDeleteAction.onClick}>
                            <LocalIcon name="trash" size={17} />
                          </ToolButton>
                        ) : null}
                      </>
                    ) : (
                      <>
                        {canShare ? (
                          <ToolButton showLabel label={t("actions.share")} palette={palette} visual="surface" onClick={onShareSelection}>
                            <LocalIcon name="share2" size={17} />
                          </ToolButton>
                        ) : null}
                        <ToolButton showLabel label={t("actions.download")} palette={palette} visual="surface" onClick={onDownloadSelection}>
                          <LocalIcon name="download" size={17} />
                        </ToolButton>
                      </>
                    )}
                    <AppMenu ariaLabel={t("actions.more")} items={selectionMenuItems} palette={palette}>
                      <button
                        {...buttonTypeAttr}
                        aria-label={t("actions.more")}
                        className="icedr-tool-button icedr-tool-button-md icedr-tool-button-surface drive-more-trigger"
                        style={toolTriggerStyle}
                      >
                        <LocalIcon name="menu7" size={17} />
                      </button>
                    </AppMenu>
                  </div>
                ) : null}
                <div className="drive-toolbar-spacer" />
                <div className="drive-toolbar-control-cluster">
                  <div className="drive-toolbar-group drive-toolbar-filter-group">
                    <Tip content={t("app.filter")} palette={palette}>
                      <button
                        {...buttonTypeAttr}
                        aria-controls={filterPanelOpen ? "drive-filter-panel" : undefined}
                        aria-expanded={filterPanelOpen}
                        aria-label={t("app.filter")}
                        className={`icedr-tool-button icedr-tool-button-md icedr-tool-button-surface${filtersActive ? " is-active" : ""}`}
                        data-active={filtersActive ? "true" : undefined}
                        data-drive-filter-toggle="true"
                        onClick={onToggleFilters}
                        style={toolTriggerStyle}
                      >
                        <LocalIcon name="filter" size={17} />
                      </button>
                    </Tip>
                    {!collectionEmpty ? (
                      <AppMenu ariaLabel={t("filters.sort")} items={sortMenuItems} palette={palette}>
                        <button
                          {...buttonTypeAttr}
                          aria-label={t("filters.sort")}
                          className="icedr-tool-button icedr-tool-button-md icedr-tool-button-surface drive-sort-trigger"
                          style={toolTriggerStyle}
                        >
                          <LocalIcon name="sort" size={17} />
                        </button>
                      </AppMenu>
                    ) : null}
                  </div>
                  {!collectionEmpty ? (
                    <div className="drive-toolbar-group drive-toolbar-view-group">
                      <SegmentedToolGroup
                        ariaLabel={`${t("files.listView")} / ${t("files.gridView")}`}
                        onChange={setViewMode}
                        options={[
                          { icon: <LocalIcon name="list" size={17} />, label: t("files.listView"), value: "list" },
                          { icon: <LocalIcon name="grid" size={17} />, label: t("files.gridView"), value: "grid" },
                        ]}
                        palette={palette}
                        value={viewMode}
                      />
                    </div>
                  ) : null}
                </div>
              </>
            ) : null}
          </div>
          <div
            aria-label={activeLabel}
            className="drive-toolbar drive-mobile-workspace-tools"
            data-selection-mode={hasSelection ? "true" : undefined}
            role="toolbar"
          >
            {hasSelection ? (
              <>
                <span aria-live="polite" className="drive-mobile-selection-status" role="status">
                  {t("app.selected", { count: selectionCount })}
                </span>
                <div className="drive-mobile-toolbar-actions">
                  {activeNav === "trash" ? (
                    <>
                      {trashRestoreAction ? (
                        <ToolButton showLabel disabled={trashRestoreAction.disabled} label={t("actions.restore")} palette={palette} visual="surface" onClick={trashRestoreAction.onClick}>
                          <LocalIcon name="restore" size={18} />
                        </ToolButton>
                      ) : null}
                      {trashDeleteAction ? (
                        <ToolButton showLabel disabled={trashDeleteAction.disabled} label={t("actions.deletePermanently")} palette={palette} tone="danger" visual="surface" onClick={trashDeleteAction.onClick}>
                          <LocalIcon name="trash" size={18} />
                        </ToolButton>
                      ) : null}
                    </>
                  ) : (
                    <>
                      {canShare ? (
                        <ToolButton label={t("actions.share")} palette={palette} visual="surface" onClick={onShareSelection}>
                          <LocalIcon name="share2" size={18} />
                        </ToolButton>
                      ) : null}
                      <ToolButton label={t("actions.download")} palette={palette} visual="surface" onClick={onDownloadSelection}>
                        <LocalIcon name="download" size={18} />
                      </ToolButton>
                    </>
                  )}
                  <AppMenu ariaLabel={t("actions.more")} items={selectionMenuItems} palette={palette}>
                    <button
                      {...buttonTypeAttr}
                      aria-label={t("actions.more")}
                      className="icedr-tool-button icedr-tool-button-md icedr-tool-button-surface drive-mobile-menu-trigger"
                      style={toolTriggerStyle}
                    >
                      <LocalIcon name="menu7" size={18} />
                    </button>
                  </AppMenu>
                  <ToolButton label={t("actions.clearSelection")} palette={palette} visual="surface" onClick={onClearSelection}>
                    <LocalIcon name="cross" size={18} />
                  </ToolButton>
                </div>
              </>
            ) : (
              <div className="drive-mobile-toolbar-actions">
                {isPathView && canCreate ? (
                  <>
                    <ToolButton className="drive-mobile-upload-trigger" label={t("app.upload")} palette={palette} showLabel tone="accent" visual="solid" onClick={onTriggerUpload}>
                      <LocalIcon name="upload" size={18} />
                    </ToolButton>
                    <AppMenu ariaLabel={t("actions.create")} items={createMenuItems} palette={palette}>
                      <button
                        {...buttonTypeAttr}
                        aria-label={t("actions.create")}
                        className="icedr-tool-button icedr-tool-button-md icedr-tool-button-surface drive-mobile-menu-trigger"
                        style={toolTriggerStyle}
                      >
                        <LocalIcon name="plus" size={18} />
                      </button>
                    </AppMenu>
                  </>
                ) : null}
                {isFileListView ? (
                  <button
                    {...buttonTypeAttr}
                    aria-controls={filterPanelOpen ? "drive-filter-panel" : undefined}
                    aria-expanded={filterPanelOpen}
                    aria-label={t("app.filter")}
                    className={`icedr-tool-button icedr-tool-button-md icedr-tool-button-surface${filtersActive ? " is-active" : ""}`}
                    data-active={filtersActive ? "true" : undefined}
                    data-drive-filter-toggle="true"
                    onClick={onToggleFilters}
                    style={toolTriggerStyle}
                  >
                    <LocalIcon name="filter" size={18} />
                  </button>
                ) : null}
                <ToolButton disabled={refreshing} isPending={refreshing} label={t("app.refresh")} palette={palette} visual="surface" onClick={onRefresh}>
                  <LocalIcon name="refresh" size={18} />
                </ToolButton>
                {isFileListView && mobileOverflowItems.length > 0 ? (
                  <AppMenu ariaLabel={t("actions.more")} items={mobileOverflowItems} palette={palette}>
                    <button
                      {...buttonTypeAttr}
                      aria-label={t("actions.more")}
                      className="icedr-tool-button icedr-tool-button-md icedr-tool-button-surface drive-mobile-menu-trigger"
                      style={toolTriggerStyle}
                    >
                      <LocalIcon name="menu7" size={18} />
                    </button>
                  </AppMenu>
                ) : null}
              </div>
            )}
          </div>
          {filterPanel}
        </>
      ) : null}
    </div>
  );
}
