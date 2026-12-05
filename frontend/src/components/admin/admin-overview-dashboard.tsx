"use client";

import { useMemo, type CSSProperties } from "react";
import { AppAlert } from "@/components/ui/app-alert";
import { EChart, type EChartOption } from "@/components/ui/e-chart";
import { LocalIcon } from "@/components/ui/app-icon";
import { ToolButton } from "@/components/ui/tool-button";
import type { AdminScope } from "@/features/admin/admin-scope";
import {
  formatFileSize,
  getIntlLocale,
  type Locale,
  type LocalIconName,
  type Palette,
} from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import type {
  AdminAuditFilters,
  AdminHealthResponse,
  AdminHealthStatus,
  AdminOverviewResponse,
  WorkspaceResponse,
} from "@/lib/drive-api";

type AdminOverviewDashboardProps = {
  data: AdminOverviewResponse | null;
  error: string | null;
  health: AdminHealthResponse | null;
  healthError: string | null;
  healthRefreshing: boolean;
  healthStale: boolean;
  initialLoading: boolean;
  lastSuccessfulAt: string | null;
  locale: Locale;
  onOpenAudit: (filters?: Partial<AdminAuditFilters>) => void;
  onOpenStatus: () => void;
  onOpenStorage: () => void;
  onRefresh: () => void;
  palette: Palette;
  refreshing: boolean;
  scope: AdminScope;
  stale: boolean;
  timeZone: string;
  workspaces: ReadonlyArray<Pick<WorkspaceResponse, "id" | "name">>;
};

export function AdminOverviewDashboard({
  data,
  error,
  health,
  healthError,
  healthRefreshing,
  healthStale,
  initialLoading,
  lastSuccessfulAt,
  locale,
  onOpenAudit,
  onOpenStatus,
  onOpenStorage,
  onRefresh,
  palette,
  refreshing,
  scope,
  stale,
  timeZone,
  workspaces,
}: AdminOverviewDashboardProps) {
  const t = useTranslations();
  const resolvedData =
    data && data.window && data.storage && data.audit ? data : null;
  const resolvedHealth =
    health && typeof health.status === "string" && Array.isArray(health.checks)
      ? health
      : null;
  const formatter = useMemo(
    () => new Intl.NumberFormat(getIntlLocale(locale)),
    [locale],
  );
  const trend = useMemo(() => buildTrend(resolvedData, locale), [resolvedData, locale]);
  const trendOption = useMemo(
    () => buildTrendOption(trend, palette, t),
    [palette, t, trend],
  );
  const distribution = useMemo(
    () => buildAuditDistribution(resolvedData, formatter, t),
    [resolvedData, formatter, t],
  );
  const distributionOption = useMemo(
    () => buildDistributionOption(distribution, formatter, palette),
    [distribution, formatter, palette],
  );
  const storageRows = useMemo(
    () => buildStorageRows(resolvedData, locale, t),
    [resolvedData, locale, t],
  );
  const displayedScope = resolvedData?.scope ?? scope;
  const scopeLabel = formatScope(displayedScope, workspaces, t);
  const updatedAt = resolvedData?.generatedAt ?? lastSuccessfulAt;
  const windowLabel = resolvedData
    ? formatWindow(resolvedData.window.from, resolvedData.window.to, locale, timeZone)
    : "--";
  const hasTrend = trend.total.some((value) => value > 0);
  const distributionTotal = useMemo(
    () => distribution.reduce((sum, row) => sum + row.count, 0),
    [distribution],
  );
  const trendSrSummary = useMemo(
    () => (
      <table>
        <caption>{t("admin.activityTrend")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("files.modified")}</th>
            <th scope="col">{t("audit.title")}</th>
            <th scope="col">{t("transfers.failed")}</th>
          </tr>
        </thead>
        <tbody>
          {trend.labels.map((label, index) => (
            <tr key={`${label}-${index}`}>
              <th scope="row">{label}</th>
              <td>{formatter.format(trend.total[index] ?? 0)}</td>
              <td>{formatter.format(trend.failed[index] ?? 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    ),
    [formatter, t, trend],
  );
  const distributionSrSummary = useMemo(
    () => (
      <table>
        <caption>{t("admin.auditDistribution")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("audit.resourceType")}</th>
            <th scope="col">{t("audit.title")}</th>
            <th scope="col">{t("settings.storageUsagePercent")}</th>
          </tr>
        </thead>
        <tbody>
          {distribution.map((row) => {
            const percent =
              distributionTotal > 0 ? (row.count / distributionTotal) * 100 : 0;
            return (
              <tr key={row.resourceType}>
                <th scope="row">{row.label}</th>
                <td>{row.value}</td>
                <td>{`${percent.toFixed(1)}%`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    ),
    [distribution, distributionTotal, t],
  );
  const auditWindowFilters = resolvedData
    ? { createdFrom: resolvedData.window.from, createdTo: resolvedData.window.to }
    : {};

  if (initialLoading && !resolvedData) {
    return (
      <div className="admin-loading-panel" aria-busy="true">
        <span>{t("app.loading")}</span>
      </div>
    );
  }

  return (
    <div className="admin-overview-grid" aria-busy={refreshing || undefined}>
      <div className="admin-data-freshness" data-stale={stale || undefined}>
        <div>
          <strong>{t("admin.scopeValue", { scope: scopeLabel })}</strong>
          <span>{t("admin.windowValue", { window: windowLabel })}</span>
          <span>
            {t("admin.generatedAtValue", {
              time: updatedAt
                ? formatDate(updatedAt, locale, timeZone)
                : "--",
            })}
          </span>
        </div>
        <div>
          {stale ? <span role="status">{t("audit.stale")}</span> : null}
          <ToolButton
            isPending={refreshing}
            label={t("actions.refresh")}
            onClick={onRefresh}
            palette={palette}
          >
            <LocalIcon name="refresh" size={16} />
          </ToolButton>
        </div>
      </div>

      {error ? (
        <AppAlert compact tone="danger">
          {error}
        </AppAlert>
      ) : null}

      <div className="admin-overview-stat-grid">
        <OverviewMetric
          icon="user_group"
          label={t("admin.workspaceCount")}
          meta={scopeLabel}
          tone="primary"
          value={resolvedData ? formatter.format(resolvedData.workspaceCount) : "--"}
        />
        <OverviewMetric
          icon="storage"
          label={t("settings.storageSpace")}
          meta={t("admin.fileCountValue", {
            count: resolvedData ? formatter.format(resolvedData.storage.fileCount) : "--",
          })}
          onClick={onOpenStorage}
          tone="info"
          value={resolvedData ? formatFileSize(resolvedData.storage.usedBytes, locale) : "--"}
        />
        <OverviewMetric
          icon="audit"
          label={t("audit.title")}
          meta={windowLabel}
          onClick={() =>
            onOpenAudit(
              resolvedData
                ? {
                    createdFrom: resolvedData.window.from,
                    createdTo: resolvedData.window.to,
                  }
                : undefined,
            )
          }
          tone="secure"
          value={resolvedData ? formatter.format(resolvedData.audit.total) : "--"}
        />
        <OverviewMetric
          icon="exclamation"
          label={t("admin.failedAuditEvents")}
          meta={windowLabel}
          onClick={() =>
            onOpenAudit(
              resolvedData
                ? {
                    createdFrom: resolvedData.window.from,
                    createdTo: resolvedData.window.to,
                    result: "failed",
                  }
                : { result: "failed" },
            )
          }
          tone={resolvedData?.audit.failed ? "danger" : "success"}
          value={resolvedData ? formatter.format(resolvedData.audit.failed) : "--"}
        />
      </div>

      <section className="admin-overview-card admin-overview-trend">
        <OverviewHeader icon="clock" palette={palette} title={t("admin.activityTrend")} />
        <div className="admin-overview-context">
          <span>{scopeLabel}</span>
          <span>{windowLabel}</span>
        </div>
        <div className="admin-activity-chart admin-activity-line-chart">
          {hasTrend ? (
            <EChart
              ariaLabel={t("admin.activityTrend")}
              className="admin-activity-echart"
              option={trendOption}
              srSummary={trendSrSummary}
            />
          ) : (
            <OverviewEmpty
              actionIcon="refresh"
              actionLabel={t("actions.refresh")}
              icon="clock"
              isPending={refreshing}
              label={t("admin.activityTrendEmpty")}
              onAction={onRefresh}
              palette={palette}
            />
          )}
        </div>
      </section>

      <section className="admin-overview-card admin-overview-distribution">
        <OverviewHeader
          icon="grid"
          onAction={() => onOpenAudit(auditWindowFilters)}
          palette={palette}
          title={t("admin.auditDistribution")}
        />
        <div className="admin-overview-context">
          <span>{scopeLabel}</span>
          <span>{windowLabel}</span>
        </div>
        <div className="admin-donut-summary">
          <EChart
            ariaLabel={t("admin.auditDistribution")}
            className="admin-donut-echart"
            option={distributionOption}
            srSummary={distributionSrSummary}
          />
          <div className="admin-distribution-list">
            {distribution.map((row) => (
              <button
                className="admin-distribution-row"
                data-tone={row.tone}
                key={row.resourceType}
                onClick={() =>
                  onOpenAudit({
                    ...auditWindowFilters,
                    resourceType: row.resourceType,
                  })
                }
                type="button"
              >
                <span className="admin-distribution-dot" />
                <span className="icedr-truncate">{row.label}</span>
                <strong>{row.value}</strong>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section
        aria-busy={healthRefreshing || undefined}
        className="admin-overview-card admin-overview-system"
      >
        <OverviewHeader
          icon="activity"
          onAction={onOpenStatus}
          palette={palette}
          title={t("admin.healthSummary")}
        />
        {healthError || healthStale ? (
          <div
            className="admin-overview-module-state"
            data-stale={(healthStale && !healthError) || undefined}
            role={healthError ? "alert" : "status"}
          >
            <LocalIcon
              name={healthError ? "exclamation" : "clock"}
              size={14}
            />
            <span>{healthError ?? t("audit.stale")}</span>
          </div>
        ) : null}
        <div className="admin-system-list">
          <div className="admin-system-row">
            <span>{t("settings.runningStatus")}</span>
            <strong data-tone={healthTone(resolvedHealth?.status)}>
              {resolvedHealth ? t(`admin.healthStatus.${resolvedHealth.status}`) : "--"}
            </strong>
          </div>
          {(resolvedHealth?.checks ?? []).map((check) => (
            <div className="admin-system-row" key={check.id}>
              <span>{t(`admin.healthCheck.${check.id}`)}</span>
              <strong data-tone={healthTone(check.status)}>
                {t(`admin.healthStatus.${check.status}`)} · {t("admin.healthDuration", { duration: formatter.format(check.durationMs) })}
              </strong>
            </div>
          ))}
        </div>
      </section>

      <section className="admin-overview-card admin-overview-activity">
        <OverviewHeader
          icon="lock_keyhole"
          onAction={resolvedData?.audit.recentRiskEvents.length ? () =>
            onOpenAudit(auditWindowFilters)
          : undefined}
          palette={palette}
          title={t("admin.recentRiskActivity")}
        />
        <div className="admin-recent-activity-list">
          {(resolvedData?.audit.recentRiskEvents ?? []).length > 0 ? (
            resolvedData!.audit.recentRiskEvents.map((event) => (
              <button
                className="admin-recent-activity-row"
                data-tone="danger"
                key={event.id}
                onClick={() => onOpenAudit({ query: event.id })}
                type="button"
              >
                <span className="admin-recent-activity-avatar" data-actor={event.actor}>
                  <LocalIcon name="exclamation" size={14} />
                </span>
                <div className="admin-recent-activity-copy">
                  <span className="icedr-truncate">{formatOverviewAuditAction(event.action, t)}</span>
                  <small className="admin-recent-activity-meta">
                    <span className="icedr-truncate">{event.target || event.id}</span>
                    <span className="icedr-truncate">{event.ipAddress ?? "--"}</span>
                  </small>
                </div>
                <time>{formatDate(event.createdAt, locale, timeZone)}</time>
              </button>
            ))
          ) : (
            <OverviewEmpty
              actionIcon="arrow_right"
              actionLabel={t("audit.title")}
              icon="lock_keyhole"
              label={t("audit.emptyTitle")}
              onAction={() => onOpenAudit(auditWindowFilters)}
              palette={palette}
            />
          )}
        </div>
      </section>

      <section className="admin-overview-card admin-overview-storage">
        <OverviewHeader
          icon="storage"
          onAction={onOpenStorage}
          palette={palette}
          title={t("admin.storageDistribution")}
        />
        <div className="admin-overview-context">
          <span>{scopeLabel}</span>
          <span>{t("admin.generatedAtValue", { time: resolvedData ? formatDate(resolvedData.generatedAt, locale, timeZone) : "--" })}</span>
        </div>
        <div className="admin-storage-bars">
          <div className="admin-storage-total">
            <strong>{resolvedData ? formatFileSize(resolvedData.storage.usedBytes, locale) : "--"}</strong>
            <span>{t("settings.usedStorage")}</span>
          </div>
          <div className="admin-storage-breakdown-list">
            {storageRows.map((row) => (
              <div className="admin-storage-breakdown-row" data-tone={row.tone} key={row.label}>
                <div className="admin-storage-breakdown-copy">
                  <span className="icedr-truncate">{row.label}</span>
                  <strong>{row.value}</strong>
                  <em>{row.percentLabel}</em>
                </div>
                <div className="admin-storage-breakdown-track" aria-hidden="true">
                  <span style={{ "--admin-storage-row-width": `${row.percent}%` } as CSSProperties} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

function OverviewMetric({
  icon,
  label,
  meta,
  onClick,
  tone,
  value,
}: {
  icon: LocalIconName;
  label: string;
  meta: string;
  onClick?: () => void;
  tone: "danger" | "info" | "primary" | "secure" | "success";
  value: string;
}) {
  const content = (
    <>
      <span className="admin-overview-stat-icon"><LocalIcon name={icon} size={17} /></span>
      <span className="admin-overview-stat-label icedr-truncate">{label}</span>
      <strong>{value}</strong>
      <span className="admin-overview-stat-meta icedr-truncate">{meta}</span>
    </>
  );
  return onClick ? (
    <button className="admin-overview-stat-card" data-tone={tone} onClick={onClick} type="button">{content}</button>
  ) : (
    <article className="admin-overview-stat-card" data-tone={tone}>{content}</article>
  );
}

function OverviewHeader({ icon, onAction, palette, title }: { icon: LocalIconName; onAction?: () => void; palette: Palette; title: string }) {
  const t = useTranslations();
  return (
    <header className="admin-overview-card-header">
      <span><LocalIcon name={icon} size={15} /><h2>{title}</h2></span>
      {onAction ? (
        <ToolButton aria-label={`${t("links.viewDetails")}: ${title}`} label={t("links.viewDetails")} onClick={onAction} palette={palette}>
          <LocalIcon name="arrow_right" size={14} />
        </ToolButton>
      ) : null}
    </header>
  );
}

function OverviewEmpty({
  actionIcon,
  actionLabel,
  icon,
  isPending,
  label,
  onAction,
  palette,
}: {
  actionIcon: LocalIconName;
  actionLabel: string;
  icon: LocalIconName;
  isPending?: boolean;
  label: string;
  onAction: () => void;
  palette: Palette;
}) {
  return (
    <div className="admin-overview-empty">
      <LocalIcon name={icon} size={18} />
      <span>{label}</span>
      <ToolButton
        disabled={isPending}
        isPending={isPending}
        label={actionLabel}
        onClick={onAction}
        palette={palette}
        showLabel
        visual="surface"
      >
        <LocalIcon name={actionIcon} size={16} />
      </ToolButton>
    </div>
  );
}

function buildTrend(data: AdminOverviewResponse | null, locale: Locale) {
  const formatter = new Intl.DateTimeFormat(getIntlLocale(locale), { month: "2-digit", day: "2-digit", timeZone: "UTC" });
  const rows = data?.audit.dailyTrend ?? [];
  return {
    failed: rows.map((row) => row.failed),
    labels: rows.map((row) => formatter.format(new Date(`${row.date}T00:00:00Z`))),
    total: rows.map((row) => row.total),
  };
}

function buildTrendOption(trend: ReturnType<typeof buildTrend>, palette: Palette, t: ReturnType<typeof useTranslations>): EChartOption {
  return {
    animationDuration: 360,
    backgroundColor: "transparent",
    grid: { bottom: 26, containLabel: true, left: 8, right: 12, top: 34 },
    legend: {
      data: [t("audit.title"), t("transfers.failed")],
      icon: "circle",
      itemGap: 16,
      itemHeight: 8,
      itemWidth: 8,
      right: 4,
      textStyle: { color: palette.subtle, fontSize: 12 },
      top: 0,
    },
    series: [
      { data: trend.total, lineStyle: { color: palette.primary, width: 3 }, name: t("audit.title"), smooth: true, type: "line" },
      { data: trend.failed, lineStyle: { color: palette.danger, width: 2 }, name: t("transfers.failed"), smooth: true, type: "line" },
    ],
    tooltip: { backgroundColor: palette.surface1, borderColor: palette.hairline, textStyle: { color: palette.ink }, trigger: "axis" },
    xAxis: { axisLabel: { color: palette.subtle, margin: 10 }, data: trend.labels, type: "category" },
    yAxis: { axisLabel: { color: palette.subtle }, minInterval: 1, splitLine: { lineStyle: { color: palette.hairline } }, type: "value" },
  };
}

function buildAuditDistribution(data: AdminOverviewResponse | null, formatter: Intl.NumberFormat, t: ReturnType<typeof useTranslations>) {
  const counts = new Map(data?.audit.resourceDistribution.map((item) => [item.resourceType, item.total]) ?? []);
  return ([
    ["file", "audit.resourceFile", "primary"],
    ["share", "audit.resourceShare", "success"],
    ["transfer", "audit.resourceTransfer", "warning"],
    ["system", "audit.resourceSystem", "info"],
  ] as const).map(([resourceType, labelKey, tone]) => {
    const count = counts.get(resourceType) ?? 0;
    return { count, label: t(labelKey), resourceType, tone, value: formatter.format(count) };
  });
}

function buildDistributionOption(rows: ReturnType<typeof buildAuditDistribution>, formatter: Intl.NumberFormat, palette: Palette): EChartOption {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const colors = { info: palette.info, primary: palette.primary, success: palette.success, warning: palette.warning };
  return {
    backgroundColor: "transparent",
    color: rows.map((row) => colors[row.tone]),
    graphic: [{ left: "center", style: { fill: palette.ink, fontSize: 20, fontWeight: 700, text: formatter.format(total), textAlign: "center" }, top: "45%", type: "text" }],
    series: [{ data: rows.map((row) => ({ name: row.label, value: row.count })), itemStyle: { borderColor: palette.surface1, borderRadius: 4, borderWidth: 3 }, label: { show: false }, radius: ["66%", "88%"], type: "pie" }],
    tooltip: { backgroundColor: palette.surface1, borderColor: palette.hairline, textStyle: { color: palette.ink }, trigger: "item" },
  };
}

function buildStorageRows(data: AdminOverviewResponse | null, locale: Locale, t: ReturnType<typeof useTranslations>) {
  const rows = [
    { bytes: data?.storage.activeBytes ?? 0, label: t("settings.activeStorage"), tone: "primary" },
    { bytes: data?.storage.trashBytes ?? 0, label: t("settings.trashStorage"), tone: "warning" },
    { bytes: data?.storage.versionBytes ?? 0, label: t("settings.versionStorage"), tone: "success" },
  ] as const;
  const total = Math.max(1, rows.reduce((sum, row) => sum + row.bytes, 0));
  return rows.map((row) => {
    const percent = (row.bytes / total) * 100;
    return { ...row, percent, percentLabel: `${percent.toFixed(1)}%`, value: data ? formatFileSize(row.bytes, locale) : "--" };
  });
}

function formatScope(scope: AdminScope, workspaces: ReadonlyArray<{ id: string; name: string }>, t: ReturnType<typeof useTranslations>) {
  if (scope.kind === "all") return t("admin.scopeAll");
  if (scope.kind === "system") return t("admin.scopeSystem");
  const workspace = workspaces.find((item) => item.id === scope.workspaceId);
  return workspace ? t("admin.scopeWorkspaceOption", { name: workspace.name }) : t("admin.scopeWorkspaceUnknown", { id: scope.workspaceId });
}

function formatWindow(from: string, to: string, locale: Locale, timeZone: string) {
  return `${formatDate(from, locale, timeZone)} – ${formatDate(to, locale, timeZone)}`;
}

function formatDate(value: string, locale: Locale, timeZone: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(getIntlLocale(locale), { dateStyle: "medium", timeStyle: "short", timeZone }).format(date);
}

function formatOverviewAuditAction(
  action: string,
  t: ReturnType<typeof useTranslations>,
) {
  const key = `audit.actions.${action}`;
  const translated = t(key);
  return translated === key ? action : translated;
}

function healthTone(status: AdminHealthStatus | undefined) {
  if (status === "ok") return "success";
  if (status === "error") return "danger";
  return "warning";
}
