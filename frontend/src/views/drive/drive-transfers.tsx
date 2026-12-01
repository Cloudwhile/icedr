"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { EChart, type EChartOption } from "@/components/ui/e-chart";
import { MotionList } from "@/components/ui/motion";
import { ProgressMeter } from "@/components/ui/progress-meter";
import { useLocale, useTranslations } from "@/i18n/react";
import { formatFileSize, type DriveItem, type Locale, type LocalIconName, type Palette } from "@/features/file/model";
import {
  canExecuteTaskRetry,
  getTaskLifecycleGroup,
  getTaskLifecycleFailureMessageKey,
  resolveTaskLifecycleErrorMessage,
  resolveTaskLifecycleStatus,
} from "@/features/file/task-lifecycle";
import {
  persistUploadPreferences,
  readUploadPreferences,
} from "@/features/file/upload-preferences";
import type { TransferRow, TransferStatus } from "./drive-types";
import { formatRemainingTime } from "./drive-formatters";
import { ItemIcon, LocalIcon, StatusPill, ToolButton } from "./drive-primitives";

export type TransfersModuleProps = {
  attentionRequestKey?: number;
  controllableTransferIds?: string[];
  onCancelTransfer?: (id: string) => void;
  onDeleteTransfer?: (id: string) => void;
  onAttentionRequestHandled?: () => void;
  onPauseTransfer?: (id: string) => void;
  onResumeTransfer?: (id: string) => void;
  onRetryTransfer?: (id: string) => void;
  palette: Palette;
  rows: TransferRow[];
};

type TransferFilter = "all" | "attention" | "canceled" | "completed" | "paused" | "uploading";
type TransferSectionId = Exclude<TransferFilter, "all">;

type TransferSection = {
  icon: LocalIconName;
  id: TransferSectionId;
  rows: TransferRow[];
  title: string;
};

export function TransfersModule({
  attentionRequestKey = 0,
  controllableTransferIds = [],
  onCancelTransfer,
  onDeleteTransfer,
  onAttentionRequestHandled,
  onPauseTransfer,
  onResumeTransfer,
  onRetryTransfer,
  palette,
  rows,
}: TransfersModuleProps) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const [statusFilter, setStatusFilter] = useState<TransferFilter>("all");
  const [confirmClearFinished, setConfirmClearFinished] = useState(false);
  const attentionTabRef = useRef<HTMLButtonElement | null>(null);
  const [uploadPreferences, setUploadPreferences] = useState(readUploadPreferences);
  const uploadSettingsDescriptionId = useId();
  const tabsId = useId();
  const controllableTransferIdSet = useMemo(() => new Set(controllableTransferIds), [controllableTransferIds]);
  const uploadingRows = rows.filter((row) => getTaskLifecycleGroup(row) === "active");
  const completedRows = rows.filter((row) => getTaskLifecycleGroup(row) === "completed");
  const attentionRows = rows.filter((row) => getTaskLifecycleGroup(row) === "attention");
  const canceledRows = rows.filter((row) => getTaskLifecycleGroup(row) === "canceled");
  const pausedRows = rows.filter((row) => getTaskLifecycleGroup(row) === "paused");
  const retryableFailedRows = attentionRows.filter((row) => row.recoveryRequired || canExecuteTaskRetry(row, controllableTransferIdSet.has(row.id)));
  const finishedRows = [...completedRows, ...canceledRows];
  const speedSamples = useMemo(
    () => rows
      .filter((row) => resolveTaskLifecycleStatus(row) === "running" && row.speedBytesPerSecond && row.speedBytesPerSecond > 0)
      .slice(0, 8)
      .map((row) => ({
        id: row.id,
        name: row.name,
        speedBytesPerSecond: row.speedBytesPerSecond ?? 0,
      })),
    [rows],
  );
  const speedValues = useMemo(() => speedSamples.map((row) => row.speedBytesPerSecond), [speedSamples]);
  const speedChartOption = useMemo(
    () => buildTransferSpeedOption(speedValues, palette, locale),
    [locale, palette, speedValues],
  );
  const totalBytes = rows.reduce((sum, row) => sum + (row.totalBytes ?? row.loadedBytes ?? 0), 0);
  const totalSpeed = rows.reduce((sum, row) => sum + (row.speedBytesPerSecond ?? 0), 0);
  const sections: TransferSection[] = [
    { icon: "upload", id: "uploading", rows: uploadingRows, title: t("transfers.activeUploads") },
    { icon: "pause", id: "paused", rows: pausedRows, title: t("transfers.paused") },
    { icon: "tick", id: "completed", rows: completedRows, title: t("transfers.completed") },
    { icon: "exclamation", id: "attention", rows: attentionRows, title: t("transfers.needsAttention") },
    { icon: "stop", id: "canceled", rows: canceledRows, title: t("transfers.canceled") },
  ];
  const visibleSections = sections
    .filter((section) => statusFilter === "all" || section.id === statusFilter)
    .filter((section) => statusFilter !== "all" || section.rows.length > 0);
  const visibleRows = visibleSections.flatMap((section) => section.rows);
  const transferTabs: Array<{ count: number; label: string; value: TransferFilter }> = [
    { count: rows.length, label: t("transfers.allUploads"), value: "all" },
    { count: uploadingRows.length, label: t("transfers.activeUploads"), value: "uploading" },
    { count: completedRows.length, label: t("transfers.completed"), value: "completed" },
    { count: attentionRows.length, label: t("transfers.needsAttention"), value: "attention" },
    { count: canceledRows.length, label: t("transfers.canceled"), value: "canceled" },
    { count: pausedRows.length, label: t("transfers.paused"), value: "paused" },
  ];

  useEffect(() => {
    if (attentionRequestKey <= 0) return;
    const frame = window.requestAnimationFrame(() => {
      setStatusFilter("attention");
      attentionTabRef.current?.focus();
      attentionTabRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      onAttentionRequestHandled?.();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [attentionRequestKey, onAttentionRequestHandled]);

  return (
    <div className="drive-module-stack drive-transfers-module">
      <div className="drive-transfer-toolbar">
        <div className="drive-transfer-tabs" role="tablist" aria-label={t("transfers.title")}>
          {transferTabs.map((tab, index) => (
            <button
              key={tab.value}
              id={`${tabsId}-tab-${tab.value}`}
              type="button"
              aria-controls={`${tabsId}-panel`}
              aria-selected={statusFilter === tab.value}
              data-active={statusFilter === tab.value ? "true" : undefined}
              onClick={() => setStatusFilter(tab.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                const next = event.key === "Home" ? 0
                  : event.key === "End" ? transferTabs.length - 1
                  : event.key === "ArrowRight" ? (index + 1) % transferTabs.length
                  : event.key === "ArrowLeft" ? (index - 1 + transferTabs.length) % transferTabs.length
                  : null;
                if (next === null) return;
                event.preventDefault();
                setStatusFilter(transferTabs[next].value);
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
              }}
              ref={tab.value === "attention" ? attentionTabRef : undefined}
              role="tab"
              tabIndex={statusFilter === tab.value ? 0 : -1}
            >
              <span>{tab.label}</span>
              <strong>{tab.count}</strong>
            </button>
          ))}
        </div>
        {(retryableFailedRows.length > 0 && onRetryTransfer) || (finishedRows.length > 0 && onDeleteTransfer) ? (
          <div className="drive-transfer-toolbar-actions">
            {retryableFailedRows.length > 0 && onRetryTransfer ? (
              <ToolButton
                label={t("transfers.retryAllFailed")}
                onClick={() => retryableFailedRows.forEach((row) => onRetryTransfer(row.id))}
                palette={palette}
                showLabel
                size="sm"
                visual="surface"
              >
                <LocalIcon name="refresh" size={15} />
              </ToolButton>
            ) : null}
            {finishedRows.length > 0 && onDeleteTransfer ? (
              <ToolButton
                label={t("transfers.clearFinished")}
                onClick={() => setConfirmClearFinished(true)}
                palette={palette}
                showLabel
                size="sm"
                tone="danger"
                visual="surface"
              >
                <LocalIcon name="trash" size={15} />
              </ToolButton>
            ) : null}
          </div>
        ) : null}
      </div>

      {rows.length > 0 ? (
        <div className="drive-kpi-strip drive-transfers-summary" role="list" aria-label={t("transfers.queueSummary")}>
          <TransferSummaryMetric
            icon="transfer"
            label={t("transfers.allUploads")}
            tone="blue"
            value={String(rows.length)}
          />
          <TransferSummaryMetric
            icon="upload"
            label={t("transfers.activeUploads")}
            tone={uploadingRows.length > 0 ? "blue" : "neutral"}
            value={String(uploadingRows.length)}
          />
          <TransferSummaryMetric
            icon="tick"
            label={t("transfers.completed")}
            tone={completedRows.length > 0 ? "success" : "neutral"}
            value={String(completedRows.length)}
          />
          <TransferSummaryMetric
            icon="exclamation"
            label={t("transfers.needsAttention")}
            tone={attentionRows.length > 0 ? "danger" : "neutral"}
            value={String(attentionRows.length)}
          />
          <TransferSummaryMetric
            icon="activity"
            label={t("transfers.totalSize")}
            value={formatFileSize(totalBytes || null, locale)}
          />
        </div>
      ) : null}

      <section className="drive-module-split drive-transfer-board">
        <div
          aria-labelledby={`${tabsId}-tab-${statusFilter}`}
          className="drive-module-panel drive-transfer-queue-panel"
          id={`${tabsId}-panel`}
          role="tabpanel"
        >
          {visibleRows.length === 0 ? <EmptyModuleState icon="upload" title={t("transfers.emptyTitle")} hint={t("transfers.emptyHint")} /> : null}
          {visibleRows.length > 0 ? (
            <div className="drive-transfer-table drive-transfer-section-stack">
              {visibleSections.map((section) => (
                <TransferSectionTable
                  key={section.id}
                  controllableTransferIdSet={controllableTransferIdSet}
                  locale={locale}
                  onCancelTransfer={onCancelTransfer}
                  onDeleteTransfer={onDeleteTransfer}
                  onPauseTransfer={onPauseTransfer}
                  onResumeTransfer={onResumeTransfer}
                  onRetryTransfer={onRetryTransfer}
                  palette={palette}
                  section={section}
                />
              ))}
            </div>
          ) : null}
        </div>

        <aside className="drive-module-side-stack">
          <section className="drive-module-side-card drive-transfer-settings-card">
            <ModulePanelHeader icon="settings" title={t("transfers.uploadSettings")} compact />
            <div aria-describedby={uploadSettingsDescriptionId} aria-label={t("transfers.uploadSettings")} className="drive-transfer-settings" role="group" title={t("transfers.newUploadsOnly")}>
              <span className="drive-transfer-settings-note" id={uploadSettingsDescriptionId}>{t("transfers.newUploadsOnly")}</span>
              <UploadSettingSelect
                descriptionId={uploadSettingsDescriptionId}
                label={t("transfers.concurrentUploads")}
                onChange={(value) => {
                  const next = {
                    ...uploadPreferences,
                    concurrentUploadLimit: Number(value),
                  };
                  setUploadPreferences(next);
                  persistUploadPreferences(next);
                }}
                options={[
                  { label: "1", value: "1" },
                  { label: "2", value: "2" },
                  { label: "3", value: "3" },
                  { label: "4", value: "4" },
                ]}
                value={String(uploadPreferences.concurrentUploadLimit)}
              />
              <UploadSettingSwitch
                checked={uploadPreferences.autoClearCompleted}
                descriptionId={uploadSettingsDescriptionId}
                label={t("transfers.autoClearCompleted")}
                onChange={(autoClearCompleted) => {
                  const next = { ...uploadPreferences, autoClearCompleted };
                  setUploadPreferences(next);
                  persistUploadPreferences(next);
                }}
              />
            </div>
          </section>
          <section className="drive-module-side-card">
            <ModulePanelHeader icon="activity" title={t("transfers.realtimeSpeed")} compact trailing={<strong className="drive-transfer-side-value">{t("transfers.speedValue", { speed: formatFileSize(totalSpeed || null, locale) })}</strong>} />
            <div className="drive-speed-card">
              <div className="drive-speed-legend">
                <span className="drive-speed-dot" aria-hidden="true" />
                <span>{t("transfers.speedValue", { speed: formatFileSize(totalSpeed || null, locale) })}</span>
              </div>
              <div className="drive-speed-chart" data-empty={speedSamples.length === 0 ? "true" : undefined}>
                {speedSamples.length > 0 ? (
                  <>
                    <EChart ariaLabel={t("transfers.speedValue", { speed: formatFileSize(totalSpeed || null, locale) })} className="drive-speed-echart" option={speedChartOption} />
                    <div className="drive-speed-samples">
                      {speedSamples.map((sample) => (
                        <span className="icedr-truncate" key={sample.id} title={sample.name}>
                          {t("transfers.speedValue", { speed: formatFileSize(sample.speedBytesPerSecond, locale) })}
                        </span>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="drive-speed-empty" aria-hidden="true">
                    <span>--</span>
                  </div>
                )}
              </div>
            </div>
          </section>
        </aside>
      </section>
      <ConfirmationDialog
        confirmLabel={t("transfers.clearFinished")}
        description={t("transfers.clearFinished")}
        icon="trash"
        onClose={() => setConfirmClearFinished(false)}
        onConfirm={() => {
          setConfirmClearFinished(false);
          finishedRows.forEach((row) => onDeleteTransfer?.(row.id));
        }}
        open={confirmClearFinished && finishedRows.length > 0 && Boolean(onDeleteTransfer)}
        palette={palette}
        title={t("transfers.clearFinished")}
        tone="danger"
      />
    </div>
  );
}

function TransferSectionTable({
  controllableTransferIdSet,
  locale,
  onCancelTransfer,
  onDeleteTransfer,
  onPauseTransfer,
  onResumeTransfer,
  onRetryTransfer,
  palette,
  section,
}: {
  controllableTransferIdSet: Set<string>;
  locale: Locale;
  onCancelTransfer?: (id: string) => void;
  onDeleteTransfer?: (id: string) => void;
  onPauseTransfer?: (id: string) => void;
  onResumeTransfer?: (id: string) => void;
  onRetryTransfer?: (id: string) => void;
  palette: Palette;
  section: TransferSection;
}) {
  const t = useTranslations();

  return (
    <section className="drive-transfer-section" data-section={section.id}>
      <header className="drive-transfer-section-header">
        <div>
          <LocalIcon name={section.icon} size={15} />
          <span>{section.title}</span>
        </div>
        <StatusPill palette={palette}>{section.rows.length}</StatusPill>
      </header>
      <MotionList key={section.id} aria-label={section.title} className="drive-module-table drive-transfer-section-table" role="table">
        <div role="rowgroup">
          <div className="drive-module-table-head" role="row">
            <span role="columnheader">{t("files.name")}</span>
            <span role="columnheader">{t("files.size")}</span>
            <span role="columnheader">{t("transfers.progress")}</span>
            <span role="columnheader">{t("transfers.speed")}</span>
            <span role="columnheader">{t("transfers.remaining")}</span>
            <span role="columnheader">{t("transfers.status")}</span>
            <span role="columnheader">{t("transfers.actions")}</span>
          </div>
        </div>
        <div role="rowgroup">
          {section.rows.map((row) => (
            <TransferTableRow
              key={row.id}
              controllable={controllableTransferIdSet.has(row.id)}
              locale={locale}
              onCancelTransfer={onCancelTransfer}
              onDeleteTransfer={onDeleteTransfer}
              onPauseTransfer={onPauseTransfer}
              onResumeTransfer={onResumeTransfer}
              onRetryTransfer={onRetryTransfer}
              palette={palette}
              row={row}
            />
          ))}
        </div>
      </MotionList>
    </section>
  );
}

function TransferTableRow({
  controllable,
  locale,
  onCancelTransfer,
  onDeleteTransfer,
  onPauseTransfer,
  onResumeTransfer,
  onRetryTransfer,
  palette,
  row,
}: {
  controllable: boolean;
  locale: Locale;
  onCancelTransfer?: (id: string) => void;
  onDeleteTransfer?: (id: string) => void;
  onPauseTransfer?: (id: string) => void;
  onResumeTransfer?: (id: string) => void;
  onRetryTransfer?: (id: string) => void;
  palette: Palette;
  row: TransferRow;
}) {
  const t = useTranslations();
  const status = resolveTaskLifecycleStatus(row);
  const isInactiveTerminal = status === "completed" || status === "canceled";
  const errorMessage = resolveTaskLifecycleErrorMessage(row);
  const failureReason = status === "failed" || status === "expired"
    ? errorMessage ?? t(getTaskLifecycleFailureMessageKey(row))
    : null;
  const recoveryHint = row.recoveryRequired ? row.recoveryHint?.trim() || null : null;
  const canRecover = Boolean(
    row.recoveryRequired
    && onRetryTransfer
    && status !== "completed"
    && status !== "canceled",
  );
  const canPause = !row.recoveryRequired && controllable && status === "running";
  const canResume = !row.recoveryRequired && controllable && status === "paused";
  const canRetry = !row.recoveryRequired && canExecuteTaskRetry(row, controllable);
  const canCancel = controllable && (status === "pending" || status === "running" || status === "paused");
  const canDelete = Boolean(onDeleteTransfer);
  const progressColor = getTransferProgressColor(row, palette);
  const totalLabel = formatFileSize(row.totalBytes ?? row.loadedBytes ?? null, locale);
  const speedLabel = isInactiveTerminal
    ? ""
    : row.speedBytesPerSecond && row.speedBytesPerSecond > 0
      ? t("transfers.speedValue", { speed: formatFileSize(row.speedBytesPerSecond, locale) })
      : "--";
  const remainingLabel = isInactiveTerminal
    ? ""
    : row.remainingSeconds !== undefined && row.remainingSeconds !== null
      ? formatRemainingTime(row.remainingSeconds, t)
      : "--";

  return (
    <div
      className="drive-module-table-row drive-transfer-row"
      data-motion-row
      data-recovery={row.recoveryRequired ? "true" : undefined}
      data-status={status}
      role="row"
    >
      <div className="drive-transfer-name-cell" role="cell">
        <TransferFileIcon palette={palette} row={row} />
        <div className="drive-module-row-copy">
          <span className="drive-module-row-title icedr-truncate">{row.name}</span>
          {failureReason ? <span className="drive-transfer-row-error icedr-truncate">{failureReason}</span> : null}
          {recoveryHint ? <span className="drive-module-row-meta icedr-truncate">{recoveryHint}</span> : null}
        </div>
      </div>

      <span className="drive-transfer-size-cell icedr-truncate" role="cell">{totalLabel}</span>

      <div className="drive-transfer-progress" role="cell">
        <div className="drive-transfer-progress-header">
          <span>{Math.round(row.progress)}%</span>
          {row.loadedBytes !== undefined && row.totalBytes !== undefined && status !== "completed" ? (
            <span>{formatFileSize(row.loadedBytes, locale)} / {formatFileSize(row.totalBytes, locale)}</span>
          ) : null}
        </div>
        <ProgressMeter ariaLabel={row.name} color={progressColor} palette={palette} value={row.progress} />
      </div>

      <span
        className="drive-transfer-speed-cell icedr-truncate"
        data-empty={speedLabel ? undefined : "true"}
        data-label={speedLabel ? t("transfers.speed") : undefined}
        role="cell"
      >
        {speedLabel}
      </span>
      <span
        className="drive-transfer-time-cell icedr-truncate"
        data-empty={remainingLabel ? undefined : "true"}
        data-label={remainingLabel ? t("transfers.remaining") : undefined}
        role="cell"
      >
        {remainingLabel}
      </span>
      <div role="cell">
        <StatusPill palette={palette} tone={getTransferStatusTone(status)}>
          {t(`transfers.${status}`)}
        </StatusPill>
      </div>

      <div className="drive-transfer-actions" role="cell">
        {canRecover ? (
          <ToolButton
            label={status === "failed" || status === "expired" ? t("transfers.retry") : t("transfers.resume")}
            palette={palette}
            size="sm"
            onClick={() => onRetryTransfer?.(row.id)}
          >
            <LocalIcon name={status === "failed" || status === "expired" ? "refresh" : "play"} size={15} />
          </ToolButton>
        ) : null}
        {canPause ? (
          <ToolButton label={t("transfers.pause")} palette={palette} size="sm" onClick={() => onPauseTransfer?.(row.id)}>
            <LocalIcon name="pause" size={15} />
          </ToolButton>
        ) : null}
        {canResume ? (
          <ToolButton label={t("transfers.resume")} palette={palette} size="sm" onClick={() => onResumeTransfer?.(row.id)}>
            <LocalIcon name="play" size={15} />
          </ToolButton>
        ) : null}
        {canRetry ? (
          <ToolButton label={t("transfers.retry")} palette={palette} size="sm" onClick={() => onRetryTransfer?.(row.id)}>
            <LocalIcon name="refresh" size={15} />
          </ToolButton>
        ) : null}
        {canCancel ? (
          <ToolButton label={t("transfers.cancel")} palette={palette} size="sm" onClick={() => onCancelTransfer?.(row.id)}>
            <LocalIcon name="stop" size={15} />
          </ToolButton>
        ) : null}
        {canDelete ? (
          <ToolButton label={t("transfers.deleteRecord")} palette={palette} size="sm" tone="danger" onClick={() => onDeleteTransfer?.(row.id)}>
            <LocalIcon name="trash" size={15} />
          </ToolButton>
        ) : null}
      </div>
    </div>
  );
}

function TransferSummaryMetric({
  icon,
  label,
  tone = "neutral",
  value,
}: {
  icon: LocalIconName;
  label: string;
  tone?: "blue" | "danger" | "neutral" | "success" | "warning";
  value: string;
}) {
  return (
    <div className="drive-kpi-item" data-tone={tone} role="listitem">
      <span className="drive-kpi-icon" aria-hidden="true">
        <LocalIcon name={icon} size={16} />
      </span>
      <span className="drive-kpi-copy">
        <strong>{value}</strong>
        <span>{label}</span>
      </span>
    </div>
  );
}

function TransferFileIcon({ palette, row }: { palette: Palette; row: TransferRow }) {
  const item = createTransferDriveItem(row);
  const status = resolveTaskLifecycleStatus(row);

  return (
    <span className="drive-transfer-file-icon" data-status={status} aria-hidden="true">
      <ItemIcon item={item} palette={palette} size={24} />
    </span>
  );
}

function ModulePanelHeader({
  compact = false,
  icon,
  title,
  trailing,
}: {
  compact?: boolean;
  icon: LocalIconName;
  title: string;
  trailing?: ReactNode;
}) {
  return (
    <header className="drive-module-panel-header" data-compact={compact ? "true" : undefined}>
      <div>
        <LocalIcon name={icon} size={16} />
        <span className="icedr-truncate">{title}</span>
      </div>
      {trailing ? <div className="drive-module-panel-header-trailing">{trailing}</div> : null}
    </header>
  );
}

function UploadSettingSelect({
  descriptionId,
  label,
  onChange,
  options,
  value,
}: {
  descriptionId?: string;
  label: string;
  onChange: (value: string) => void;
  options: Array<{ label: string; value: string }>;
  value: string;
}) {
  return (
    <label className="drive-transfer-setting-row">
      <span className="icedr-truncate">{label}</span>
      <span className="drive-transfer-setting-select">
        <select aria-describedby={descriptionId} value={value} onChange={(event) => onChange(event.currentTarget.value)}>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <LocalIcon name="arrow_down" size={13} />
      </span>
    </label>
  );
}

function UploadSettingSwitch({
  checked,
  descriptionId,
  label,
  onChange,
}: {
  checked: boolean;
  descriptionId?: string;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="drive-transfer-setting-row drive-transfer-setting-switch-row">
      <span className="icedr-truncate">{label}</span>
      <span className="drive-transfer-setting-switch" data-checked={checked ? "true" : undefined}>
        <input aria-describedby={descriptionId} checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} type="checkbox" />
        <span aria-hidden="true" />
      </span>
    </label>
  );
}

function createTransferDriveItem(row: TransferRow): DriveItem {
  return {
    colorKey: "primary",
    id: row.nodeId ?? row.id,
    modifiedAt: row.lifecycle?.updatedAt ?? row.updatedAt ?? row.createdAt,
    name: row.name,
    hasContent: row.hasContent,
    owner: "",
    parentId: null,
    shared: false,
    sizeBytes: row.totalBytes ?? row.loadedBytes ?? null,
    starred: false,
    workspaceId: row.workspaceId,
  };
}

function EmptyModuleState({
  hint,
  icon,
  title,
}: {
  hint: string;
  icon: LocalIconName;
  title: string;
}) {
  return (
    <div className="drive-module-empty">
      <span className="drive-module-empty-icon">
        <LocalIcon name={icon} size={24} />
      </span>
      <span>{title}</span>
      <span>{hint}</span>
    </div>
  );
}

function buildTransferSpeedOption(values: number[], palette: Palette, locale: Locale): EChartOption {
  const normalizedValues = values.length === 1 ? [values[0], values[0]] : values;
  return {
    animationDuration: 460,
    animationEasing: "cubicOut",
    backgroundColor: "transparent",
    grid: { bottom: 18, containLabel: false, left: 8, right: 8, top: 12 },
    series: [
      {
        areaStyle: {
          color: {
            colorStops: [
              { color: "rgba(94, 106, 210, 0.18)", offset: 0 },
              { color: "rgba(94, 106, 210, 0.03)", offset: 1 },
            ],
            type: "linear",
            x: 0,
            x2: 0,
            y: 0,
            y2: 1,
          },
        },
        data: normalizedValues,
        itemStyle: { color: palette.primary },
        lineStyle: { color: palette.primary, width: 3 },
        showSymbol: true,
        smooth: true,
        symbol: "circle",
        symbolSize: 7,
        type: "line",
      },
    ],
    tooltip: {
      backgroundColor: palette.surface1,
      borderColor: palette.hairline,
      borderWidth: 1,
      confine: true,
      formatter: (params: unknown) => {
        const item = Array.isArray(params) ? params[0] : params;
        const value = typeof item === "object" && item && "value" in item ? Number((item as { value: unknown }).value) : 0;
        return `${formatFileSize(value, locale)}/s`;
      },
      textStyle: { color: palette.ink, fontSize: 12, fontWeight: 600 },
      trigger: "axis",
    },
    xAxis: {
      axisLine: { show: false },
      axisTick: { show: false },
      data: normalizedValues.map((_, index) => String(index + 1)),
      splitLine: { show: false },
      type: "category",
      axisLabel: { show: false },
    },
    yAxis: {
      axisLabel: {
        color: palette.subtle,
        fontSize: 11,
        fontWeight: 600,
        formatter: (value: number) => formatFileSize(value, locale),
      },
      min: 0,
      splitLine: { lineStyle: { color: "rgba(148, 163, 184, 0.18)" } },
      type: "value",
    },
  };
}

function getTransferProgressColor(row: TransferRow, palette: Palette) {
  const status = resolveTaskLifecycleStatus(row);
  if (status === "failed" || status === "expired") return palette.danger;
  if (status === "canceled") return palette.hairlineStrong;
  if (status === "completed") return `color-mix(in srgb, ${palette.success} 42%, ${palette.hairlineStrong})`;
  if (status === "paused") return palette.warning;
  return palette.primary;
}

function getTransferStatusTone(status: TransferStatus) {
  if (status === "failed" || status === "expired") return "risk" as const;
  if (status === "completed") return "neutral" as const;
  if (status === "running") return "accent" as const;
  return "neutral" as const;
}
