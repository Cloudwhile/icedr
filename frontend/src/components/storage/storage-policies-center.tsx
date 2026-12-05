"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ProviderAdminEmptyState,
  ProviderAdminHeaderCard,
  ProviderGroupCard,
  ProviderKpiStrip,
} from "@/components/admin/provider-admin-kit";
import { LocalIcon } from "@/components/ui/app-icon";
import { AppMenu } from "@/components/ui/app-menu";
import { showAppToast } from "@/components/ui/app-toast-store";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { StatusPill } from "@/components/ui/status-pill";
import { StorageProviderMark } from "@/components/ui/storage-provider-mark";
import { ToolButton } from "@/components/ui/tool-button";
import { formatFileSize, type Locale, type Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import {
  activateStoragePolicy,
  createStoragePolicy,
  deleteStoragePolicy,
  fetchStoragePolicies,
  getDriveApiErrorMessage,
  testStoragePolicy,
  updateStoragePolicy,
  type CreateStoragePolicyInput,
  type StoragePolicyItem,
  type StoragePolicyListResponse,
  type StoragePolicyProviderType,
  type StoragePolicyStatus,
  type StoragePolicyTestResponse,
  type TestStoragePolicyInput,
  type UpdateStoragePolicyInput,
} from "@/lib/drive-api";
import { StorageMountsPanel } from "./storage-mounts-panel";
import {
  StoragePolicyDialog,
  type StoragePolicyEditorMode,
} from "./storage-policy-dialog";
import { STORAGE_PROVIDER_TEMPLATES } from "./storage-provider-templates";
import "./storage-policies-center.css";

type StorageCenterTab = "policies" | "mounts" | "quota";

const STORAGE_TABLE_COLUMNS =
  "minmax(148px, 1.15fr) minmax(156px, 1.25fr) minmax(104px, 0.8fr) minmax(72px, 0.55fr) minmax(88px, 0.65fr) minmax(210px, auto)";

export function StoragePoliciesCenter({
  locale,
  onPoliciesMutated,
  palette,
  quotaAndUsageContent,
  timeZone,
  workspaceId,
}: {
  locale: Locale;
  onPoliciesMutated?: () => void;
  palette: Palette;
  quotaAndUsageContent: ReactNode;
  timeZone?: string;
  workspaceId: string;
}) {
  const t = useTranslations();
  const [activeTab, setActiveTab] = useState<StorageCenterTab>("policies");
  const [data, setData] = useState<StoragePolicyListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [providerFilter, setProviderFilter] = useState<
    StoragePolicyProviderType | "all"
  >("all");
  const [statusFilter, setStatusFilter] = useState<
    StoragePolicyStatus | "all"
  >("all");
  const [query, setQuery] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] =
    useState<StoragePolicyEditorMode>("create");
  const [editingPolicy, setEditingPolicy] =
    useState<StoragePolicyItem | null>(null);
  const [initialProviderType, setInitialProviderType] =
    useState<StoragePolicyProviderType>("cloudflare-r2");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [testResult, setTestResult] =
    useState<StoragePolicyTestResponse | null>(null);
  const [deleteTarget, setDeleteTarget] =
    useState<StoragePolicyItem | null>(null);

  const refresh = useCallback(async () => {
    const next = await fetchStoragePolicies();
    setData(next);
    return next;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchStoragePolicies()
      .then((next) => {
        if (!cancelled) setData(next);
      })
      .catch((error) => {
        if (!cancelled) {
          showAppToast({
            title: getDriveApiErrorMessage(error, t, {
              fallbackKey: "admin.loadFailed",
              scope: "global",
            }),
            tone: "error",
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  const policies = useMemo(() => data?.policies ?? [], [data]);
  const summary = data?.summary ?? {
    active: 0,
    defaultPolicyId: null,
    draft: 0,
    mounted: 0,
    total: 0,
  };
  const hasFilters =
    providerFilter !== "all" || statusFilter !== "all" || query.trim().length > 0;

  const filteredPolicies = useMemo(() => {
    const q = query.trim().toLowerCase();
    return policies.filter((item) => {
      if (providerFilter !== "all" && item.providerType !== providerFilter) {
        return false;
      }
      if (statusFilter !== "all" && item.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.bucket.toLowerCase().includes(q) ||
        item.endpoint.toLowerCase().includes(q) ||
        (item.localResolvedPath ?? "").toLowerCase().includes(q)
      );
    });
  }, [policies, providerFilter, query, statusFilter]);

  const groupedPolicies = useMemo(() => {
    return STORAGE_PROVIDER_TEMPLATES.map((template) => ({
      rows: filteredPolicies.filter((item) => item.providerType === template.id),
      template,
    })).filter(({ rows, template }) =>
      providerFilter === "all" ? rows.length > 0 : template.id === providerFilter,
    );
  }, [filteredPolicies, providerFilter]);

  const defaultPolicy = useMemo(
    () => policies.find((item) => item.isDefault) ?? null,
    [policies],
  );

  const openCreate = (provider?: StoragePolicyProviderType) => {
    setDialogMode("create");
    setEditingPolicy(null);
    setInitialProviderType(provider ?? "cloudflare-r2");
    setDialogError(null);
    setTestResult(null);
    setDialogOpen(true);
  };

  const openEdit = (policy: StoragePolicyItem) => {
    setDialogMode("edit");
    setEditingPolicy(policy);
    setInitialProviderType(policy.providerType);
    setDialogError(null);
    setTestResult(null);
    setDialogOpen(true);
  };

  const resetFilters = () => {
    setProviderFilter("all");
    setStatusFilter("all");
    setQuery("");
  };

  const handleSavePolicy = async (
    payload: CreateStoragePolicyInput | UpdateStoragePolicyInput,
    _activateNow: boolean,
  ) => {
    setBusyKey("dialog-save");
    setDialogError(null);
    try {
      if (dialogMode === "create") {
        await createStoragePolicy(payload as CreateStoragePolicyInput);
      } else if (editingPolicy) {
        await updateStoragePolicy(editingPolicy.id, payload);
      }
      await refresh();
      onPoliciesMutated?.();
      setDialogOpen(false);
      showAppToast({ title: t("admin.saved"), tone: "success" });
    } catch (error) {
      setDialogError(
        getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.saveFailed",
          scope: "form",
        }),
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestPolicy = async (input: TestStoragePolicyInput) => {
    setBusyKey("dialog-test");
    setDialogError(null);
    setTestResult(null);
    try {
      const res = await testStoragePolicy(input);
      setTestResult(res);
      showAppToast({
        title: t("storagePolicies.testPassed", { target: res.target }),
        tone: "success",
      });
    } catch (error) {
      setDialogError(
        getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.objectStorageTestFailed",
          scope: "form",
        }),
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleQuickTest = async (policy: StoragePolicyItem) => {
    setBusyKey(`test:${policy.id}`);
    try {
      const res = await testStoragePolicy({ policyId: policy.id });
      showAppToast({
        title: t("storagePolicies.testPassed", { target: res.target }),
        tone: "success",
      });
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.objectStorageTestFailed",
          scope: "form",
        }),
        tone: "error",
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSetDefault = async (policy: StoragePolicyItem) => {
    setBusyKey(`default:${policy.id}`);
    try {
      await activateStoragePolicy(policy.id, true);
      await refresh();
      onPoliciesMutated?.();
      showAppToast({
        title: t("storagePolicies.defaultUpdated", { name: policy.name }),
        tone: "success",
      });
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.saveFailed",
          scope: "form",
        }),
        tone: "error",
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleEnable = async (policy: StoragePolicyItem) => {
    setBusyKey(`toggle:${policy.id}`);
    try {
      if (policy.enabled) {
        await updateStoragePolicy(policy.id, { enabled: false });
      } else {
        await activateStoragePolicy(policy.id, false);
      }
      await refresh();
      onPoliciesMutated?.();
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
      setBusyKey(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyKey(`delete:${deleteTarget.id}`);
    try {
      await deleteStoragePolicy(deleteTarget.id);
      setDeleteTarget(null);
      await refresh();
      onPoliciesMutated?.();
      showAppToast({
        title: t("storagePolicies.deleted"),
        tone: "success",
      });
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.saveFailed",
          scope: "form",
        }),
        tone: "error",
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="storage-center-root">
      <div
        aria-label={t("settings.storagePolicy")}
        className="storage-center-tabs"
        role="tablist"
      >
        {(
          [
            {
              id: "policies",
              icon: "storage",
              label: t("storagePolicies.tabs.policies"),
            },
            {
              id: "mounts",
              icon: "folder_open",
              label: t("storagePolicies.tabs.mounts"),
            },
            {
              id: "quota",
              icon: "activity",
              label: t("storagePolicies.tabs.quota"),
            },
          ] as const
        ).map((tab, index, allTabs) => (
          <button
            aria-controls={`storage-center-panel-${tab.id}`}
            aria-selected={activeTab === tab.id}
            className="storage-center-tab"
            data-active={activeTab === tab.id ? "true" : undefined}
            id={`storage-center-tab-${tab.id}`}
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            onKeyDown={(event) => {
              let nextIndex = -1;
              if (event.key === "ArrowRight") {
                nextIndex = (index + 1) % allTabs.length;
              } else if (event.key === "ArrowLeft") {
                nextIndex = (index - 1 + allTabs.length) % allTabs.length;
              } else if (event.key === "Home") {
                nextIndex = 0;
              } else if (event.key === "End") {
                nextIndex = allTabs.length - 1;
              }
              if (nextIndex >= 0) {
                event.preventDefault();
                const nextTab = allTabs[nextIndex]!;
                setActiveTab(nextTab.id);
                document
                  .getElementById(`storage-center-tab-${nextTab.id}`)
                  ?.focus();
              }
            }}
            role="tab"
            tabIndex={activeTab === tab.id ? 0 : -1}
            type="button"
          >
            <LocalIcon name={tab.icon} size={15} />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {activeTab === "policies" ? (
        <div
          aria-labelledby="storage-center-tab-policies"
          className="storage-center-panel"
          id="storage-center-panel-policies"
          role="tabpanel"
        >
          <ProviderAdminHeaderCard
            actions={
              <>
                <ToolButton
                  showLabel
                  disabled={busyKey !== null}
                  label={t("storagePolicies.addPolicy")}
                  onClick={() => openCreate()}
                  palette={palette}
                  size="md"
                  tone="accent"
                  visual="solid"
                >
                  <LocalIcon name="plus" size={16} />
                </ToolButton>
                {defaultPolicy ? (
                  <StatusPill palette={palette} tone="secure">
                    {`${t("storagePolicies.defaultBadge")}: ${defaultPolicy.name}`}
                  </StatusPill>
                ) : null}
              </>
            }
            disabled={busyKey !== null}
            hideFilters={policies.length === 0}
            kpis={
              <ProviderKpiStrip
                items={[
                  {
                    label: t("storagePolicies.kpi.total"),
                    tone: "neutral",
                    value: summary.total,
                  },
                  {
                    label: t("storagePolicies.kpi.active"),
                    tone: "secure",
                    value: summary.active,
                  },
                  {
                    label: t("storagePolicies.kpi.mounted"),
                    tone: "accent",
                    value: summary.mounted,
                  },
                  {
                    label: t("storagePolicies.kpi.draft"),
                    tone: "warning",
                    value: summary.draft,
                  },
                ]}
              />
            }
            onProviderFilterChange={(value) =>
              setProviderFilter(value as StoragePolicyProviderType | "all")
            }
            onQueryChange={setQuery}
            onRefresh={() => {
              setLoading(true);
              void refresh().finally(() => setLoading(false));
            }}
            onStatusFilterChange={(value) =>
              setStatusFilter(value as StoragePolicyStatus | "all")
            }
            palette={palette}
            providerFilter={providerFilter}
            providerFilterLabel={t("storagePolicies.filterProvider")}
            providerOptions={[
              { label: t("storagePolicies.allProviders"), value: "all" },
              ...STORAGE_PROVIDER_TEMPLATES.map((template) => ({
                label: t(template.labelKey),
                value: template.id,
              })),
            ]}
            query={query}
            refreshLabel={t("app.refresh")}
            refreshPending={loading}
            searchLabel={t("storagePolicies.searchPlaceholder")}
            searchPlaceholder={t("storagePolicies.searchPlaceholder")}
            statusFilter={statusFilter}
            statusFilterLabel={t("storagePolicies.statusColumn")}
            statusOptions={[
              { label: t("admin.oauthStatusAll"), value: "all" },
              { label: t("storagePolicies.defaultBadge"), value: "default" },
              { label: t("admin.oauthActive"), value: "active" },
              { label: t("admin.oauthInactive"), value: "disabled" },
              { label: t("admin.oauthDraft"), value: "draft" },
            ]}
          />

          <div className="icedr-provider-groups">
            {groupedPolicies.length === 0 ? (
              <ProviderAdminEmptyState
                action={
                  <ToolButton
                    showLabel
                    disabled={busyKey !== null}
                    label={t(
                      hasFilters
                        ? "audit.resetFilters"
                        : "storagePolicies.addPolicy",
                    )}
                    onClick={hasFilters ? resetFilters : () => openCreate()}
                    palette={palette}
                    size="md"
                    tone={hasFilters ? "neutral" : "accent"}
                    visual={hasFilters ? "surface" : "solid"}
                  >
                    <LocalIcon name={hasFilters ? "undo" : "plus"} size={16} />
                  </ToolButton>
                }
                icon="storage"
                title={t("admin.oauthProviderEmpty")}
              />
            ) : (
              groupedPolicies.map(({ rows, template }) => (
                <ProviderGroupCard
                  collapsed={collapsedGroups.has(template.id)}
                  columns={[
                    t("storagePolicies.policyName"),
                    t("storagePolicies.targetColumn"),
                    t("storagePolicies.usageColumn"),
                    t("storagePolicies.kpi.mounted"),
                    t("storagePolicies.statusColumn"),
                    t("storagePolicies.actions"),
                  ]}
                  countLabel={t("admin.oauthProviderConfigCount", {
                    count: rows.length,
                  })}
                  emptyContent={
                    <>
                      <span>{t("admin.oauthProviderEmpty")}</span>
                      <ToolButton
                        showLabel
                        disabled={busyKey !== null}
                        label={t(
                          hasFilters
                            ? "audit.resetFilters"
                            : "storagePolicies.addPolicy",
                        )}
                        onClick={
                          hasFilters ? resetFilters : () => openCreate(template.id)
                        }
                        palette={palette}
                        size="sm"
                        tone={hasFilters ? "neutral" : "accent"}
                        visual="surface"
                      >
                        <LocalIcon name={hasFilters ? "undo" : "plus"} size={15} />
                      </ToolButton>
                    </>
                  }
                  gridTemplateColumns={STORAGE_TABLE_COLUMNS}
                  isEmpty={rows.length === 0}
                  key={template.id}
                  mark={<StorageProviderMark provider={template.id} size="md" />}
                  onToggle={() =>
                    setCollapsedGroups((current) => {
                      const next = new Set(current);
                      if (next.has(template.id)) next.delete(template.id);
                      else next.add(template.id);
                      return next;
                    })
                  }
                  palette={palette}
                  subtitle={t(template.captionKey)}
                  title={t(template.labelKey)}
                >
                  {rows.map((policy) => {
                    const targetDesc =
                      policy.providerType === "local"
                        ? policy.localResolvedPath ||
                          (policy.localSubpath
                            ? `/${policy.localSubpath}`
                            : t("storagePolicies.localRootDefault"))
                        : policy.bucket
                          ? `${policy.bucket} · ${policy.region}`
                          : "--";
                    const statusTone =
                      policy.status === "default" || policy.status === "active"
                        ? "secure"
                        : policy.status === "draft"
                          ? "warning"
                          : "neutral";
                    const statusText =
                      policy.status === "default"
                        ? t("storagePolicies.defaultBadge")
                        : policy.status === "active"
                          ? t("admin.oauthActive")
                          : policy.status === "draft"
                            ? t("admin.oauthDraft")
                            : t("admin.oauthInactive");
                    const canDelete =
                      policy.id !== "sp_default_local" && !policy.isDefault;
                    const busy = busyKey !== null;

                    return (
                      <div
                        className="icedr-provider-table-grid icedr-provider-table-row"
                        key={policy.id}
                        role="row"
                      >
                        <div
                          className="icedr-provider-table-cell storage-policy-name-cell"
                          role="cell"
                        >
                          <strong className="icedr-truncate">{policy.name}</strong>
                          <small className="icedr-truncate">
                            {t(template.labelKey)}
                          </small>
                        </div>

                        <div className="icedr-provider-table-cell" role="cell">
                          <code className="storage-target-code icedr-truncate">
                            {targetDesc}
                          </code>
                        </div>

                        <div
                          className="icedr-provider-table-cell storage-num-cell"
                          role="cell"
                        >
                          <strong>
                            {formatFileSize(policy.usedBytes, locale)}
                          </strong>
                          <small>
                            {t("admin.fileCountValue", {
                              count: policy.fileCount,
                            })}
                          </small>
                        </div>

                        <div
                          className="icedr-provider-table-cell storage-num-cell"
                          role="cell"
                        >
                          {policy.mountCount}
                        </div>

                        <div className="icedr-provider-table-cell" role="cell">
                          <StatusPill palette={palette} tone={statusTone}>
                            {statusText}
                          </StatusPill>
                        </div>

                        <div
                          className="icedr-provider-table-cell icedr-provider-table-actions"
                          role="cell"
                        >
                          <ToolButton
                            showLabel
                            disabled={busy}
                            label={t("actions.edit")}
                            onClick={() => openEdit(policy)}
                            palette={palette}
                            size="sm"
                            visual="surface"
                          >
                            <LocalIcon name="pencil" size={14} />
                          </ToolButton>

                          {policy.enabled ? (
                            <ToolButton
                              showLabel
                              disabled={policy.isDefault || busy}
                              disabledReason={
                                policy.isDefault
                                  ? t("storagePolicies.defaultBadge")
                                  : undefined
                              }
                              isPending={busyKey === `toggle:${policy.id}`}
                              label={t("admin.oauthDeactivate")}
                              onClick={() => void handleToggleEnable(policy)}
                              palette={palette}
                              size="sm"
                              tone="danger"
                              visual="surface"
                            >
                              <LocalIcon name="ban" size={14} />
                            </ToolButton>
                          ) : (
                            <ToolButton
                              showLabel
                              disabled={!policy.configured || busy}
                              disabledReason={
                                !policy.configured
                                  ? t("admin.oauthConfigRequired")
                                  : undefined
                              }
                              isPending={busyKey === `toggle:${policy.id}`}
                              label={t("admin.oauthActivate")}
                              onClick={() => void handleToggleEnable(policy)}
                              palette={palette}
                              size="sm"
                              tone="success"
                              visual="surface"
                            >
                              <LocalIcon name="power" size={14} />
                            </ToolButton>
                          )}

                          <AppMenu
                            ariaLabel={`${policy.name}: ${t("actions.more")}`}
                            items={[
                              {
                                disabled: busy || !policy.configured,
                                icon: <LocalIcon name="connection" size={15} />,
                                label: t("storagePolicies.testConnection"),
                                onClick: () => void handleQuickTest(policy),
                                value: "test",
                              },
                              ...(!policy.isDefault && policy.configured
                                ? [
                                    {
                                      disabled: busy,
                                      icon: <LocalIcon name="star" size={15} />,
                                      label: t("storagePolicies.makeDefault"),
                                      onClick: () =>
                                        void handleSetDefault(policy),
                                      value: "make-default",
                                    },
                                  ]
                                : []),
                              ...(canDelete
                                ? [
                                    {
                                      disabled: busy,
                                      icon: <LocalIcon name="trash" size={15} />,
                                      label: t("actions.deletePermanently"),
                                      onClick: () => setDeleteTarget(policy),
                                      separatorBefore: true,
                                      tone: "danger" as const,
                                      value: "delete",
                                    },
                                  ]
                                : []),
                            ]}
                            palette={palette}
                          >
                            <ToolButton
                              disabled={busy}
                              label={t("actions.more")}
                              palette={palette}
                              size="sm"
                              visual="surface"
                            >
                              <LocalIcon name="menu7" size={15} />
                            </ToolButton>
                          </AppMenu>
                        </div>
                      </div>
                    );
                  })}
                </ProviderGroupCard>
              ))
            )}
          </div>
        </div>
      ) : null}

      {activeTab === "mounts" ? (
        <div
          aria-labelledby="storage-center-tab-mounts"
          className="storage-center-panel"
          id="storage-center-panel-mounts"
          role="tabpanel"
        >
          <StorageMountsPanel
            locale={locale}
            onMountsChanged={() => {
              void refresh();
              onPoliciesMutated?.();
            }}
            palette={palette}
            policies={policies}
            timeZone={timeZone}
            workspaceId={workspaceId || "workspace-default"}
          />
        </div>
      ) : null}

      {activeTab === "quota" ? (
        <div
          aria-labelledby="storage-center-tab-quota"
          className="storage-center-panel storage-center-quota-wrap"
          id="storage-center-panel-quota"
          role="tabpanel"
        >
          {quotaAndUsageContent}
        </div>
      ) : null}

      <StoragePolicyDialog
        busy={busyKey === "dialog-save" || busyKey === "dialog-test"}
        errorText={dialogError}
        initialPolicy={editingPolicy}
        initialProviderType={initialProviderType}
        key={`${dialogMode}:${editingPolicy?.id ?? initialProviderType}:${dialogOpen ? "open" : "closed"}`}
        mode={dialogMode}
        onClose={() => setDialogOpen(false)}
        onSave={(payload, activateNow) =>
          void handleSavePolicy(payload, activateNow)
        }
        onTest={(payload) => void handleTestPolicy(payload)}
        open={dialogOpen}
        palette={palette}
        testResult={testResult}
      />

      <ConfirmationDialog
        confirmLabel={t("actions.delete")}
        description={t("storagePolicies.deleteConfirm", {
          name: deleteTarget?.name ?? "",
        })}
        icon="trash"
        isPending={Boolean(
          deleteTarget && busyKey === `delete:${deleteTarget.id}`,
        )}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        open={Boolean(deleteTarget)}
        palette={palette}
        title={t("storagePolicies.deleteTitle")}
        tone="danger"
      />
    </div>
  );
}
