"use client";

/**
 * Refactoring UI Workflow B Constraint Brief:
 * - Hierarchy:
 *   - Primary: Local vs S3 object placement cards and single primary CTA ("Start migration").
 *   - Secondary: Migration direction selector with live eligible count/bytes, active task <progress> and cancel/retry actions.
 *   - Tertiary: Safety toggles (dry run, delete source after SHA-256 verification), failed item table, and recent history table.
 * - Tokens: Uses ICEDR Palette tokens (--migration-surface/border/ink/subtle/accent) and native <progress>/<table>/<alertdialog> primitives.
 */

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import {
  SystemBlockActions,
  SystemConfigBlock,
} from "@/components/admin/system-config-block";
import { LocalIcon } from "@/components/ui/app-icon";
import { AppSelect } from "@/components/ui/app-select";
import { showAppToast } from "@/components/ui/app-toast-store";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { ToolButton } from "@/components/ui/tool-button";
import {
  formatFileSize,
  getIntlLocale,
  type Locale,
  type Palette,
} from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import {
  cancelStorageMigrationTask,
  createStorageMigrationTask,
  fetchStorageMigrationResults,
  fetchStorageMigrationTask,
  fetchStorageMigrationTasks,
  fetchStoragePlacement,
  getDriveApiErrorMessage,
  retryStorageMigrationTask,
  type StorageMigrationMode,
  type StorageMigrationResult,
  type StorageMigrationTask,
  type StoragePlacementSummary,
  type StorageSettings,
} from "@/lib/drive-api";
import "./admin-storage-migration-panel.css";

type AdminStorageMigrationPanelProps = {
  locale: Locale;
  palette: Palette;
  storageSettings: StorageSettings;
  timeZone?: string;
};

export function AdminStorageMigrationPanel({
  locale,
  palette,
  storageSettings,
  timeZone,
}: AdminStorageMigrationPanelProps) {
  const t = useTranslations();
  const modeFieldId = useId();
  const modeHintId = useId();
  const dryRunId = useId();
  const deleteSourceId = useId();
  const deleteSourceHintId = useId();
  const progressLabelId = useId();

  const [placement, setPlacement] = useState<StoragePlacementSummary | null>(
    null,
  );
  const [tasks, setTasks] = useState<StorageMigrationTask[]>([]);
  const [failedItems, setFailedItems] = useState<StorageMigrationResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const [mode, setMode] = useState<StorageMigrationMode>("local-to-object");
  const [dryRun, setDryRun] = useState(false);
  const [deleteSource, setDeleteSource] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const mountedRef = useRef(true);
  const tRef = useRef(t);

  useEffect(() => {
    tRef.current = t;
  }, [t]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const activeTask =
    tasks.find(
      (task) => task.status === "queued" || task.status === "running",
    ) ?? null;
  const featuredTask = activeTask ?? tasks[0] ?? null;

  const fetchSnapshot = useCallback(async () => {
    const [nextPlacement, taskList] = await Promise.all([
      fetchStoragePlacement(),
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
    return { failed, nextPlacement, taskList };
  }, []);

  const refreshData = useCallback(async () => {
    setLoading(true);
    setErrorText(null);
    try {
      const { failed, nextPlacement, taskList } = await fetchSnapshot();
      if (!mountedRef.current) return;
      setPlacement(nextPlacement);
      setTasks(taskList.items);
      setFailedItems(failed);
    } catch (error) {
      if (!mountedRef.current) return;
      setErrorText(
        getDriveApiErrorMessage(error, tRef.current, {
          fallbackKey: "storageMigration.loadFailed",
          scope: "global",
        }),
      );
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [fetchSnapshot]);

  useEffect(() => {
    let canceled = false;
    void fetchSnapshot()
      .then(({ failed, nextPlacement, taskList }) => {
        if (canceled || !mountedRef.current) return;
        setErrorText(null);
        setPlacement(nextPlacement);
        setTasks(taskList.items);
        setFailedItems(failed);
      })
      .catch((error) => {
        if (canceled || !mountedRef.current) return;
        setErrorText(
          getDriveApiErrorMessage(error, tRef.current, {
            fallbackKey: "storageMigration.loadFailed",
            scope: "global",
          }),
        );
      })
      .finally(() => {
        if (!canceled && mountedRef.current) {
          setLoading(false);
        }
      });
    return () => {
      canceled = true;
    };
  }, [fetchSnapshot, storageSettings.updatedAt]);

  useEffect(() => {
    if (!activeTask) return;
    let canceled = false;
    const poll = async () => {
      try {
        const updated = await fetchStorageMigrationTask(activeTask.id);
        if (canceled || !mountedRef.current) return;
        setTasks((current) =>
          current.map((item) => (item.id === updated.id ? updated : item)),
        );
        if (updated.status !== "queued" && updated.status !== "running") {
          const translate = tRef.current;
          const statusLabel =
            updated.status === "completed"
              ? translate("storageMigration.statusCompleted")
              : updated.status === "canceled"
                ? translate("storageMigration.statusCanceled")
                : translate("storageMigration.statusFailed");
          setLiveAnnouncement(
            translate("storageMigration.taskFinishedAnnouncement", {
              migrated: updated.progress.migrated,
              status: statusLabel,
            }),
          );
          const { failed, nextPlacement, taskList } = await fetchSnapshot();
          if (!canceled && mountedRef.current) {
            setPlacement(nextPlacement);
            setTasks(taskList.items);
            setFailedItems(failed);
          }
        }
      } catch {
        // Keep current state; next interval or manual refresh will recover.
      }
    };
    const timer = window.setInterval(() => {
      void poll();
    }, 1500);
    return () => {
      canceled = true;
      window.clearInterval(timer);
    };
  }, [activeTask, fetchSnapshot]);

  const objectConfigured =
    placement?.objectStorageConfigured ??
    storageSettings.objectStorageConfigured;
  const eligibleStats = getEligibleStatsForMode(placement, mode);
  const canStart =
    Boolean(objectConfigured) && !activeTask && busyAction === null;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canStart) return;
    setConfirmOpen(true);
  };

  const handleConfirmStart = async () => {
    setConfirmOpen(false);
    setBusyAction("start");
    setErrorText(null);
    try {
      const created = await createStorageMigrationTask({
        deleteSource: dryRun ? false : deleteSource,
        dryRun,
        mode,
      });
      if (!mountedRef.current) return;
      setTasks((current) => [
        created,
        ...current.filter((item) => item.id !== created.id),
      ]);
      setFailedItems([]);
      setLiveAnnouncement(t("storageMigration.taskStarted"));
      showAppToast({
        title: t("storageMigration.taskStarted"),
        tone: "success",
      });
    } catch (error) {
      if (!mountedRef.current) return;
      const message = getDriveApiErrorMessage(error, t, {
        fallbackKey: "storageMigration.startFailed",
        scope: "form",
      });
      setErrorText(message);
      showAppToast({ title: message, tone: "error" });
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleCancel = async (taskId: string) => {
    setBusyAction("cancel");
    setErrorText(null);
    try {
      const canceled = await cancelStorageMigrationTask(taskId);
      if (!mountedRef.current) return;
      setTasks((current) =>
        current.map((item) => (item.id === canceled.id ? canceled : item)),
      );
      setLiveAnnouncement(t("storageMigration.taskCanceled"));
      showAppToast({
        title: t("storageMigration.taskCanceled"),
        tone: "success",
      });
      await refreshData();
    } catch (error) {
      if (!mountedRef.current) return;
      const message = getDriveApiErrorMessage(error, t, {
        fallbackKey: "storageMigration.cancelFailed",
        scope: "form",
      });
      setErrorText(message);
      showAppToast({ title: message, tone: "error" });
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleRetry = async (taskId: string) => {
    setBusyAction("retry");
    setErrorText(null);
    try {
      const retried = await retryStorageMigrationTask(taskId);
      if (!mountedRef.current) return;
      setTasks((current) => [
        retried,
        ...current.filter((item) => item.id !== retried.id),
      ]);
      setFailedItems([]);
      setLiveAnnouncement(t("storageMigration.retryStarted"));
      showAppToast({
        title: t("storageMigration.retryStarted"),
        tone: "success",
      });
    } catch (error) {
      if (!mountedRef.current) return;
      const message = getDriveApiErrorMessage(error, t, {
        fallbackKey: "storageMigration.retryFailed",
        scope: "form",
      });
      setErrorText(message);
      showAppToast({ title: message, tone: "error" });
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const panelStyle = {
    "--migration-accent": palette.primary,
    "--migration-border": palette.controlBorder,
    "--migration-danger": palette.danger,
    "--migration-ink": palette.ink,
    "--migration-subtle": palette.subtle,
    "--migration-success": palette.success,
    "--migration-surface": palette.surface2,
    "--migration-track": palette.controlBorder,
  } as CSSProperties;

  const isIndeterminate =
    Boolean(featuredTask) &&
    (featuredTask?.status === "queued" || featuredTask?.status === "running") &&
    (featuredTask?.progress.total ?? 0) === 0;
  const progressTotal = Math.max(featuredTask?.progress.total ?? 0, 1);
  const progressValue = Math.min(
    featuredTask?.progress.processed ?? 0,
    progressTotal,
  );
  const progressPercent = isIndeterminate
    ? null
    : Math.round((progressValue / progressTotal) * 100);

  return (
    <div id="storage-migration-section" style={panelStyle}>
      <SystemConfigBlock
        actions={
          <SystemBlockActions>
            <ToolButton
              isPending={loading}
              label={t("actions.refresh")}
              onClick={() => void refreshData()}
              palette={palette}
              showLabel
              visual="surface"
            >
              <LocalIcon name="refresh" size={16} />
            </ToolButton>
          </SystemBlockActions>
        }
        description={t("storageMigration.subtitle")}
        icon="storage"
        id="storage-migration"
        palette={palette}
        title={t("storageMigration.title")}
      >
        <div className="icedr-storage-migration">
          <div
            aria-live="polite"
            aria-atomic="true"
            className="icedr-storage-migration-live"
            role="status"
          >
            {liveAnnouncement}
          </div>

          {errorText ? (
            <div className="icedr-storage-migration-alert" role="alert">
              <LocalIcon name="exclamation" size={16} />
              <span>{errorText}</span>
            </div>
          ) : null}

          <div
            aria-label={t("storageMigration.placementTitle")}
            className="icedr-storage-placement-grid"
          >
            <article className="icedr-storage-placement-card">
              <div className="icedr-storage-placement-header">
                <span>{t("storageMigration.localBackend")}</span>
                <LocalIcon name="storage" size={15} />
              </div>
              <div
                className="icedr-storage-placement-value"
                data-testid="placement-local-bytes"
              >
                {placement
                  ? formatFileSize(placement.local.totalBytes, locale)
                  : "--"}
              </div>
              <div
                className="icedr-storage-placement-meta"
                data-testid="placement-local-counts"
              >
                {placement
                  ? t("storageMigration.placementCounts", {
                      files: placement.local.fileCount,
                      versions: placement.local.versionCount,
                    })
                  : t("storageMigration.loadingPlacement")}
              </div>
            </article>

            <article className="icedr-storage-placement-card">
              <div className="icedr-storage-placement-header">
                <span>{t("storageMigration.objectBackend")}</span>
                <LocalIcon name="connection" size={15} />
              </div>
              <div
                className="icedr-storage-placement-value"
                data-testid="placement-object-bytes"
              >
                {placement
                  ? formatFileSize(placement.object.totalBytes, locale)
                  : "--"}
              </div>
              <div
                className="icedr-storage-placement-meta"
                data-testid="placement-object-counts"
              >
                {placement
                  ? t("storageMigration.placementCounts", {
                      files: placement.object.fileCount,
                      versions: placement.object.versionCount,
                    })
                  : t("storageMigration.loadingPlacement")}
              </div>
            </article>
          </div>

          {placement && placement.activeUploads.total > 0 ? (
            <p className="icedr-storage-migration-hint">
              {t("storageMigration.activeUploadsNotice", {
                local: placement.activeUploads.local,
                multipart: placement.activeUploads.multipart,
              })}
            </p>
          ) : null}

          <form
            className="icedr-storage-migration-form"
            onSubmit={handleSubmit}
          >
            <div className="icedr-storage-migration-row">
              <div className="icedr-storage-migration-field">
                <label htmlFor={modeFieldId}>
                  {t("storageMigration.modeLabel")}
                </label>
                <AppSelect
                  aria-describedby={modeHintId}
                  disabled={Boolean(activeTask)}
                  id={modeFieldId}
                  onChange={(event) =>
                    setMode(event.target.value as StorageMigrationMode)
                  }
                  options={[
                    {
                      label: t("storageMigration.modeLocalToObject"),
                      value: "local-to-object",
                    },
                    {
                      label: t("storageMigration.modeObjectToLocal"),
                      value: "object-to-local",
                    },
                    {
                      label: t("storageMigration.modeRebalanceHybrid"),
                      value: "rebalance-hybrid",
                    },
                  ]}
                  palette={palette}
                  value={mode}
                />
                <p className="icedr-storage-migration-hint" id={modeHintId}>
                  {objectConfigured
                    ? t("storageMigration.eligibleSummary", {
                        count: eligibleStats.count,
                        size: formatFileSize(eligibleStats.bytes, locale),
                      })
                    : t("storageMigration.requiresObjectStorage")}
                </p>
              </div>

              <ToolButton
                disabled={!canStart}
                disabledReason={
                  !objectConfigured
                    ? t("storageMigration.requiresObjectStorage")
                    : activeTask
                      ? t("storageMigration.alreadyRunning")
                      : undefined
                }
                isPending={busyAction === "start"}
                label={
                  dryRun
                    ? t("storageMigration.startDryRun")
                    : t("storageMigration.startAction")
                }
                palette={palette}
                showLabel
                tone="accent"
                type="submit"
                visual="solid"
              >
                <LocalIcon name="play" size={16} />
              </ToolButton>
            </div>

            <div className="icedr-storage-migration-checks">
              <label
                className="icedr-storage-migration-check"
                data-disabled={Boolean(activeTask)}
                htmlFor={dryRunId}
              >
                <input
                  checked={dryRun}
                  disabled={Boolean(activeTask)}
                  id={dryRunId}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setDryRun(checked);
                    if (checked) setDeleteSource(false);
                  }}
                  type="checkbox"
                />
                <span>{t("storageMigration.dryRunOption")}</span>
              </label>

              <div>
                <label
                  className="icedr-storage-migration-check"
                  data-disabled={Boolean(activeTask) || dryRun}
                  htmlFor={deleteSourceId}
                >
                  <input
                    aria-describedby={deleteSourceHintId}
                    checked={!dryRun && deleteSource}
                    disabled={Boolean(activeTask) || dryRun}
                    id={deleteSourceId}
                    onChange={(event) => setDeleteSource(event.target.checked)}
                    type="checkbox"
                  />
                  <span>{t("storageMigration.deleteSourceOption")}</span>
                </label>
                <p
                  className="icedr-storage-migration-hint"
                  id={deleteSourceHintId}
                >
                  {t("storageMigration.deleteSourceHint")}
                </p>
              </div>
            </div>
          </form>

          {featuredTask ? (
            <section
              aria-labelledby={progressLabelId}
              className="icedr-storage-migration-task"
            >
              <div className="icedr-storage-migration-task-header">
                <div
                  className="icedr-storage-migration-task-title"
                  id={progressLabelId}
                >
                  <span>{formatModeLabel(featuredTask.mode, t)}</span>
                  <span
                    className="icedr-storage-migration-badge"
                    data-tone={statusTone(featuredTask.status)}
                  >
                    <LocalIcon
                      name={statusIcon(featuredTask.status)}
                      size={12}
                    />
                    <span>{formatStatusLabel(featuredTask.status, t)}</span>
                  </span>
                  {featuredTask.dryRun ? (
                    <span
                      className="icedr-storage-migration-badge"
                      data-tone="neutral"
                    >
                      {t("storageMigration.dryRunBadge")}
                    </span>
                  ) : null}
                </div>

                <div>
                  {featuredTask.status === "queued" ||
                  featuredTask.status === "running" ? (
                    <ToolButton
                      isPending={busyAction === "cancel"}
                      label={t("storageMigration.cancelAction")}
                      onClick={() => void handleCancel(featuredTask.id)}
                      palette={palette}
                      showLabel
                      tone="danger"
                      visual="surface"
                    >
                      <LocalIcon name="cross" size={15} />
                    </ToolButton>
                  ) : featuredTask.progress.failed > 0 ? (
                    <ToolButton
                      disabled={Boolean(activeTask)}
                      isPending={busyAction === "retry"}
                      label={t("storageMigration.retryFailedAction")}
                      onClick={() => void handleRetry(featuredTask.id)}
                      palette={palette}
                      showLabel
                      visual="surface"
                    >
                      <LocalIcon name="refresh" size={15} />
                    </ToolButton>
                  ) : null}
                </div>
              </div>

              <progress
                aria-labelledby={progressLabelId}
                className="icedr-storage-migration-progress"
                max={progressTotal}
                {...(isIndeterminate ? {} : { value: progressValue })}
              />

              <div className="icedr-storage-migration-metrics">
                <span>
                  {t("storageMigration.metricProgress")}:{" "}
                  <strong>
                    {featuredTask.progress.processed}/
                    {featuredTask.progress.total}
                    {progressPercent !== null ? ` (${progressPercent}%)` : ""}
                  </strong>
                </span>
                <span>
                  {t("storageMigration.metricMigrated")}:{" "}
                  <strong>{featuredTask.progress.migrated}</strong>
                </span>
                <span>
                  {t("storageMigration.metricSkipped")}:{" "}
                  <strong>{featuredTask.progress.skipped}</strong>
                </span>
                <span>
                  {t("storageMigration.metricFailed")}:{" "}
                  <strong>{featuredTask.progress.failed}</strong>
                </span>
                <span>
                  {t("storageMigration.metricTransferred")}:{" "}
                  <strong>
                    {formatFileSize(
                      featuredTask.progress.bytesTransferred,
                      locale,
                    )}
                  </strong>
                </span>
                {featuredTask.progress.sourcesDeleted > 0 ? (
                  <span>
                    {t("storageMigration.metricDeleted")}:{" "}
                    <strong>{featuredTask.progress.sourcesDeleted}</strong>
                  </span>
                ) : null}
              </div>

              {featuredTask.failureMessage ? (
                <div className="icedr-storage-migration-alert" role="alert">
                  <LocalIcon name="exclamation" size={15} />
                  <span>{featuredTask.failureMessage}</span>
                </div>
              ) : null}

              {failedItems.length > 0 ? (
                <div className="icedr-storage-migration-table-wrap">
                  <table className="icedr-storage-migration-table">
                    <caption>{t("storageMigration.failedItemsTitle")}</caption>
                    <thead>
                      <tr>
                        <th scope="col">
                          {t("storageMigration.columnObjectKey")}
                        </th>
                        <th scope="col">
                          {t("storageMigration.columnError")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {failedItems.map((item) => (
                        <tr key={item.id}>
                          <td className="icedr-storage-migration-key">
                            {item.sourceObjectKey}
                          </td>
                          <td>
                            {item.errorMessage || item.errorCode || "--"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </section>
          ) : null}

          {tasks.length > 1 ? (
            <div className="icedr-storage-migration-table-wrap">
              <table className="icedr-storage-migration-table">
                <caption>{t("storageMigration.historyTitle")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t("storageMigration.columnMode")}</th>
                    <th scope="col">{t("storageMigration.columnStatus")}</th>
                    <th scope="col">{t("storageMigration.columnSummary")}</th>
                    <th scope="col">{t("storageMigration.columnStartedAt")}</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((task) => (
                    <tr key={task.id}>
                      <td>
                        {formatModeLabel(task.mode, t)}
                        {task.dryRun
                          ? ` (${t("storageMigration.dryRunBadge")})`
                          : ""}
                      </td>
                      <td>{formatStatusLabel(task.status, t)}</td>
                      <td>
                        {task.progress.migrated}/{task.progress.total} ·{" "}
                        {formatFileSize(task.progress.bytesTransferred, locale)}
                      </td>
                      <td>
                        {formatMigrationDate(task.createdAt, locale, timeZone)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </SystemConfigBlock>

      <ConfirmationDialog
        confirmLabel={
          dryRun
            ? t("storageMigration.startDryRun")
            : t("storageMigration.confirmStartButton")
        }
        description={
          dryRun
            ? t("storageMigration.confirmDryRunDescription", {
                count: eligibleStats.count,
                mode: formatModeLabel(mode, t),
                size: formatFileSize(eligibleStats.bytes, locale),
              })
            : deleteSource
              ? t("storageMigration.confirmDeleteSourceDescription", {
                  count: eligibleStats.count,
                  mode: formatModeLabel(mode, t),
                  size: formatFileSize(eligibleStats.bytes, locale),
                })
              : t("storageMigration.confirmCopyDescription", {
                  count: eligibleStats.count,
                  mode: formatModeLabel(mode, t),
                  size: formatFileSize(eligibleStats.bytes, locale),
                })
        }
        icon={deleteSource && !dryRun ? "trash" : "play"}
        isPending={busyAction === "start"}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => void handleConfirmStart()}
        open={confirmOpen}
        palette={palette}
        title={t("storageMigration.confirmTitle")}
        tone={deleteSource && !dryRun ? "danger" : "warning"}
      />
    </div>
  );
}

function getEligibleStatsForMode(
  placement: StoragePlacementSummary | null,
  mode: StorageMigrationMode,
) {
  if (!placement) return { bytes: 0, count: 0 };
  if (mode === "local-to-object") {
    return {
      bytes: placement.eligibleForMigration.localToObjectBytes,
      count: placement.eligibleForMigration.localToObjectCount,
    };
  }
  if (mode === "object-to-local") {
    return {
      bytes: placement.eligibleForMigration.objectToLocalBytes,
      count: placement.eligibleForMigration.objectToLocalCount,
    };
  }
  return {
    bytes: placement.eligibleForMigration.rebalanceTotalBytes,
    count: placement.eligibleForMigration.rebalanceTotalCount,
  };
}

function formatModeLabel(
  mode: StorageMigrationMode,
  t: ReturnType<typeof useTranslations>,
) {
  if (mode === "local-to-object") {
    return t("storageMigration.modeLocalToObject");
  }
  if (mode === "object-to-local") {
    return t("storageMigration.modeObjectToLocal");
  }
  return t("storageMigration.modeRebalanceHybrid");
}

function formatStatusLabel(
  status: StorageMigrationTask["status"],
  t: ReturnType<typeof useTranslations>,
) {
  if (status === "queued") return t("storageMigration.statusQueued");
  if (status === "running") return t("storageMigration.statusRunning");
  if (status === "completed") return t("storageMigration.statusCompleted");
  if (status === "canceled") return t("storageMigration.statusCanceled");
  return t("storageMigration.statusFailed");
}

function statusTone(status: StorageMigrationTask["status"]) {
  if (status === "completed") return "success";
  if (status === "failed") return "danger";
  if (status === "queued" || status === "running") return "info";
  return "neutral";
}

function statusIcon(status: StorageMigrationTask["status"]) {
  if (status === "completed") return "tick" as const;
  if (status === "failed") return "exclamation" as const;
  if (status === "queued" || status === "running") return "clock" as const;
  return "info" as const;
}

function formatMigrationDate(
  value: string,
  locale: Locale,
  timeZone?: string,
) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime()) || date.getTime() <= 0) {
    return "--";
  }
  return new Intl.DateTimeFormat(getIntlLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}
