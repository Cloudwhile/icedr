"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AppDialogBody,
  AppDialogFooter,
  AppDialogHeader,
  AppDialogHeaderBadge,
  AppDialogShell,
  AppDialogTitle,
} from "@/components/ui/app-dialog-shell";
import { LocalIcon } from "@/components/ui/app-icon";
import { AppSelect } from "@/components/ui/app-select";
import { showAppToast } from "@/components/ui/app-toast-store";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { ProgressMeter } from "@/components/ui/progress-meter";
import { StatusPill } from "@/components/ui/status-pill";
import { StorageProviderMark } from "@/components/ui/storage-provider-mark";
import { ToolButton } from "@/components/ui/tool-button";
import { formatFileSize, getIntlLocale, type Locale, type Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import {
  cancelStorageMigrationTask,
  createStorageMigrationTask,
  fetchFileNodes,
  fetchStorageMigrationResults,
  fetchStorageMigrationTask,
  fetchStorageMigrationTasks,
  fetchStorageMounts,
  getDriveApiErrorMessage,
  retryStorageMigrationTask,
  updateFolderStorageMount,
  updateWorkspaceStorageMount,
  type FileNodeResponse,
  type StorageMigrationResult,
  type StorageMigrationTask,
  type StorageMountListResponse,
  type StoragePolicyItem,
} from "@/lib/drive-api";

type FolderOption = {
  id: string;
  name: string;
  path: string;
};

function buildWorkspaceFolderOptions(nodes: FileNodeResponse[]): FolderOption[] {
  const folders = nodes.filter((n) => n.kind === "folder" && !n.archivedAt);
  const byId = new Map(folders.map((f) => [f.id, f]));
  return folders
    .map((folder) => {
      const parts: string[] = [];
      let cur: FileNodeResponse | undefined = folder;
      let guard = 0;
      while (cur && guard < 64) {
        parts.unshift(cur.name);
        cur = cur.parentNodeId ? byId.get(cur.parentNodeId) : undefined;
        guard += 1;
      }
      return {
        id: folder.id,
        name: folder.name,
        path: `/${parts.join("/")}`,
      };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

export function StorageMountsPanel({
  locale,
  onMountsChanged,
  palette,
  policies,
  timeZone,
  workspaceId,
}: {
  locale: Locale;
  onMountsChanged: () => void;
  palette: Palette;
  policies: StoragePolicyItem[];
  timeZone?: string;
  workspaceId: string;
}) {
  const t = useTranslations();
  const wsSelectId = useId();
  const sourceSelectId = useId();
  const targetSelectId = useId();
  const folderDialogTitleId = useId();
  const folderSelectId = useId();
  const folderPolicySelectId = useId();

  const [mounts, setMounts] = useState<StorageMountListResponse | null>(null);
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState<string | null>(
    null,
  );
  const loadingMounts = loadedWorkspaceId !== workspaceId;
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const [folderDialogOpen, setFolderDialogOpen] = useState(false);
  const [folderOptions, setFolderOptions] = useState<FolderOption[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState("");
  const [selectedFolderPolicyId, setSelectedFolderPolicyId] = useState("");
  const [unmountTarget, setUnmountTarget] = useState<{
    nodeId: string;
    path: string;
  } | null>(null);

  const [tasks, setTasks] = useState<StorageMigrationTask[]>([]);
  const [failedItems, setFailedItems] = useState<StorageMigrationResult[]>([]);
  const [sourcePolicyId, setSourcePolicyId] = useState("");
  const [targetPolicyId, setTargetPolicyId] = useState("");
  const [dryRun, setDryRun] = useState(false);
  const [deleteSource, setDeleteSource] = useState(false);
  const [confirmMigrationOpen, setConfirmMigrationOpen] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const activePolicies = useMemo(
    () => policies.filter((p) => p.enabled && p.configured),
    [policies],
  );
  const configuredPolicies = useMemo(
    () => policies.filter((p) => p.configured),
    [policies],
  );
  const effectiveSourcePolicyId =
    sourcePolicyId && configuredPolicies.some((p) => p.id === sourcePolicyId)
      ? sourcePolicyId
      : configuredPolicies[0]?.id ?? "";
  const effectiveTargetPolicyId =
    targetPolicyId && activePolicies.some((p) => p.id === targetPolicyId)
      ? targetPolicyId
      : (activePolicies.find((p) => p.id !== effectiveSourcePolicyId) ??
          activePolicies[0])?.id ?? "";

  const loadAll = useCallback(async () => {
    const [mountData, taskList] = await Promise.all([
      fetchStorageMounts(workspaceId),
      fetchStorageMigrationTasks({ limit: 8 }),
    ]);
    const latest = taskList.items[0];
    const failed =
      latest && latest.progress.failed > 0
        ? (
            await fetchStorageMigrationResults(latest.id, {
              limit: 20,
              status: "failed",
            })
          ).items
        : [];
    if (!mountedRef.current) return;
    setMounts(mountData);
    setTasks(taskList.items);
    setFailedItems(failed);
  }, [workspaceId]);

  useEffect(() => {
    void loadAll()
      .catch((err) => {
        if (mountedRef.current) {
          showAppToast({
            title: getDriveApiErrorMessage(err, t, {
              fallbackKey: "admin.loadFailed",
              scope: "global",
            }),
            tone: "error",
          });
        }
      })
      .finally(() => {
        if (mountedRef.current) setLoadedWorkspaceId(workspaceId);
      });
  }, [loadAll, t, workspaceId]);

  const activeTask =
    tasks.find((item) => item.status === "queued" || item.status === "running") ??
    null;

  useEffect(() => {
    if (!activeTask) return;
    const timer = window.setInterval(() => {
      void fetchStorageMigrationTask(activeTask.id)
        .then((updated) => {
          if (!mountedRef.current) return;
          setTasks((cur) =>
            cur.map((item) => (item.id === updated.id ? updated : item)),
          );
          if (updated.status !== "queued" && updated.status !== "running") {
            void loadAll();
            onMountsChanged();
          }
        })
        .catch(() => undefined);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [activeTask, loadAll, onMountsChanged]);

  const handleWorkspaceMountChange = async (nextPolicyId: string) => {
    setSavingKey("ws-mount");
    try {
      const updated = await updateWorkspaceStorageMount(
        workspaceId,
        nextPolicyId || null,
      );
      setMounts(updated);
      onMountsChanged();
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
      setSavingKey(null);
    }
  };

  const openAddFolderMount = async () => {
    setSavingKey("load-folders");
    try {
      const nodes = await fetchFileNodes({
        workspaceId,
        spaceScope: "workspace",
      });
      const options = buildWorkspaceFolderOptions(nodes);
      setFolderOptions(options);
      setSelectedFolderId(options[0]?.id ?? "");
      setSelectedFolderPolicyId(activePolicies[0]?.id ?? "");
      setFolderDialogOpen(true);
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.loadFailed",
          scope: "global",
        }),
        tone: "error",
      });
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveFolderMount = async (nodeId: string, policyId: string | null) => {
    setSavingKey(`folder:${nodeId}`);
    try {
      await updateFolderStorageMount(nodeId, policyId);
      await loadAll();
      onMountsChanged();
      setFolderDialogOpen(false);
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
      setSavingKey(null);
    }
  };

  const startMigration = async () => {
    setConfirmMigrationOpen(false);
    setSavingKey("migration-start");
    try {
      const created = await createStorageMigrationTask({
        mode: "policy-to-policy",
        sourcePolicyId: effectiveSourcePolicyId,
        targetPolicyId: effectiveTargetPolicyId,
        workspaceId,
        dryRun,
        deleteSource: dryRun ? false : deleteSource,
      });
      setTasks((cur) => [created, ...cur.filter((item) => item.id !== created.id)]);
      setFailedItems([]);
      showAppToast({
        title: t("storageMigration.taskStarted"),
        tone: "success",
      });
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "storageMigration.startFailed",
          scope: "form",
        }),
        tone: "error",
      });
    } finally {
      setSavingKey(null);
    }
  };

  const handleCancelMigration = async (taskId: string) => {
    setSavingKey("migration-cancel");
    try {
      await cancelStorageMigrationTask(taskId);
      await loadAll();
      showAppToast({
        title: t("storageMigration.taskCanceled"),
        tone: "success",
      });
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "storageMigration.cancelFailed",
          scope: "form",
        }),
        tone: "error",
      });
    } finally {
      setSavingKey(null);
    }
  };

  const handleRetryMigration = async (taskId: string) => {
    setSavingKey("migration-retry");
    try {
      const retried = await retryStorageMigrationTask(taskId);
      setTasks((cur) => [retried, ...cur.filter((item) => item.id !== retried.id)]);
      showAppToast({
        title: t("storageMigration.taskStarted"),
        tone: "success",
      });
    } catch (error) {
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "storageMigration.startFailed",
          scope: "form",
        }),
        tone: "error",
      });
    } finally {
      setSavingKey(null);
    }
  };

  const policyNameById = useMemo(
    () => new Map(policies.map((p) => [p.id, p.name])),
    [policies],
  );
  const canStartMigration =
    Boolean(effectiveSourcePolicyId) &&
    Boolean(effectiveTargetPolicyId) &&
    effectiveSourcePolicyId !== effectiveTargetPolicyId &&
    !activeTask &&
    savingKey === null;

  const featuredTask = activeTask ?? tasks[0] ?? null;

  return (
    <div className="storage-mounts-stack">
      <section className="storage-flat-section">
        <header className="storage-flat-section-header">
          <div>
            <h3>{t("storagePolicies.mounts.workspaceTitle")}</h3>
            <p>{t("storagePolicies.mounts.inheritanceNote")}</p>
          </div>
        </header>
        <div className="storage-workspace-mount-row">
          <div className="storage-policy-field">
            <label htmlFor={wsSelectId}>
              {t("storagePolicies.mounts.workspacePolicy")}
            </label>
            <AppSelect
              disabled={loadingMounts || savingKey === "ws-mount"}
              id={wsSelectId}
              onChange={(e) => void handleWorkspaceMountChange(e.target.value)}
              options={[
                {
                  label: mounts?.globalDefaultPolicy
                    ? `${t("storagePolicies.mounts.inheritGlobal")} (${mounts.globalDefaultPolicy.name})`
                    : t("storagePolicies.mounts.inheritGlobal"),
                  value: "",
                },
                ...activePolicies.map((p) => ({
                  label: p.name,
                  value: p.id,
                })),
              ]}
              palette={palette}
              value={mounts?.workspacePolicyId ?? ""}
            />
          </div>
          {mounts?.effectiveWorkspacePolicy ? (
            <div className="storage-effective-badge">
              <StorageProviderMark
                provider={mounts.effectiveWorkspacePolicy.providerType}
                size="sm"
              />
              <div>
                <small>{t("storagePolicies.mounts.effectiveNow")}</small>
                <strong>{mounts.effectiveWorkspacePolicy.name}</strong>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <section className="storage-flat-section">
        <header className="storage-flat-section-header">
          <div>
            <h3>{t("storagePolicies.mounts.folderTitle")}</h3>
            <p>{t("storagePolicies.mounts.zeroCopyNote")}</p>
          </div>
          <ToolButton
            disabled={activePolicies.length === 0 || savingKey === "load-folders"}
            isPending={savingKey === "load-folders"}
            label={t("storagePolicies.mounts.addFolderMount")}
            onClick={() => void openAddFolderMount()}
            palette={palette}
            showLabel
            tone="accent"
            visual="solid"
          >
            <LocalIcon name="plus" size={16} />
          </ToolButton>
        </header>

        {mounts && mounts.folderMounts.length > 0 ? (
          <div className="storage-table-scroll">
            <table className="storage-policies-table">
              <thead>
                <tr>
                  <th scope="col">{t("storagePolicies.mounts.folderPath")}</th>
                  <th scope="col">{t("storagePolicies.mounts.boundPolicy")}</th>
                  <th scope="col">{t("storagePolicies.statusColumn")}</th>
                  <th scope="col">{t("storagePolicies.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {mounts.folderMounts.map((mount) => (
                  <tr key={mount.nodeId}>
                    <td>
                      <div className="storage-folder-path-cell">
                        <LocalIcon name="folder" size={16} color={palette.primary} />
                        <code className="icedr-truncate">{mount.path}</code>
                      </div>
                    </td>
                    <td>
                      <div className="storage-policy-name-cell">
                        <StorageProviderMark
                          provider={mount.providerType}
                          size="sm"
                        />
                        <span>{mount.policyName}</span>
                      </div>
                    </td>
                    <td>
                      <StatusPill
                        palette={palette}
                        tone={mount.policyEnabled ? "secure" : "risk"}
                      >
                        {mount.policyEnabled
                          ? t("admin.oauthActive")
                          : t("storagePolicies.statusFallback")}
                      </StatusPill>
                    </td>
                    <td>
                      <div className="storage-row-actions">
                        <AppSelect
                          aria-label={t("storagePolicies.mounts.boundPolicy")}
                          disabled={savingKey === `folder:${mount.nodeId}`}
                          onChange={(e) =>
                            void handleSaveFolderMount(
                              mount.nodeId,
                              e.target.value || null,
                            )
                          }
                          options={activePolicies.map((p) => ({
                            label: p.name,
                            value: p.id,
                          }))}
                          palette={palette}
                          value={mount.policyId}
                        />
                        <ToolButton
                          aria-label={`${t("storagePolicies.mounts.unmount")}: ${mount.path}`}
                          disabled={savingKey === `folder:${mount.nodeId}`}
                          label={t("storagePolicies.mounts.unmount")}
                          onClick={() =>
                            setUnmountTarget({
                              nodeId: mount.nodeId,
                              path: mount.path,
                            })
                          }
                          palette={palette}
                          tone="danger"
                        >
                          <LocalIcon name="link_off" size={15} />
                        </ToolButton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="storage-empty-inline">
            <LocalIcon name="folder_open" size={18} />
            <span>{t("storagePolicies.mounts.emptyFolders")}</span>
          </div>
        )}
      </section>

      <section className="storage-flat-section">
        <header className="storage-flat-section-header">
          <div>
            <h3>{t("storagePolicies.migration.title")}</h3>
            <p>{t("storagePolicies.migration.subtitle")}</p>
          </div>
        </header>

        <div className="storage-migration-controls">
          <div className="storage-policy-field">
            <label htmlFor={sourceSelectId}>
              {t("storagePolicies.migration.sourcePolicy")}
            </label>
            <AppSelect
              id={sourceSelectId}
              onChange={(e) => setSourcePolicyId(e.target.value)}
              options={configuredPolicies.map((p) => ({
                label: `${p.name} (${formatFileSize(p.usedBytes, locale)})`,
                value: p.id,
              }))}
              palette={palette}
              value={effectiveSourcePolicyId}
            />
          </div>

          <div className="storage-policy-field">
            <label htmlFor={targetSelectId}>
              {t("storagePolicies.migration.targetPolicy")}
            </label>
            <AppSelect
              id={targetSelectId}
              onChange={(e) => setTargetPolicyId(e.target.value)}
              options={activePolicies.map((p) => ({
                label: p.name,
                value: p.id,
              }))}
              palette={palette}
              value={effectiveTargetPolicyId}
            />
          </div>
        </div>

        <div className="storage-policy-check-row">
          <label className="storage-policy-checkbox">
            <input
              checked={dryRun}
              onChange={(e) => setDryRun(e.target.checked)}
              type="checkbox"
            />
            <span>{t("storageMigration.dryRun")}</span>
          </label>
          <label className="storage-policy-checkbox">
            <input
              checked={!dryRun && deleteSource}
              disabled={dryRun}
              onChange={(e) => setDeleteSource(e.target.checked)}
              type="checkbox"
            />
            <span>{t("storageMigration.deleteSource")}</span>
          </label>

          <div className="storage-migration-cta">
            <ToolButton
              disabled={!canStartMigration}
              isPending={savingKey === "migration-start"}
              label={t("storageMigration.start")}
              onClick={() => setConfirmMigrationOpen(true)}
              palette={palette}
              showLabel
              tone="accent"
              visual={canStartMigration ? "solid" : "surface"}
            >
              <LocalIcon name="transfer" size={16} />
            </ToolButton>
          </div>
        </div>

        {featuredTask ? (
          <div className="storage-migration-status-bar">
            <div className="storage-migration-status-top">
              <div>
                <strong>
                  {featuredTask.sourcePolicyId && featuredTask.targetPolicyId
                    ? `${policyNameById.get(featuredTask.sourcePolicyId) ?? featuredTask.sourcePolicyId} → ${policyNameById.get(featuredTask.targetPolicyId) ?? featuredTask.targetPolicyId}`
                    : featuredTask.mode}
                </strong>
                <span>
                  {`${featuredTask.progress.processed} / ${featuredTask.progress.total} · ${formatFileSize(featuredTask.progress.bytesTransferred, locale)}`}
                </span>
              </div>
              <div className="storage-row-actions">
                <StatusPill
                  palette={palette}
                  tone={
                    featuredTask.status === "completed"
                      ? "secure"
                      : featuredTask.status === "failed"
                        ? "risk"
                        : "neutral"
                  }
                >
                  {t(`storageMigration.status.${featuredTask.status}`)}
                </StatusPill>
                {featuredTask.status === "queued" ||
                featuredTask.status === "running" ? (
                  <ToolButton
                    disabled={savingKey === "migration-cancel"}
                    label={t("actions.cancel")}
                    onClick={() => void handleCancelMigration(featuredTask.id)}
                    palette={palette}
                    showLabel
                    size="sm"
                    tone="danger"
                    visual="surface"
                  >
                    <LocalIcon name="stop" size={14} />
                  </ToolButton>
                ) : featuredTask.progress.failed > 0 ||
                  failedItems.length > 0 ? (
                  <ToolButton
                    disabled={savingKey === "migration-retry"}
                    label={t("actions.retry")}
                    onClick={() => void handleRetryMigration(featuredTask.id)}
                    palette={palette}
                    showLabel
                    size="sm"
                    visual="surface"
                  >
                    <LocalIcon name="refresh" size={14} />
                  </ToolButton>
                ) : null}
              </div>
            </div>
            <ProgressMeter
              ariaLabel={t("storagePolicies.migration.title")}
              color={
                featuredTask.status === "failed"
                  ? palette.danger
                  : palette.primary
              }
              max={Math.max(1, featuredTask.progress.total)}
              palette={palette}
              value={featuredTask.progress.processed}
            />
            {featuredTask.createdAt ? (
              <small className="storage-migration-timestamp">
                {new Intl.DateTimeFormat(getIntlLocale(locale), {
                  dateStyle: "medium",
                  timeStyle: "short",
                  ...(timeZone ? { timeZone } : {}),
                }).format(new Date(featuredTask.createdAt))}
              </small>
            ) : null}
          </div>
        ) : null}
      </section>

      <ConfirmationDialog
        confirmLabel={t("storagePolicies.mounts.unmount")}
        description={t("storagePolicies.mounts.unmountConfirmDescription", {
          path: unmountTarget?.path ?? "",
        })}
        icon="link_off"
        isPending={Boolean(
          unmountTarget && savingKey === `folder:${unmountTarget.nodeId}`,
        )}
        onClose={() => setUnmountTarget(null)}
        onConfirm={() => {
          if (!unmountTarget) return;
          const target = unmountTarget;
          setUnmountTarget(null);
          void handleSaveFolderMount(target.nodeId, null);
        }}
        open={Boolean(unmountTarget)}
        palette={palette}
        title={t("storagePolicies.mounts.unmountConfirmTitle")}
        tone="warning"
      />

      <ConfirmationDialog
        confirmLabel={t("storageMigration.start")}
        description={t("storagePolicies.migration.confirmDescription", {
          source:
            policyNameById.get(effectiveSourcePolicyId) ??
            effectiveSourcePolicyId,
          target:
            policyNameById.get(effectiveTargetPolicyId) ??
            effectiveTargetPolicyId,
        })}
        icon="transfer"
        isPending={savingKey === "migration-start"}
        onClose={() => setConfirmMigrationOpen(false)}
        onConfirm={() => void startMigration()}
        open={confirmMigrationOpen}
        palette={palette}
        title={t("storagePolicies.migration.title")}
        tone={deleteSource && !dryRun ? "danger" : "warning"}
      />

      <AppDialogShell
        aria-labelledby={folderDialogTitleId}
        isDismissable={!savingKey}
        onOpenChange={(open) => {
          if (!open && !savingKey) setFolderDialogOpen(false);
        }}
        open={folderDialogOpen}
        palette={palette}
        size="sm"
      >
        <AppDialogHeader>
          <div className="icedr-dialog-heading">
            <AppDialogHeaderBadge tone="accent">
              <LocalIcon name="folder" size={17} />
            </AppDialogHeaderBadge>
            <AppDialogTitle id={folderDialogTitleId}>
              {t("storagePolicies.mounts.addFolderMount")}
            </AppDialogTitle>
          </div>
          <ToolButton
            label={t("app.close")}
            onClick={() => setFolderDialogOpen(false)}
            palette={palette}
            size="sm"
            visual="quiet"
          >
            <LocalIcon name="cross" size={16} />
          </ToolButton>
        </AppDialogHeader>
        <AppDialogBody>
          {folderOptions.length === 0 ? (
            <p className="storage-empty-inline">
              {t("storagePolicies.mounts.noFoldersAvailable")}
            </p>
          ) : (
            <div className="storage-policy-editor-stack">
              <div className="storage-policy-field">
                <label htmlFor={folderSelectId}>
                  {t("storagePolicies.mounts.folderPath")}
                </label>
                <AppSelect
                  id={folderSelectId}
                  onChange={(e) => setSelectedFolderId(e.target.value)}
                  options={folderOptions.map((f) => ({
                    label: f.path,
                    value: f.id,
                  }))}
                  palette={palette}
                  value={selectedFolderId}
                />
              </div>
              <div className="storage-policy-field">
                <label htmlFor={folderPolicySelectId}>
                  {t("storagePolicies.mounts.boundPolicy")}
                </label>
                <AppSelect
                  id={folderPolicySelectId}
                  onChange={(e) => setSelectedFolderPolicyId(e.target.value)}
                  options={activePolicies.map((p) => ({
                    label: p.name,
                    value: p.id,
                  }))}
                  palette={palette}
                  value={selectedFolderPolicyId}
                />
              </div>
            </div>
          )}
        </AppDialogBody>
        <AppDialogFooter>
          <ToolButton
            label={t("actions.cancel")}
            onClick={() => setFolderDialogOpen(false)}
            palette={palette}
            showLabel
            size="md"
            visual="surface"
          />
          <ToolButton
            disabled={!selectedFolderId || !selectedFolderPolicyId || Boolean(savingKey)}
            isPending={Boolean(savingKey)}
            label={t("admin.save")}
            onClick={() =>
              void handleSaveFolderMount(
                selectedFolderId,
                selectedFolderPolicyId,
              )
            }
            palette={palette}
            showLabel
            size="md"
            tone="accent"
            visual="solid"
          >
            <LocalIcon name="tick" size={15} />
          </ToolButton>
        </AppDialogFooter>
      </AppDialogShell>
    </div>
  );
}
