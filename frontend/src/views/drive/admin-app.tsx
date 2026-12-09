"use client";

import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type SetStateAction,
} from "react";
import { AdminHealthCenter } from "@/components/admin/admin-health-center";
import { AdminOverviewDashboard } from "@/components/admin/admin-overview-dashboard";
import { AdminScopeSelector } from "@/components/admin/admin-scope-selector";
import { AdminStorageIntegrityPanel } from "@/components/admin/admin-storage-integrity-panel";
import { UnsavedChangesContext } from "@/components/admin/unsaved-changes-context";
import { AdminUnsavedChangesProvider } from "@/components/admin/unsaved-changes-provider";
import { AppAlert } from "@/components/ui/app-alert";
import { showAppToast } from "@/components/ui/app-toast-store";
import { UserAccountMenu } from "@/components/ui/user-account-menu";
import { usePathname, useRouter, useSearchParams } from "@/compat/navigation";
import { isAdminUser, isWorkspaceManager } from "@/features/auth/permissions";
import {
  DEFAULT_ADMIN_AUDIT_FILTERS,
  parseAdminAuditFilters,
  parseAdminScope,
  reconcileAdminScope,
  writeAdminScopeSearchParams,
  writeAdminStateSearchParams,
  type AdminScope,
} from "@/features/admin/admin-scope";
import {
  adminScopesEqual,
  buildAdminUrl,
  getAdminPanelPath,
  getAdminPanelScope,
  getAdminSystemSectionPath,
  getAdminSystemSectionScope,
  resolveAdminPanelFromPath,
  resolveAdminSystemSectionFromPath,
  serializeAdminScope,
  shouldShowAdminGlobalRefresh,
  type AdminPanel,
  type AdminSystemSection,
} from "@/features/admin/admin-routes";
import { useRetainedAdminQuery } from "@/features/admin/use-retained-admin-query";
import {
  formatFileSize,
  type Locale,
  type LocalIconName,
  type Palette,
  type ThemeMode,
} from "@/features/file/model";
import { createUiThemeVariables } from "@/features/file/theme-tokens";
import { useTranslations } from "@/i18n/react";
import {
  clearStoredAuthToken,
  defaultPublicSiteSettings,
  fetchAdminAuditEvents,
  fetchAdminHealth,
  fetchAdminOverview,
  fetchAuthenticationMethodStatus,
  fetchPublicSiteSettings,
  fetchStorageSettings,
  fetchStorageUsage,
  fetchSystemOverview,
  fetchWorkspaces,
  logoutLocalUser,
  registerDriveApiStepUpHandler,
  type AdminAuditFilters,
  type AuthenticationMethodStatus,
  type AuthenticationStepUp,
  type AuthenticationStepUpPurpose,
  type AuthUser,
} from "@/lib/drive-api";
import { AuthGate } from "@/components/auth/auth-gate";
import { SecurityReauthDialog } from "@/components/security/security-reauth-dialog";
import { LocalizedDriveShell } from "./drive-shell";
import { AdminAuditPanel } from "./admin-audit-panel";
import { AdminMembersPanel } from "./admin-members-panel";
import { OAuthAdminSettingsPage } from "./drive-oauth-admin-settings";
import { DriveSystemSettings } from "./drive-system-settings";
import { ExternalShareAdminSettingsPage } from "./external-share-admin-settings";
import { LocalIcon, ToolButton } from "./drive-primitives";
import { AdminSystemStatus } from "@/components/admin/admin-system-status";
import "./styles/modules.css";
import "./styles/settings.css";
import "./styles/responsive.css";
import "./styles/admin.css";
import "./styles/admin-overview.css";
import "./styles/admin-audit.css";
import "./styles/admin-members.css";
import "./styles/admin-system.css";
import "./styles/admin-oauth.css";

const adminPanels: Array<{
  icon: LocalIconName;
  id: AdminPanel;
  labelKey: string;
}> = [
  { icon: "house", id: "overview", labelKey: "admin.overview" },
  { icon: "user_group", id: "members", labelKey: "admin.members.title" },
  { icon: "activity", id: "status", labelKey: "settings.systemStatus" },
  { icon: "audit", id: "audit", labelKey: "audit.title" },
  { icon: "settings", id: "system", labelKey: "settings.systemSettings" },
];

const systemSettingSections: Array<{
  icon: LocalIconName;
  id: AdminSystemSection;
  labelKey: string;
  subtitleKey: string;
}> = [
  {
    icon: "slider",
    id: "platform",
    labelKey: "settings.systemPlatform",
    subtitleKey: "settings.systemPlatformSubtitle",
  },
  {
    icon: "key",
    id: "oauth",
    labelKey: "admin.oauthSettings",
    subtitleKey: "settings.oauthSettingsSubtitle",
  },
  {
    icon: "storage",
    id: "storage",
    labelKey: "settings.storagePolicy",
    subtitleKey: "settings.storagePolicySubtitle",
  },
  {
    icon: "file_check",
    id: "integrity",
    labelKey: "storageIntegrity.title",
    subtitleKey: "storageIntegrity.subtitle",
  },
  {
    icon: "trash",
    id: "lifecycle",
    labelKey: "settings.lifecyclePolicy",
    subtitleKey: "settings.lifecyclePolicySubtitle",
  },
  {
    icon: "link",
    id: "external-share",
    labelKey: "admin.externalLinkPolicy",
    subtitleKey: "admin.externalLinkPolicySubtitle",
  },
];

export function AdminApp() {
  return (
    <LocalizedDriveShell>
      {(shellState) => (
        <AuthGate palette={shellState.palette}>
          {(user) => <AdminPanelGate {...shellState} currentUser={user} />}
        </AuthGate>
      )}
    </LocalizedDriveShell>
  );
}

function AdminPanelGate({
  currentUser,
  locale,
  palette,
  setThemeMode,
  themeMode,
  timeZone,
}: {
  currentUser: AuthUser | null;
  locale: Locale;
  palette: Palette;
  setThemeMode: Dispatch<SetStateAction<ThemeMode>>;
  themeMode: ThemeMode;
  timeZone: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const t = useTranslations();
  const panelNavRef = useRef<HTMLElement | null>(null);
  const activePanel = resolveAdminPanelFromPath(pathname);
  const activeSystemSection = resolveAdminSystemSectionFromPath(pathname);
  const isPlatformAdmin = isAdminUser(currentUser);
  const canUseAdminPanel = isPlatformAdmin || isWorkspaceManager(currentUser);
  const [membersRefreshSignal, setMembersRefreshSignal] = useState(0);
  const [sudoPrompt, setSudoPrompt] = useState<{
    methods: AuthenticationMethodStatus["methods"] | null;
    purpose: AuthenticationStepUpPurpose;
    resolve: (stepUp: AuthenticationStepUp | null) => void;
  } | null>(null);
  const cachedAuthMethodsRef = useRef<AuthenticationMethodStatus["methods"] | null>(null);

  useEffect(() => {
    if (!canUseAdminPanel) return;
    return registerDriveApiStepUpHandler(async (purpose) => {
      let methods = cachedAuthMethodsRef.current;
      if (!methods) {
        try {
          const status = await fetchAuthenticationMethodStatus();
          methods = status.methods;
          cachedAuthMethodsRef.current = methods;
        } catch {
          methods = null;
        }
      }
      return new Promise<AuthenticationStepUp | null>((resolve) => {
        setSudoPrompt({ methods, purpose, resolve });
      });
    });
  }, [canUseAdminPanel]);
  const requestedScope = useMemo(
    () => parseAdminScope(searchParams),
    [searchParams],
  );
  const auditFilters = useMemo(
    () => parseAdminAuditFilters(searchParams),
    [searchParams],
  );

  const loadSiteSettings = useCallback(
    (_signal: AbortSignal) => fetchPublicSiteSettings(),
    [],
  );
  const loadWorkspaces = useCallback(
    (_signal: AbortSignal) => fetchWorkspaces(),
    [],
  );
  const siteQuery = useRetainedAdminQuery({
    enabled: canUseAdminPanel,
    key: "admin-site",
    load: loadSiteSettings,
  });
  const workspaceQuery = useRetainedAdminQuery({
    enabled: canUseAdminPanel,
    key: "admin-workspaces",
    load: loadWorkspaces,
  });
  const workspaces = useMemo(
    () => workspaceQuery.data ?? [],
    [workspaceQuery.data],
  );
  const scope = useMemo(
    () => {
      const reconciledScope = workspaceQuery.data
        ? reconcileAdminScope(requestedScope, workspaces)
        : requestedScope;
      const panelScope = getAdminPanelScope(activePanel, reconciledScope);
      return activePanel === "system"
        ? getAdminSystemSectionScope(activeSystemSection, panelScope)
        : panelScope;
    },
    [
      activePanel,
      activeSystemSection,
      requestedScope,
      workspaceQuery.data,
      workspaces,
    ],
  );
  const workspaceId = scope.kind === "workspace" ? scope.workspaceId : null;
  const effectiveStorageWorkspaceId =
    workspaceId ?? workspaces[0]?.id ?? "workspace-default";
  const scopeKey = serializeAdminScope(scope);

  const loadOverview = useCallback(
    (signal: AbortSignal) => fetchAdminOverview(scope, { signal }),
    [scope],
  );
  const loadAudit = useCallback(
    (signal: AbortSignal) =>
      fetchAdminAuditEvents(scope, auditFilters, { signal }),
    [auditFilters, scope],
  );
  const loadHealth = useCallback(
    (signal: AbortSignal) => fetchAdminHealth({ signal }),
    [],
  );
  const loadSystemOverview = useCallback(
    (_signal: AbortSignal) => fetchSystemOverview(),
    [],
  );
  const loadWorkspaceStorage = useCallback(
    async (_signal: AbortSignal) => {
      const [settings, usage] = await Promise.all([
        fetchStorageSettings(),
        fetchStorageUsage(effectiveStorageWorkspaceId),
      ]);
      return { settings, usage };
    },
    [effectiveStorageWorkspaceId],
  );
  const overviewQuery = useRetainedAdminQuery({
    enabled: isPlatformAdmin && activePanel === "overview",
    key: `admin-overview:${scopeKey}`,
    load: loadOverview,
  });
  const auditQuery = useRetainedAdminQuery({
    enabled: isPlatformAdmin && activePanel === "audit",
    key: `admin-audit:${scopeKey}:${JSON.stringify(auditFilters)}`,
    load: loadAudit,
  });
  const healthQuery = useRetainedAdminQuery({
    enabled:
      isPlatformAdmin &&
      (activePanel === "overview" || activePanel === "status"),
    key: "admin-health",
    load: loadHealth,
  });
  const systemQuery = useRetainedAdminQuery({
    enabled: isPlatformAdmin && activePanel === "status",
    key: "admin-system-overview",
    load: loadSystemOverview,
  });
  const needsWorkspaceStorage =
    activePanel === "system" &&
    (activeSystemSection === "storage" ||
      activeSystemSection === "lifecycle");
  const storageQuery = useRetainedAdminQuery({
    enabled: isPlatformAdmin && needsWorkspaceStorage,
    key: `admin-storage:${effectiveStorageWorkspaceId}`,
    load: loadWorkspaceStorage,
  });
  const siteSettings = siteQuery.data ?? defaultPublicSiteSettings;
  const storageUsage = storageQuery.data?.usage ?? null;
  const systemOverview = systemQuery.data;
  const overviewScope = overviewQuery.data?.scope ?? scope;

  const openPanel = useCallback(
    (panel: AdminPanel) => {
      const nextPath = getAdminPanelPath(panel);
      router.push(buildAdminUrl(nextPath, getAdminPanelScope(panel, scope)));
    },
    [router, scope],
  );

  const openSystemSection = useCallback(
    (section: AdminSystemSection) => {
      const nextPath = getAdminSystemSectionPath(section);
      router.push(
        buildAdminUrl(nextPath, getAdminSystemSectionScope(section, scope)),
      );
    },
    [router, scope],
  );

  const openAudit = useCallback(
    (patch: Partial<AdminAuditFilters> = {}) => {
      const filters = {
        ...DEFAULT_ADMIN_AUDIT_FILTERS,
        ...patch,
        offset: 0,
      };
      const next = writeAdminStateSearchParams(
        new URLSearchParams(),
        overviewScope,
        filters,
      );
      router.push(`/admin/audit?${next.toString()}`);
    },
    [overviewScope, router],
  );

  const changeAuditFilters = useCallback(
    (filters: AdminAuditFilters) => {
      const next = writeAdminStateSearchParams(searchParams, scope, filters);
      router.replace(`/admin/audit?${next.toString()}`);
    },
    [router, scope, searchParams],
  );

  const changeScope = useCallback(
    (nextScope: AdminScope) => {
      const next =
        activePanel === "audit"
          ? writeAdminStateSearchParams(searchParams, nextScope, {
              ...auditFilters,
              offset: 0,
            })
          : writeAdminScopeSearchParams(searchParams, nextScope);
      if (activePanel === "system" && activeSystemSection === "integrity") {
        next.delete("task");
      }
      const query = next.toString();
      router.replace(`${pathname}${query ? `?${query}` : ""}`);
    },
    [
      activePanel,
      activeSystemSection,
      auditFilters,
      pathname,
      router,
      searchParams,
    ],
  );

  const changeIntegrityTask = useCallback(
    (taskId: string | null) => {
      const next = writeAdminScopeSearchParams(searchParams, scope);
      if (taskId?.trim()) next.set("task", taskId.trim());
      else next.delete("task");
      router.replace(`${pathname}?${next.toString()}`);
    },
    [pathname, router, scope, searchParams],
  );

  useEffect(() => {
    if (!canUseAdminPanel) {
      router.replace("/");
      return;
    }
    if (
      !isPlatformAdmin &&
      activePanel !== "members" &&
      !(activePanel === "system" && activeSystemSection === "external-share")
    ) {
      router.replace("/admin/members");
    }
  }, [activePanel, activeSystemSection, canUseAdminPanel, isPlatformAdmin, router]);

  useEffect(() => {
    const nav = panelNavRef.current;
    if (!nav) return;
    const scrollActiveNavIntoView = () => {
      const activeItem = nav.querySelector<HTMLElement>(
        '.admin-panel-subnav button[data-active="true"], [aria-current="page"]',
      );
      activeItem?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    };
    scrollActiveNavIntoView();
    window.addEventListener("resize", scrollActiveNavIntoView);
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(scrollActiveNavIntoView)
        : null;
    observer?.observe(nav);
    return () => {
      window.removeEventListener("resize", scrollActiveNavIntoView);
      observer?.disconnect();
    };
  }, [pathname]);

  const refreshAdminData = useCallback(async () => {
    if (!canUseAdminPanel) return;
    const requests = [siteQuery.refresh(), workspaceQuery.refresh()];
    if (activePanel === "overview" && isPlatformAdmin) {
      requests.push(overviewQuery.refresh(), healthQuery.refresh());
    }
    if (activePanel === "members") {
      setMembersRefreshSignal((current) => current + 1);
    }
    if (activePanel === "audit" && isPlatformAdmin) requests.push(auditQuery.refresh());
    if (activePanel === "status" && isPlatformAdmin) {
      requests.push(healthQuery.refresh(), systemQuery.refresh());
    }
    if (
      activePanel === "system" &&
      needsWorkspaceStorage &&
      effectiveStorageWorkspaceId &&
      isPlatformAdmin
    ) {
      requests.push(storageQuery.refresh());
    }
    const results = await Promise.all(requests);
    const successful = results.filter(Boolean).length;
    showAppToast({
      title:
        successful === results.length
          ? t("app.refreshed")
          : successful > 0
            ? t("app.refreshPartial")
            : t("app.refreshFailed"),
      tone: successful === results.length ? "success" : successful > 0 ? "warning" : "error",
    });
  }, [
    activePanel,
    auditQuery,
    canUseAdminPanel,
    effectiveStorageWorkspaceId,
    healthQuery,
    isPlatformAdmin,
    needsWorkspaceStorage,
    overviewQuery,
    siteQuery,
    storageQuery,
    systemQuery,
    t,
    workspaceQuery,
  ]);

  useEffect(() => {
    if (activePanel !== "status" && !workspaceQuery.data) return;
    const hasExplicitScope =
      searchParams.has("scope") || searchParams.has("workspace");
    if (adminScopesEqual(requestedScope, scope) && hasExplicitScope) return;
    const next = writeAdminScopeSearchParams(searchParams, scope);
    const hash = typeof window === "undefined" ? "" : window.location.hash;
    router.replace(`${pathname}?${next.toString()}${hash}`);
  }, [
    activePanel,
    pathname,
    requestedScope,
    router,
    scope,
    searchParams,
    workspaceQuery.data,
  ]);

  const performLogout = useCallback(() => {
    void logoutLocalUser()
      .catch(() => undefined)
      .finally(() => {
        clearStoredAuthToken();
        router.replace("/login", { bypassBlockers: true });
      });
  }, [router]);

  const visibleAdminPanels = useMemo(
    () =>
      isPlatformAdmin
        ? adminPanels
        : adminPanels.filter((panel) => panel.id === "members" || panel.id === "system"),
    [isPlatformAdmin],
  );
  const visibleSystemSections = useMemo(
    () =>
      isPlatformAdmin
        ? systemSettingSections
        : systemSettingSections.filter((section) => section.id === "external-share"),
    [isPlatformAdmin],
  );
  const activePanelMeta = useMemo(
    () =>
      visibleAdminPanels.find((panel) => panel.id === activePanel) ??
      visibleAdminPanels[0] ??
      adminPanels[0],
    [activePanel, visibleAdminPanels],
  );
  const activeSystemSectionMeta = useMemo(
    () =>
      visibleSystemSections.find(
        (section) => section.id === activeSystemSection,
      ) ??
      visibleSystemSections[0] ??
      systemSettingSections[0],
    [activeSystemSection, visibleSystemSections],
  );
  const activeWorkspaceHeading =
    activePanel === "system" ? activeSystemSectionMeta : activePanelMeta;
  const activePanelSubtitle =
    activePanel === "overview"
      ? t("admin.overviewSubtitle")
      : activePanel === "members"
        ? t("admin.members.subtitle")
        : activePanel === "audit"
          ? t("audit.subtitle")
          : activePanel === "status"
            ? t("settings.systemStatusSubtitle")
            : t(activeSystemSectionMeta.subtitleKey);
  const panelOwnsHeading =
    (activePanel === "system" &&
      (activeSystemSection === "oauth" || activeSystemSection === "integrity"));
  const showsScopeSelector =
    activePanel === "overview" ||
    activePanel === "members" ||
    activePanel === "audit" ||
    (activePanel === "system" &&
      (activeSystemSection === "storage" ||
        activeSystemSection === "external-share" ||
        activeSystemSection === "integrity"));
  const adminRefreshing =
    siteQuery.refreshing ||
    workspaceQuery.refreshing ||
    overviewQuery.refreshing ||
    auditQuery.refreshing ||
    healthQuery.refreshing ||
    systemQuery.refreshing ||
    storageQuery.refreshing;
  const displayedStorageBytes =
    storageUsage?.usedBytes ?? overviewQuery.data?.storage?.usedBytes ?? null;

  if (!canUseAdminPanel) return null;

  return (
    <AdminUnsavedChangesProvider
      labels={{
        cancel: t("admin.unsavedCancel"),
        description: t("admin.unsavedDescription"),
        discard: t("admin.unsavedDiscard"),
        discardFailed: t("admin.unsavedDiscardFailed"),
        save: t("admin.unsavedSave"),
        saveFailed: t("admin.unsavedSaveFailed"),
        title: t("admin.unsavedTitle"),
      }}
      palette={palette}
    >
      <div className="admin-shell" data-theme={themeMode} style={createUiThemeVariables(palette) as CSSProperties}>
      <a className="admin-skip-link" href="#admin-main-content">
        {t("app.skipToMain")}
      </a>
      <aside className="admin-sidebar">
        <button
          className="admin-brand"
          type="button"
          onClick={() => router.push("/")}
        >
          <img
            alt={siteSettings.siteName}
            src={siteSettings.authLogoDataUrl || "/logo.png"}
          />
          <span className="icedr-truncate">{siteSettings.siteName}</span>
        </button>
        <div className="admin-sidebar-label">{t("app.adminFunctions")}</div>
        <nav className="admin-panel-nav" aria-label={t("app.adminFunctions")} ref={panelNavRef}>
          {visibleAdminPanels.map((panel) => {
            const active = activePanel === panel.id;
            return (
              <div
                className="admin-panel-nav-group"
                data-expanded={
                  panel.id === "system" && active ? "true" : undefined
                }
                data-panel={panel.id}
                key={panel.id}
              >
                <button
                  aria-current={
                    active && panel.id !== "system" ? "page" : undefined
                  }
                  aria-expanded={panel.id === "system" ? active : undefined}
                  data-active={active ? "true" : undefined}
                  onClick={() =>
                    panel.id === "system" && !isPlatformAdmin
                      ? openSystemSection("external-share")
                      : openPanel(panel.id)
                  }
                  type="button"
                >
                  <LocalIcon name={panel.icon} size={16} />
                  <span>{t(panel.labelKey)}</span>
                  {panel.id === "system" ? (
                    <span className="admin-panel-nav-chevron" aria-hidden="true">
                      <LocalIcon
                        name={active ? "arrow_down" : "arrow_right"}
                        size={14}
                      />
                    </span>
                  ) : null}
                </button>
                {panel.id === "system" && active ? (
                  <div
                    className="admin-panel-subnav"
                    aria-label={t("settings.systemSettings")}
                  >
                    {visibleSystemSections.map((section) => (
                      <button
                        aria-current={
                          activeSystemSection === section.id
                            ? "page"
                            : undefined
                        }
                        data-active={
                          activeSystemSection === section.id
                            ? "true"
                            : undefined
                        }
                        key={section.id}
                        onClick={() => openSystemSection(section.id)}
                        type="button"
                      >
                        <LocalIcon name={section.icon} size={13} />
                        <span>{t(section.labelKey)}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </nav>
        <div className="admin-sidebar-status">
          <span className="admin-sidebar-status-icon" aria-hidden="true">
            <LocalIcon name="storage" size={16} />
          </span>
          <div>
            <span>{t("settings.usedStorage")}</span>
            <span>
              {displayedStorageBytes !== null
                ? formatFileSize(displayedStorageBytes, locale)
                : t("app.storageUsage")}
            </span>
          </div>
        </div>
      </aside>

      <div className="admin-main">
        <header className="admin-header">
          <div className="admin-header-title">
            <span className="admin-header-kicker">
              {t("app.adminFunctions")}
            </span>
            <span className="icedr-truncate">
              {t(activeWorkspaceHeading.labelKey)}
            </span>
          </div>
          <div className="admin-header-actions">
            {showsScopeSelector ? (
              <AdminScopeSelector
                disabled={workspaceQuery.initialLoading && !workspaceQuery.data}
                includeSystem={
                  activePanel !== "members" &&
                  !(
                    activePanel === "system" &&
                    activeSystemSection === "integrity"
                  )
                }
                onChange={changeScope}
                palette={palette}
                scope={scope}
                workspaces={workspaces}
              />
            ) : null}
            <ToolButton
              label={t("app.theme")}
              palette={palette}
              onClick={() =>
                setThemeMode((mode) => (mode === "dark" ? "light" : "dark"))
              }
            >
              <LocalIcon
                name={themeMode === "dark" ? "sun" : "dark_mode"}
                size={17}
              />
            </ToolButton>
            <ToolButton
              label={t("app.backToWorkspace")}
              palette={palette}
              showLabel
              visual="surface"
              onClick={() => router.push("/")}
            >
              <LocalIcon name="arrow_left" size={17} />
            </ToolButton>
            {shouldShowAdminGlobalRefresh(
              activePanel,
              activeSystemSection,
            ) ? (
              <ToolButton
                isPending={adminRefreshing}
                label={t("app.refresh")}
                palette={palette}
                onClick={() => void refreshAdminData()}
              >
                <LocalIcon name="refresh" size={17} />
              </ToolButton>
            ) : null}
            <AdminUserAccountMenu
              currentUser={currentUser}
              onLogout={performLogout}
              onOpenSettings={() => router.push("/settings")}
              palette={palette}
              t={t}
            />
          </div>
        </header>

        <main className="admin-workspace" id="admin-main-content" tabIndex={-1}>
          {!panelOwnsHeading ? (
            <div className="admin-workspace-heading">
              <span className="admin-workspace-icon">
                <LocalIcon name={activeWorkspaceHeading.icon} size={18} />
              </span>
              <div>
                <h1>{t(activeWorkspaceHeading.labelKey)}</h1>
                <span>{activePanelSubtitle}</span>
              </div>
            </div>
          ) : null}

          <div className="admin-panel-frame">
            <div className="admin-panel-surface">
                {activePanel === "overview" && isPlatformAdmin ? (
                  <AdminOverviewDashboard
                    data={overviewQuery.data}
                    error={overviewQuery.error ? t("admin.loadFailed") : null}
                    health={healthQuery.data}
                    healthError={healthQuery.error ? t("admin.loadFailed") : null}
                    healthRefreshing={healthQuery.refreshing}
                    healthStale={healthQuery.stale}
                    initialLoading={overviewQuery.initialLoading}
                    lastSuccessfulAt={overviewQuery.lastSuccessfulAt}
                    locale={locale}
                    onOpenAudit={openAudit}
                    onOpenStatus={() => openPanel("status")}
                    onOpenStorage={() =>
                      router.push(
                        buildAdminUrl(
                          getAdminSystemSectionPath("storage"),
                          overviewScope,
                        ),
                      )
                    }
                    onRefresh={() =>
                      void Promise.all([
                        overviewQuery.refresh(),
                        healthQuery.refresh(),
                      ])
                    }
                    palette={palette}
                    refreshing={overviewQuery.refreshing}
                    scope={scope}
                    stale={overviewQuery.stale}
                    timeZone={timeZone}
                    workspaces={workspaces}
                  />
                ) : null}
                {activePanel === "members" ? (
                  <AdminMembersPanel
                    currentUser={currentUser}
                    locale={locale}
                    palette={palette}
                    refreshSignal={membersRefreshSignal}
                    workspaceId={effectiveStorageWorkspaceId}
                    workspaces={workspaces}
                  />
                ) : null}
                {activePanel === "audit" && isPlatformAdmin ? (
                  <AdminAuditPanel
                    data={auditQuery.data}
                    error={auditQuery.error ? t("audit.loadFailed") : null}
                    filters={auditFilters}
                    initialLoading={auditQuery.initialLoading}
                    lastSuccessfulAt={auditQuery.lastSuccessfulAt}
                    onFiltersChange={changeAuditFilters}
                    onRefresh={() => void auditQuery.refresh()}
                    palette={palette}
                    refreshing={auditQuery.refreshing}
                    scope={scope}
                    showHeaderRefresh={false}
                    stale={auditQuery.stale}
                    workspaces={workspaces}
                  />
                ) : null}
                {activePanel === "status" && isPlatformAdmin ? (
                  <div className="admin-status-stack">
                    <AdminHealthCenter
                      data={healthQuery.data}
                      error={healthQuery.error ? t("admin.loadFailed") : null}
                      initialLoading={healthQuery.initialLoading}
                      lastSuccessfulAt={healthQuery.lastSuccessfulAt}
                      locale={locale}
                      onOpenSettings={(path) =>
                        router.push(buildAdminUrl(path, scope))
                      }
                      onRetry={() => void healthQuery.refresh()}
                      palette={palette}
                      refreshing={healthQuery.refreshing}
                      showHeaderRefresh={false}
                      stale={healthQuery.stale}
                      timeZone={timeZone}
                    />
                    {systemQuery.error ? (
                      <AppAlert compact tone="danger">
                        {t("admin.systemInfoLoadFailed")}
                      </AppAlert>
                    ) : null}
                    <AdminSystemStatus
                      locale={locale}
                      systemOverview={systemOverview}
                      timeZone={timeZone}
                    />
                  </div>
                ) : null}
                {activePanel === "system" ? (
                  activeSystemSection === "external-share" ? (
                    <ExternalShareAdminSettingsPage
                      embedded
                      setThemeMode={setThemeMode}
                      themeMode={themeMode}
                      workspaceId={effectiveStorageWorkspaceId}
                    />
                  ) : activeSystemSection === "oauth" ? (
                    <OAuthAdminSettingsPage
                      locale={locale}
                      palette={palette}
                      timeZone={timeZone}
                    />
                  ) : activeSystemSection === "integrity" ? (
                    <AdminStorageIntegrityPanel
                      key={scopeKey}
                      locale={locale}
                      onTaskIdChange={changeIntegrityTask}
                      palette={palette}
                      requestedTaskId={searchParams.get("task")?.trim() || null}
                      scope={scope}
                      timeZone={timeZone}
                    />
                  ) : (
                    <>
                      {activeSystemSection === "storage" && storageQuery.error ? (
                        <AppAlert compact tone="danger">
                          {t("admin.loadFailed")}
                        </AppAlert>
                      ) : null}
                      <DriveSystemSettings
                        key={effectiveStorageWorkspaceId}
                        section={activeSystemSection}
                        locale={locale}
                        onStorageUsageUpdated={() => void storageQuery.refresh()}
                        palette={palette}
                        storageUsage={storageUsage}
                        timeZone={timeZone}
                        workspaceId={effectiveStorageWorkspaceId}
                      />
                    </>
                  )
                ) : null}
            </div>
          </div>
        </main>
      </div>
      </div>
      <SecurityReauthDialog
        methods={sudoPrompt?.methods ?? null}
        onAuthenticated={(stepUp) => {
          const pending = sudoPrompt;
          setSudoPrompt(null);
          pending?.resolve(stepUp);
        }}
        onClose={() => {
          const pending = sudoPrompt;
          setSudoPrompt(null);
          pending?.resolve(null);
        }}
        open={Boolean(sudoPrompt)}
        palette={palette}
        purpose={t("settings.reauthSudoModeTitle")}
        stepUpPurpose={sudoPrompt?.purpose ?? "admin-security"}
      />
    </AdminUnsavedChangesProvider>
  );
}

function AdminUserAccountMenu({
  currentUser,
  onLogout,
  onOpenSettings,
  palette,
  t,
}: {
  currentUser: AuthUser | null;
  onLogout: () => void;
  onOpenSettings: () => void;
  palette: Palette;
  t: ReturnType<typeof useTranslations>;
}) {
  const unsavedStore = useContext(UnsavedChangesContext);
  const handleLogout = () => {
    if (unsavedStore) {
      unsavedStore.requestLeave(onLogout);
      return;
    }
    onLogout();
  };
  return (
    <UserAccountMenu
      currentUser={currentUser}
      onLogout={handleLogout}
      onOpenSettings={onOpenSettings}
      palette={palette}
      t={t}
    />
  );
}
