"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { LdrsLoadingState } from "@/components/common/ui/loading-state";
import {
  AppDialogBody,
  AppDialogFooter,
  AppDialogHeader,
  AppDialogHeaderBadge,
  AppDialogShell,
  AppDialogTitle,
} from "@/components/ui/app-dialog-shell";
import { AppInput } from "@/components/ui/app-input";
import { LocalIcon } from "@/components/ui/app-icon";
import { AppAlert } from "@/components/ui/app-alert";
import { AppPagination } from "@/components/ui/app-pagination";
import { AppSelect } from "@/components/ui/app-select";
import { StatusPill } from "@/components/ui/status-pill";
import { ToolButton } from "@/components/ui/tool-button";
import {
  DEFAULT_ADMIN_AUDIT_FILTERS,
  type AdminScope,
} from "@/features/admin/admin-scope";
import {
  formatZonedDateTimeLocal,
  parseZonedDateTimeLocal,
} from "@/features/admin/admin-date-time";
import {
  getIntlLocale,
  type Locale,
  type LocalIconName,
  type Palette,
} from "@/features/file/model";
import { useLocale, useTimeZone, useTranslations } from "@/i18n/react";
import {
  downloadAdminAuditExport,
  type AdminAuditActor,
  type AdminAuditEventResponse,
  type AdminAuditEventsResponse,
  type AdminAuditExportFormat,
  type AdminAuditFilters,
  type AdminAuditResourceType,
  type AdminAuditResult,
  type AdminAuditRiskLevel,
  type WorkspaceResponse,
} from "@/lib/drive-api";
import "./styles/admin-audit.css";

/* Refactoring UI brief:
 * - Hierarchy: Primary = event action, actor identity, and outcome/high-risk signal;
 *   Secondary = resource target, IP, and tabular timestamp; Tertiary = export & per-row detail controls.
 * - Tokens: Draw exclusively from --ui-surface, --ui-surface-subtle, --ui-border-*, --ui-danger*, --text-ui-*.
 */

export type AdminAuditPanelProps = {
  data: AdminAuditEventsResponse | null;
  error?: string | null;
  filters: AdminAuditFilters;
  initialLoading?: boolean;
  lastSuccessfulAt?: string | null;
  onExport?: (format: AdminAuditExportFormat) => Promise<void> | void;
  onFiltersChange: (filters: AdminAuditFilters) => void;
  onRefresh: () => void;
  pageSizeOptions?: number[];
  palette: Palette;
  refreshing?: boolean;
  scope: AdminScope;
  showHeaderRefresh?: boolean;
  stale?: boolean;
  workspaces?: ReadonlyArray<Pick<WorkspaceResponse, "id" | "name">>;
};

const defaultPageSizeOptions = [25, 50, 100, 200];
const debouncedFilterDelayMs = 300;

export function AdminAuditPanel({
  data,
  error,
  filters,
  initialLoading,
  lastSuccessfulAt,
  onExport,
  onFiltersChange,
  onRefresh,
  pageSizeOptions = defaultPageSizeOptions,
  palette,
  refreshing,
  scope,
  showHeaderRefresh = true,
  stale,
  workspaces = [],
}: AdminAuditPanelProps) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const timeZone = useTimeZone();
  const filterIdPrefix = useId();
  const filterGridId = `${filterIdPrefix}-grid`;
  const [mobileViewport, setMobileViewport] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 768px)").matches
      : false,
  );
  const [filtersExpandedOnMobile, setFiltersExpandedOnMobile] = useState(false);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] =
    useState<AdminAuditExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia("(max-width: 768px)");
    const handleChange = () => setMobileViewport(mediaQuery.matches);
    handleChange();
    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, []);
  const showFilterGrid = !mobileViewport || filtersExpandedOnMobile;
  const committedQuery = filters.query ?? "";
  const committedIpAddress = filters.ipAddress ?? "";
  const [textDraft, setTextDraft] = useState(() => ({
    committedIpAddress,
    committedQuery,
    ipAddress: committedIpAddress,
    query: committedQuery,
  }));
  const filtersRef = useRef(filters);
  const onFiltersChangeRef = useRef(onFiltersChange);

  if (
    textDraft.committedQuery !== committedQuery ||
    textDraft.committedIpAddress !== committedIpAddress
  ) {
    setTextDraft({
      committedIpAddress,
      committedQuery,
      ipAddress: committedIpAddress,
      query: committedQuery,
    });
  }

  useEffect(() => {
    filtersRef.current = filters;
    onFiltersChangeRef.current = onFiltersChange;
  }, [filters, onFiltersChange]);

  useEffect(() => {
    const query = textDraft.query.trim();
    const ipAddress = textDraft.ipAddress.trim();
    if (
      query === (filters.query ?? "") &&
      ipAddress === (filters.ipAddress ?? "")
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      onFiltersChangeRef.current({
        ...filtersRef.current,
        ipAddress: ipAddress || undefined,
        offset: 0,
        query: query || undefined,
      });
    }, debouncedFilterDelayMs);
    return () => window.clearTimeout(timer);
  }, [filters.ipAddress, filters.query, textDraft.ipAddress, textDraft.query]);

  const updateFilters = useCallback(
    (patch: Partial<AdminAuditFilters>) => {
      onFiltersChange({ ...filters, ...patch, offset: 0 });
    },
    [filters, onFiltersChange],
  );
  const resetFilters = useCallback(() => {
    setTextDraft({
      committedIpAddress: "",
      committedQuery: "",
      ipAddress: "",
      query: "",
    });
    onFiltersChange({
      ...DEFAULT_ADMIN_AUDIT_FILTERS,
      limit: filters.limit,
    });
  }, [filters.limit, onFiltersChange]);

  const actorOptions = useMemo(() => {
    const actors = new Set(data?.facets?.actors ?? []);
    if (filters.actor) actors.add(filters.actor);
    return [
      { label: t("filters.allTypes"), value: "all" },
      ...Array.from(actors)
        .sort()
        .map((actor) => ({ label: t(`audit.actors.${actor}`), value: actor })),
    ];
  }, [data?.facets?.actors, filters.actor, t]);
  const actionOptions = useMemo(() => {
    const actions = new Set(data?.facets?.actions ?? []);
    if (filters.action) actions.add(filters.action);
    return [
      { label: t("filters.allTypes"), value: "all" },
      ...Array.from(actions)
        .sort()
        .map((action) => ({
          label: formatAuditAction(action, t),
          value: action,
        })),
    ];
  }, [data?.facets?.actions, filters.action, t]);
  const resourceOptions = useMemo(
    () => [
      { label: t("audit.resourceAll"), value: "all" },
      { label: t("audit.resourceFile"), value: "file" },
      { label: t("audit.resourceShare"), value: "share" },
      { label: t("audit.resourceTransfer"), value: "transfer" },
      { label: t("audit.resourceSystem"), value: "system" },
    ],
    [t],
  );
  const resultOptions = useMemo(
    () => [
      { label: t("filters.allStates"), value: "all" },
      { label: t("audit.success"), value: "success" },
      { label: t("transfers.failed"), value: "failed" },
    ],
    [t],
  );
  const riskOptions = useMemo(
    () => [
      { label: t("audit.riskAll"), value: "all" },
      { label: t("audit.highRiskOnly"), value: "high" },
      { label: t("audit.normalRisk"), value: "normal" },
    ],
    [t],
  );
  const sortOptions = useMemo(
    () => [
      { label: t("audit.sortCreatedDesc"), value: "createdAt:desc" },
      { label: t("audit.sortCreatedAsc"), value: "createdAt:asc" },
      { label: t("audit.sortActorAsc"), value: "actor:asc" },
      { label: t("audit.sortActorDesc"), value: "actor:desc" },
      { label: t("audit.sortActionAsc"), value: "action:asc" },
      { label: t("audit.sortActionDesc"), value: "action:desc" },
    ],
    [t],
  );

  const activeFilterCount = [
    filters.actor,
    filters.action,
    filters.result,
    filters.riskLevel,
    filters.resourceType,
    filters.createdFrom || filters.createdTo,
    filters.query,
    filters.ipAddress,
  ].filter(Boolean).length;
  const total = data?.total ?? 0;
  const limit = Math.max(1, filters.limit);
  const page = Math.floor(Math.max(0, filters.offset) / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const pageStart = total === 0 ? 0 : (safePage - 1) * limit + 1;
  const pageEnd = total === 0 ? 0 : Math.min(total, pageStart + limit - 1);
  const numberFormatter = useMemo(
    () => new Intl.NumberFormat(getIntlLocale(locale)),
    [locale],
  );
  const scopeLabel = formatAdminScope(
    data?.scope ?? scope,
    workspaces,
    t,
  );
  const updatedAt = lastSuccessfulAt ?? data?.generatedAt ?? null;
  const disabled = Boolean(initialLoading && !data);
  const highRiskCount = useMemo(
    () => (data?.items ?? []).filter((item) => isHighRiskAuditEvent(item)).length,
    [data?.items],
  );
  const selectedRow = useMemo(
    () =>
      selectedRowId
        ? (data?.items ?? []).find((item) => item.id === selectedRowId) ?? null
        : null,
    [data?.items, selectedRowId],
  );

  const handleExport = useCallback(
    async (format: AdminAuditExportFormat) => {
      if (exportingFormat) return;
      setExportError(null);
      setExportingFormat(format);
      try {
        if (onExport) {
          await onExport(format);
        } else {
          await downloadAdminAuditExport(scope, filters, format);
        }
      } catch {
        setExportError(t("audit.exportFailed"));
      } finally {
        setExportingFormat(null);
      }
    },
    [exportingFormat, filters, onExport, scope, t],
  );

  return (
    <div className="drive-module-stack drive-audit-module">
      <div
        className="drive-audit-filter-panel"
        data-active={activeFilterCount > 0 ? "true" : undefined}
      >
        <div className="drive-audit-filter-panel-header">
          <div className="drive-audit-filter-title">
            <LocalIcon name="filter" size={17} />
            <h2 className="icedr-truncate">{t("audit.filters")}</h2>
            <small>
              {t("audit.activeFiltersValue", {
                count: String(activeFilterCount),
              })}
            </small>
          </div>
          <div className="drive-audit-filter-actions">
            <StatusPill palette={palette} tone="accent">
              {t("audit.scopeValue", { scope: scopeLabel })}
            </StatusPill>
            {mobileViewport ? (
              <ToolButton
                aria-controls={filterGridId}
                aria-expanded={filtersExpandedOnMobile}
                label={t("audit.filters")}
                onClick={() => setFiltersExpandedOnMobile((open) => !open)}
                palette={palette}
                showLabel
                visual="surface"
              >
                <LocalIcon
                  name={filtersExpandedOnMobile ? "arrow_up" : "arrow_down"}
                  size={15}
                />
              </ToolButton>
            ) : null}
            <ToolButton showLabel
              disabled={disabled || activeFilterCount === 0}
              label={t("audit.resetFilters")}
              palette={palette}
              tooltipPlacement="bottom"
              onClick={resetFilters}
            >
              <LocalIcon name="undo" size={16} />
            </ToolButton>
          </div>
        </div>

        {showFilterGrid ? (
        <div className="drive-audit-filter-grid" id={filterGridId}>
          <AuditFilter htmlFor={`${filterIdPrefix}-actor`} label={t("audit.actor")}>
            <AppSelect
              disabled={disabled}
              id={`${filterIdPrefix}-actor`}
              options={actorOptions}
              palette={palette}
              value={filters.actor ?? "all"}
              onChange={(event) =>
                updateFilters({
                  actor: fromAllValue<AdminAuditActor>(event.target.value),
                })
              }
            />
          </AuditFilter>
          <AuditFilter htmlFor={`${filterIdPrefix}-action`} label={t("audit.actionType")}>
            <AppSelect
              disabled={disabled}
              id={`${filterIdPrefix}-action`}
              options={actionOptions}
              palette={palette}
              value={filters.action ?? "all"}
              onChange={(event) =>
                updateFilters({ action: fromAllValue(event.target.value) })
              }
            />
          </AuditFilter>
          <AuditFilter htmlFor={`${filterIdPrefix}-resource`} label={t("audit.resourceType")}>
            <AppSelect
              disabled={disabled}
              id={`${filterIdPrefix}-resource`}
              options={resourceOptions}
              palette={palette}
              value={filters.resourceType ?? "all"}
              onChange={(event) =>
                updateFilters({
                  resourceType: fromAllValue<AdminAuditResourceType>(
                    event.target.value,
                  ),
                })
              }
            />
          </AuditFilter>
          <AuditFilter htmlFor={`${filterIdPrefix}-result`} label={t("audit.result")}>
            <AppSelect
              disabled={disabled}
              id={`${filterIdPrefix}-result`}
              options={resultOptions}
              palette={palette}
              value={filters.result ?? "all"}
              onChange={(event) =>
                updateFilters({
                  result: fromAllValue<AdminAuditResult>(event.target.value),
                })
              }
            />
          </AuditFilter>
          <AuditFilter htmlFor={`${filterIdPrefix}-risk`} label={t("audit.riskLevel")}>
            <AppSelect
              disabled={disabled}
              id={`${filterIdPrefix}-risk`}
              options={riskOptions}
              palette={palette}
              value={filters.riskLevel ?? "all"}
              onChange={(event) =>
                updateFilters({
                  riskLevel: fromAllValue<AdminAuditRiskLevel>(
                    event.target.value,
                  ),
                })
              }
            />
          </AuditFilter>
          <AuditFilter htmlFor={`${filterIdPrefix}-sort`} label={t("filters.sort")}>
            <AppSelect
              disabled={disabled}
              id={`${filterIdPrefix}-sort`}
              options={sortOptions}
              palette={palette}
              value={`${filters.sortBy}:${filters.sortDirection}`}
              onChange={(event) => {
                const [sortBy, sortDirection] = event.target.value.split(":");
                updateFilters({
                  sortBy: sortBy as AdminAuditFilters["sortBy"],
                  sortDirection:
                    sortDirection as AdminAuditFilters["sortDirection"],
                });
              }}
            />
          </AuditFilter>
          <AuditFilter htmlFor={`${filterIdPrefix}-created-from`} label={t("audit.createdFrom")}>
            <AppInput
              disabled={disabled}
              id={`${filterIdPrefix}-created-from`}
              palette={palette}
              type="datetime-local"
              value={formatZonedDateTimeLocal(filters.createdFrom, timeZone)}
              onChange={(event) =>
                updateFilters({
                  createdFrom: parseZonedDateTimeLocal(
                    event.target.value,
                    timeZone,
                  ),
                })
              }
            />
          </AuditFilter>
          <AuditFilter htmlFor={`${filterIdPrefix}-created-to`} label={t("audit.createdTo")}>
            <AppInput
              disabled={disabled}
              id={`${filterIdPrefix}-created-to`}
              palette={palette}
              type="datetime-local"
              value={formatZonedDateTimeLocal(filters.createdTo, timeZone)}
              onChange={(event) =>
                updateFilters({
                  createdTo: parseZonedDateTimeLocal(
                    event.target.value,
                    timeZone,
                    { endOfMinute: true },
                  ),
                })
              }
            />
          </AuditFilter>
          <AuditFilter htmlFor={`${filterIdPrefix}-keyword`} label={t("audit.keyword")} wide>
            <AppInput
              disabled={disabled}
              id={`${filterIdPrefix}-keyword`}
              palette={palette}
              placeholder={t("audit.keywordPlaceholder")}
              value={textDraft.query}
              onChange={(event) =>
                setTextDraft((current) => ({
                  ...current,
                  query: event.target.value,
                }))
              }
            />
          </AuditFilter>
          <AuditFilter htmlFor={`${filterIdPrefix}-ip`} label={t("audit.ipAddress")} wide>
            <AppInput
              autoCapitalize="none"
              autoCorrect="off"
              disabled={disabled}
              id={`${filterIdPrefix}-ip`}
              palette={palette}
              placeholder={t("audit.ipPlaceholder")}
              spellCheck={false}
              value={textDraft.ipAddress}
              onChange={(event) =>
                setTextDraft((current) => ({
                  ...current,
                  ipAddress: event.target.value,
                }))
              }
            />
          </AuditFilter>
        </div>
        ) : null}
      </div>

      <section className="drive-audit-split">
        <div
          aria-busy={refreshing || initialLoading ? true : undefined}
          className="drive-module-panel drive-audit-panel"
        >
          <header className="drive-module-panel-header">
            <div>
              <LocalIcon name="audit" size={16} />
              <h2 className="icedr-truncate">{t("audit.tableLabel")}</h2>
            </div>
            <div className="drive-module-panel-header-trailing">
              <ToolButton
                disabled={disabled || total === 0 || Boolean(exportingFormat)}
                isPending={exportingFormat === "csv"}
                label={t("audit.exportCsv")}
                onClick={() => void handleExport("csv")}
                palette={palette}
                showLabel
                size="sm"
                visual="surface"
              >
                <LocalIcon name="download" size={15} />
              </ToolButton>
              <ToolButton
                disabled={disabled || total === 0 || Boolean(exportingFormat)}
                isPending={exportingFormat === "json"}
                label={t("audit.exportJson")}
                onClick={() => void handleExport("json")}
                palette={palette}
                showLabel
                size="sm"
                visual="surface"
              >
                <LocalIcon name="code" size={15} />
              </ToolButton>
              {showHeaderRefresh ? (
                <ToolButton
                  disabled={Boolean(refreshing)}
                  isPending={refreshing}
                  label={t("actions.refresh")}
                  palette={palette}
                  onClick={onRefresh}
                >
                  <LocalIcon name="refresh" size={16} />
                </ToolButton>
              ) : null}
            </div>
          </header>
          <div className="drive-audit-table-toolbar">
            <div className="drive-audit-table-summary">
              <span>
                {t("audit.pageRecordsValue", {
                  count: numberFormatter.format(data?.items?.length ?? 0),
                  total: numberFormatter.format(total),
                })}
              </span>
              <span>
                {t("audit.failedRecordsValue", {
                  count: numberFormatter.format(data?.summary?.failed ?? 0),
                })}
              </span>
              {highRiskCount > 0 ? (
                <span className="drive-audit-high-risk-count">
                  {t("audit.highRiskRecordsValue", {
                    count: numberFormatter.format(highRiskCount),
                  })}
                </span>
              ) : null}
              {updatedAt ? (
                <span>
                  {t("audit.lastUpdatedValue", {
                    time: formatAbsoluteDate(updatedAt, locale, timeZone),
                  })}
                </span>
              ) : null}
            </div>
            <div className="drive-audit-table-tools">
              {refreshing ? (
                <StatusPill palette={palette} tone="accent">
                  {t("audit.refreshing")}
                </StatusPill>
              ) : null}
              {stale ? (
                <StatusPill palette={palette} tone="risk">
                  {t("audit.stale")}
                </StatusPill>
              ) : null}
            </div>
          </div>
          {stale ? (
            <div className="drive-module-error">
              <AppAlert compact tone="warning">
                {t("app.refreshStaleHint")}
              </AppAlert>
            </div>
          ) : null}
          {error ? (
            <div className="drive-module-error">
              <AppAlert compact tone="danger">
                {error}
              </AppAlert>
            </div>
          ) : null}
          {exportError ? (
            <div className="drive-module-error">
              <AppAlert compact tone="danger">
                {exportError}
              </AppAlert>
            </div>
          ) : null}

          {initialLoading && !data ? (
            <div className="drive-module-table drive-audit-table">
              <LdrsLoadingState
                compact
                label={t("audit.loading")}
                minHeight={180}
                palette={palette}
              />
            </div>
          ) : (
            <AuditTable
              activeFilterCount={activeFilterCount}
              data={data}
              locale={locale}
              onFirstPage={() => onFiltersChange({ ...filters, offset: 0 })}
              onInspectRow={(row) => setSelectedRowId(row.id)}
              onRefresh={onRefresh}
              onResetFilters={resetFilters}
              palette={palette}
              refreshing={Boolean(refreshing)}
              timeZone={timeZone}
              t={t}
            />
          )}
          <AppPagination
            className="drive-audit-pagination"
            disabled={disabled}
            labels={{
              next: t("pagination.next"),
              page: t("pagination.page"),
              pageSize: t("pagination.pageSize"),
              pageStatus: t("pagination.pageStatus", {
                page: numberFormatter.format(safePage),
                total: numberFormatter.format(totalPages),
              }),
              previous: t("pagination.previous"),
              range: t("pagination.range", {
                end: numberFormatter.format(pageEnd),
                start: numberFormatter.format(pageStart),
                total: numberFormatter.format(total),
              }),
            }}
            page={safePage}
            pageSize={limit}
            pageSizeOptions={pageSizeOptions}
            palette={palette}
            totalItems={total}
            onPageChange={(nextPage) =>
              onFiltersChange({
                ...filters,
                offset: (nextPage - 1) * limit,
              })
            }
            onPageSizeChange={(pageSize) =>
              onFiltersChange({ ...filters, limit: pageSize, offset: 0 })
            }
          />
        </div>
      </section>
      <AuditEventDetailDialog
        locale={locale}
        onClose={() => setSelectedRowId(null)}
        palette={palette}
        row={selectedRow}
        t={t}
        timeZone={timeZone}
        workspaces={workspaces}
      />
    </div>
  );
}

function AuditFilter({
  children,
  htmlFor,
  label,
  wide,
}: {
  children: React.ReactNode;
  htmlFor: string;
  label: string;
  wide?: boolean;
}) {
  return (
    <div className="drive-audit-filter" data-wide={wide ? "true" : undefined}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
    </div>
  );
}

function AuditTable({
  activeFilterCount,
  data,
  locale,
  onFirstPage,
  onInspectRow,
  onRefresh,
  onResetFilters,
  palette,
  refreshing,
  timeZone,
  t,
}: {
  activeFilterCount: number;
  data: AdminAuditEventsResponse | null;
  locale: Locale;
  onFirstPage: () => void;
  onInspectRow: (row: AdminAuditEventResponse) => void;
  onRefresh: () => void;
  onResetFilters: () => void;
  palette: Palette;
  refreshing: boolean;
  timeZone?: string;
  t: ReturnType<typeof useTranslations>;
}) {
  const rows = data?.items ?? [];
  if (rows.length === 0) {
    const hasMoreRecords = Boolean(data && data.total > 0);
    const title = hasMoreRecords
      ? t("audit.pageEmptyTitle")
      : activeFilterCount > 0
        ? t("audit.noMatchesTitle")
        : t("audit.emptyTitle");
    const hint = hasMoreRecords
      ? t("audit.pageEmptyHint")
      : activeFilterCount > 0
        ? t("audit.noMatchesHint")
        : t("audit.emptyHint");
    return (
      <div className="drive-module-table drive-audit-table">
        <div className="drive-module-empty">
          <span className="drive-module-empty-icon">
            <LocalIcon name="audit" size={24} />
          </span>
          <span>{title}</span>
          <span>{hint}</span>
          <ToolButton showLabel
            disabled={refreshing}
            isPending={refreshing}
            label={t(hasMoreRecords ? "pagination.first" : activeFilterCount > 0 ? "audit.resetFilters" : "actions.refresh")}
            onClick={hasMoreRecords ? onFirstPage : activeFilterCount > 0 ? onResetFilters : onRefresh}
            palette={palette}
            visual="surface"
          >
            <LocalIcon name={hasMoreRecords ? "arrow_left" : activeFilterCount > 0 ? "undo" : "refresh"} size={16} />
          </ToolButton>
        </div>
      </div>
    );
  }

  return (
    <div
      aria-label={t("audit.tableLabel")}
      className="drive-audit-table-scroll"
      role="region"
      tabIndex={0}
    >
      <table
        aria-label={t("audit.tableLabel")}
        className="drive-module-table drive-audit-table admin-audit-table"
      >
        <thead>
          <tr className="drive-module-table-head">
            <th scope="col">{t("files.modified")}</th>
            <th scope="col">{t("audit.actor")}</th>
            <th scope="col">{t("audit.actionType")}</th>
            <th scope="col">{t("audit.resource")}</th>
            <th scope="col">{t("audit.actionContent")}</th>
            <th scope="col">{t("audit.ipAddress")}</th>
            <th scope="col">{t("audit.result")}</th>
            <th scope="col">{t("audit.details")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <AuditRow
              key={row.id}
              locale={locale}
              onInspect={onInspectRow}
              palette={palette}
              row={row}
              timeZone={timeZone}
              t={t}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AuditRow({
  locale,
  onInspect,
  palette,
  row,
  timeZone,
  t,
}: {
  locale: Locale;
  onInspect: (row: AdminAuditEventResponse) => void;
  palette: Palette;
  row: AdminAuditEventResponse;
  timeZone?: string;
  t: ReturnType<typeof useTranslations>;
}) {
  const actor = getAuditActor(row, t);
  const timeParts = formatDateParts(row.createdAt, locale, timeZone);
  const actionLabel = formatAuditAction(row.action, t);
  const resourceLabel = getResourceLabel(row.resourceType, t);
  const resourceName = getAuditResourceName(row, t);
  const content = getAuditContent(row, actionLabel, t);
  const failed = row.result === "failed";
  const highRisk = isHighRiskAuditEvent(row);

  return (
    <tr
      className="drive-module-table-row drive-audit-row"
      data-result={row.result}
      data-risk={highRisk ? "high" : undefined}
    >
      <td data-label={t("files.modified")}>
        <time
          className="drive-audit-time-cell"
          dateTime={row.createdAt}
          title={formatAbsoluteDate(row.createdAt, locale, timeZone)}
        >
          <span className="icedr-truncate">{timeParts.date}</span>
          <span className="icedr-truncate">{timeParts.time}</span>
        </time>
      </td>
      <td data-label={t("audit.actor")}>
        <div className="drive-audit-actor-cell">
          <span
            className="drive-audit-actor-avatar"
            data-actor={row.actor}
            data-tone={failed ? "danger" : undefined}
          >
            {actor.initials ? (
              <span>{actor.initials}</span>
            ) : (
              <LocalIcon name={actor.icon} size={17} />
            )}
          </span>
          <div className="drive-module-row-copy">
            <span className="drive-module-row-title icedr-truncate">
              {actor.name}
            </span>
            <span className="drive-audit-actor-meta icedr-truncate">
              {actor.detail}
            </span>
          </div>
        </div>
      </td>
      <td data-label={t("audit.actionType")}>
        <span
          className="drive-audit-action-cell"
          data-tone={failed ? "risk" : getActionTone(row.action)}
        >
          <span className="drive-audit-action-icon" aria-hidden="true">
            <LocalIcon name={getActionIcon(row.action)} size={14} />
          </span>
          <span className="icedr-truncate">{actionLabel}</span>
        </span>
      </td>
      <td data-label={t("audit.resource")}>
        <span
          className="drive-audit-resource-cell"
          title={`${resourceLabel} / ${resourceName}`}
        >
          <span className="drive-audit-object-cell icedr-truncate">
            {resourceLabel}
          </span>
          <span className="drive-audit-name-cell icedr-truncate">
            {resourceName}
          </span>
        </span>
      </td>
      <td data-label={t("audit.actionContent")}>
        <span className="drive-audit-content-cell icedr-truncate" title={content}>
          {content}
        </span>
      </td>
      <td data-label={t("audit.ipAddress")}>
        <span
          className="drive-audit-ip-cell"
          data-empty={row.ipAddress ? undefined : "true"}
          title={row.ipAddress ?? "--"}
        >
          <LocalIcon name="earth" size={13} />
          <span className="icedr-truncate">{row.ipAddress ?? "--"}</span>
        </span>
      </td>
      <td data-label={t("audit.result")}>
        <div className="drive-audit-status-stack">
          <StatusPill
            className="drive-audit-result-pill"
            palette={palette}
            tone={failed ? "risk" : "secure"}
          >
            {failed ? t("transfers.failed") : t("audit.success")}
          </StatusPill>
          {highRisk ? (
            <StatusPill
              className="drive-audit-risk-pill"
              palette={palette}
              tone="risk"
            >
              <LocalIcon name="exclamation" size={12} />
              <span>{t("audit.highRisk")}</span>
            </StatusPill>
          ) : null}
        </div>
      </td>
      <td data-label={t("audit.details")}>
        <ToolButton
          label={t("audit.viewRowDetails", { action: actionLabel })}
          onClick={() => onInspect(row)}
          palette={palette}
          size="sm"
          visual="surface"
        >
          <LocalIcon name="info" size={15} />
        </ToolButton>
      </td>
    </tr>
  );
}

function fromAllValue<T extends string>(value: string) {
  return value === "all" ? undefined : (value as T);
}

function formatAdminScope(
  scope: AdminScope,
  workspaces: ReadonlyArray<{ id: string; name: string }>,
  t: ReturnType<typeof useTranslations>,
) {
  if (scope.kind === "all") return t("admin.scopeAll");
  if (scope.kind === "system") return t("admin.scopeSystem");
  const workspace = workspaces.find((item) => item.id === scope.workspaceId);
  return workspace
    ? t("admin.scopeWorkspaceOption", { name: workspace.name })
    : t("admin.scopeWorkspaceUnknown", { id: scope.workspaceId });
}

function formatAuditAction(
  action: string,
  t: ReturnType<typeof useTranslations>,
) {
  const key = `audit.actions.${action}`;
  const translated = t(key);
  return translated === key ? action : translated;
}

function getAuditActor(
  row: AdminAuditEventResponse,
  t: ReturnType<typeof useTranslations>,
) {
  const fallback = t(`audit.actors.${row.actor}`);
  const name = row.actorDisplayName || row.actorEmail || row.actorUserId || fallback;
  const detail = row.actorEmail || row.actorUserId || fallback;
  return {
    detail,
    icon: getActorIcon(row.actor),
    initials: name === fallback ? "" : createInitials(name),
    name,
  };
}

function getActorIcon(actor: AdminAuditActor): LocalIconName {
  if (actor === "account") return "user_check";
  if (actor === "visitor") return "user_avatar";
  if (actor === "system") return "server";
  return "user_group";
}

function createInitials(value: string) {
  const parts = value.trim().split(/[\s@._-]+/).filter(Boolean);
  return parts
    .slice(0, 2)
    .map((part) => Array.from(part)[0] ?? "")
    .join("")
    .toLocaleUpperCase();
}

function getResourceLabel(
  resourceType: AdminAuditResourceType | undefined,
  t: ReturnType<typeof useTranslations>,
) {
  const keyByResource: Record<AdminAuditResourceType, string> = {
    file: "audit.resourceFile",
    share: "audit.resourceShare",
    system: "audit.resourceSystem",
    transfer: "audit.resourceTransfer",
  };
  return t((resourceType && keyByResource[resourceType]) || "audit.resourceSystem");
}

function getAuditResourceName(
  row: AdminAuditEventResponse,
  t: ReturnType<typeof useTranslations>,
) {
  if (isShareAuditEvent(row)) return t("audit.objects.share");
  const metadataName = readMetadataString(row.metadata, [
    "filename",
    "fileName",
    "nodeName",
    "itemName",
    "shareTitle",
    "transferName",
    "name",
  ]);
  if (metadataName) return metadataName;
  return row.target || row.nodeId || "--";
}

function getAuditContent(
  row: AdminAuditEventResponse,
  fallback: string,
  t: ReturnType<typeof useTranslations>,
) {
  const identity = getAuditIdentityLabel(row, t);
  const node = getAuditNodeLabel(row, t);
  if (row.action === "share.viewed") {
    return t("audit.content.shareViewed", { identity });
  }
  if (row.action === "share.access_code_sent") {
    return t("audit.content.shareAccessCodeSent", { identity });
  }
  if (row.action === "share.access_session_created") {
    return t("audit.content.shareAccessSessionCreated", { identity });
  }
  if (row.action === "share.preview_requested") {
    return t("audit.content.sharePreviewRequested", { target: node });
  }
  if (row.action === "share.download_started") {
    return t("audit.content.shareDownloadStarted", { identity, target: node });
  }
  if (isShareAuditEvent(row)) return fallback;
  return (
    readMetadataString(row.metadata, [
      "message",
      "reason",
      "resultMessage",
      "status",
    ]) ||
    row.target ||
    fallback
  );
}

function getAuditIdentityLabel(
  row: AdminAuditEventResponse,
  t: ReturnType<typeof useTranslations>,
) {
  const email =
    row.actorEmail ||
    readMetadataString(row.metadata, ["actorEmail", "email", "visitorEmail"]);
  if (email) return email;
  const identityType = readMetadataString(row.metadata, ["identityType"]);
  if (identityType === "ica") return t("audit.identity.account");
  if (identityType === "email") return t("audit.identity.email");
  return t(`audit.actors.${row.actor}`);
}

function getAuditNodeLabel(
  row: AdminAuditEventResponse,
  t: ReturnType<typeof useTranslations>,
) {
  const filename = readMetadataString(row.metadata, [
    "filename",
    "fileName",
    "nodeName",
    "itemName",
  ]);
  if (filename) return filename;
  return row.nodeId ? t("audit.objects.file") : t("audit.objects.share");
}

function isShareAuditEvent(row: AdminAuditEventResponse) {
  return (
    row.resourceType === "share" ||
    row.action.startsWith("share.") ||
    Boolean(row.shareToken)
  );
}

function readMetadataString(
  metadata: Record<string, unknown> | null | undefined,
  keys: string[],
) {
  if (!metadata || typeof metadata !== "object") return "";
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function getActionTone(action: string) {
  if (action.startsWith("share.")) return "accent" as const;
  if (action.includes("download") || action.includes("preview")) {
    return "secure" as const;
  }
  if (
    action.includes("deleted") ||
    action.includes("archived") ||
    action.includes("revoked")
  ) {
    return "risk" as const;
  }
  return "neutral" as const;
}

function getActionIcon(action: string): LocalIconName {
  if (action.startsWith("auth.")) return "key";
  if (action.startsWith("share.")) {
    return action.includes("revoked") || action.includes("disabled")
      ? "link_off"
      : "share2";
  }
  if (action.includes("download")) return "download";
  if (action.includes("upload") || action.startsWith("transfer.")) {
    return "upload";
  }
  if (action.includes("copied")) return "copy";
  if (action.includes("moved")) return "arrow_right";
  if (action.includes("archived")) return "archive";
  if (action.includes("deleted") || action.includes("revoked")) {
    return "trash";
  }
  if (action.includes("folder")) return "folder";
  if (action.startsWith("settings.") || action.startsWith("system.")) {
    return "settings";
  }
  return "audit";
}

function formatDateParts(value: string, locale: Locale, timeZone?: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { date: value, time: "--" };
  const zone = timeZone ? { timeZone } : {};
  return {
    date: new Intl.DateTimeFormat(getIntlLocale(locale), {
      day: "numeric",
      month: "short",
      year: "numeric",
      ...zone,
    }).format(date),
    time: new Intl.DateTimeFormat(getIntlLocale(locale), {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      ...zone,
    }).format(date),
  };
}

function formatAbsoluteDate(value: string, locale: Locale, timeZone?: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(getIntlLocale(locale), {
    dateStyle: "medium",
    timeStyle: "medium",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

export function isHighRiskAuditEvent(row: AdminAuditEventResponse): boolean {
  if (row.riskLevel === "high") return true;
  if (row.riskLevel === "normal") return false;
  if (row.result === "failed") return true;
  if (
    row.metadata?.riskLevel === "high" ||
    row.metadata?.highRisk === true
  ) {
    return true;
  }
  const { action } = row;
  if (
    /(?:failed|failure|blocked|denied|rejected|locked|rate_limited|mismatch_detected|failure_detected)$/.test(
      action,
    )
  ) {
    return true;
  }
  if (
    /(?:permanently_deleted|trash_cleaned|quota_updated|policy_updated)$/.test(
      action,
    )
  ) {
    return true;
  }
  if (
    action === "share.revoked" ||
    action === "share.batch_revoked" ||
    action === "auth.passkey_removed" ||
    action === "auth.recovery_code_used" ||
    action === "auth.password_reset_completed"
  ) {
    return true;
  }
  return (
    action.startsWith("system.") &&
    /(?:_updated|_created|_deleted|_activated)$/.test(action)
  );
}

function getHighRiskReason(
  row: AdminAuditEventResponse,
  t: ReturnType<typeof useTranslations>,
) {
  if (row.result === "failed") return t("audit.riskReason.failed");
  if (
    row.action === "auth.passkey_removed" ||
    row.action === "auth.recovery_code_used" ||
    row.action === "auth.password_reset_completed"
  ) {
    return t("audit.riskReason.credential");
  }
  if (
    /(?:permanently_deleted|trash_cleaned)$/.test(row.action) ||
    row.action === "share.revoked" ||
    row.action === "share.batch_revoked"
  ) {
    return t("audit.riskReason.destructive");
  }
  return t("audit.riskReason.config");
}

function maskShareToken(token: string | null | undefined): string {
  const trimmed = token?.trim() ?? "";
  if (!trimmed) return "--";
  if (trimmed.length <= 8) return "••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

function summarizeUserAgent(rawUa: string): string {
  if (!rawUa) return "--";
  const browser = /Edg\//i.test(rawUa)
    ? "Edge"
    : /Chrome\//i.test(rawUa) && !/Chromium\//i.test(rawUa)
      ? "Chrome"
      : /Firefox\//i.test(rawUa)
        ? "Firefox"
        : /Safari\//i.test(rawUa) && !/Chrome\//i.test(rawUa)
          ? "Safari"
          : /curl\//i.test(rawUa)
            ? "curl"
            : "";
  const os = /Windows/i.test(rawUa)
    ? "Windows"
    : /Mac OS X|Macintosh/i.test(rawUa)
      ? "macOS"
      : /Android/i.test(rawUa)
        ? "Android"
        : /iPhone|iPad|iOS/i.test(rawUa)
          ? "iOS"
          : /Linux/i.test(rawUa)
            ? "Linux"
            : "";
  const prefix = [browser, os].filter(Boolean).join(" / ");
  return prefix ? `${prefix} (${rawUa})` : rawUa;
}

function sanitizeDetailMetadataValue(
  key: string,
  value: unknown,
  rawShareToken: string | null,
): unknown {
  if (/(?:secret|password|authorization|cookie|claimtoken)/i.test(key)) {
    return "[REDACTED]";
  }
  if (typeof value === "string") {
    if (rawShareToken && value === rawShareToken) {
      return maskShareToken(rawShareToken);
    }
    if (/^(?:shareToken|token)$/i.test(key)) {
      return maskShareToken(value);
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (/^(?:shareTokens|tokens)$/i.test(key)) {
      return value.map((entry) =>
        typeof entry === "string"
          ? maskShareToken(entry)
          : sanitizeDetailMetadataValue(key, entry, rawShareToken),
      );
    }
    return value.map((entry) =>
      sanitizeDetailMetadataValue(key, entry, rawShareToken),
    );
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([nestedKey, nestedVal]) => [
        nestedKey,
        sanitizeDetailMetadataValue(nestedKey, nestedVal, rawShareToken),
      ]),
    );
  }
  return value;
}

function sanitizeDetailMetadata(
  row: AdminAuditEventResponse,
): Record<string, unknown> {
  const raw = row.metadata ?? {};
  const entries = Object.entries(raw).filter(
    ([key, value]) =>
      value !== undefined &&
      value !== null &&
      value !== "" &&
      ![
        "actorAvatarUrl",
        "actorDisplayName",
        "actorEmail",
        "actorName",
        "actorUserId",
        "ip",
        "ipAddress",
        "requestIp",
        "userAgent",
      ].includes(key),
  );
  return Object.fromEntries(
    entries.map(([key, value]) => [
      key,
      sanitizeDetailMetadataValue(key, value, row.shareToken),
    ]),
  );
}

function AuditEventDetailDialog({
  locale,
  onClose,
  palette,
  row,
  t,
  timeZone,
  workspaces,
}: {
  locale: Locale;
  onClose: () => void;
  palette: Palette;
  row: AdminAuditEventResponse | null;
  t: ReturnType<typeof useTranslations>;
  timeZone?: string;
  workspaces: ReadonlyArray<{ id: string; name: string }>;
}) {
  const titleId = useId();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  if (!row) return null;

  const actor = getAuditActor(row, t);
  const actionLabel = formatAuditAction(row.action, t);
  const resourceLabel = getResourceLabel(row.resourceType, t);
  const highRisk = isHighRiskAuditEvent(row);
  const failed = row.result === "failed";
  const fileName =
    readMetadataString(row.metadata, [
      "filename",
      "fileName",
      "nodeName",
      "itemName",
    ]) ||
    (!row.shareToken && row.resourceType === "file" ? row.target : "") ||
    "--";
  const safeFileName =
    row.shareToken && fileName === row.shareToken ? "--" : fileName;
  const shareLabel =
    readMetadataString(row.metadata, ["shareTitle"]) ||
    (row.shareToken ? maskShareToken(row.shareToken) : "--");
  const rawUserAgent = readMetadataString(row.metadata, ["userAgent", "ua"]);
  const failureReason = failed
    ? readMetadataString(row.metadata, [
        "reason",
        "errorCode",
        "failureCode",
        "message",
        "resultMessage",
      ]) || t("transfers.failed")
    : "";
  const workspaceName = row.workspaceId
    ? workspaces.find((item) => item.id === row.workspaceId)?.name ??
      row.workspaceId
    : t("admin.scopeSystem");
  const extraMetadata = sanitizeDetailMetadata(row);
  const hasExtraMetadata = Object.keys(extraMetadata).length > 0;

  const handleCopyId = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(row.id)
        .then(() => setCopiedId(row.id))
        .catch(() => undefined);
    }
  };

  return (
    <AppDialogShell
      aria-labelledby={titleId}
      className="drive-audit-detail-dialog"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={Boolean(row)}
      palette={palette}
      scroll="inside"
      size="md"
    >
      <AppDialogHeader className="drive-audit-detail-header">
        <div className="drive-audit-detail-heading">
          <AppDialogHeaderBadge tone={highRisk ? "danger" : "accent"}>
            <LocalIcon name={getActionIcon(row.action)} size={17} />
          </AppDialogHeaderBadge>
          <div className="drive-audit-detail-title-group">
            <AppDialogTitle id={titleId}>{t("audit.details")}</AppDialogTitle>
            <span className="drive-audit-detail-subtitle">{actionLabel}</span>
          </div>
        </div>
        <ToolButton
          label={t("actions.close")}
          onClick={onClose}
          palette={palette}
          size="sm"
          visual="quiet"
        >
          <LocalIcon name="cross" size={16} />
        </ToolButton>
      </AppDialogHeader>

      <AppDialogBody className="drive-audit-detail-body">
        {highRisk ? (
          <AppAlert compact tone={failed ? "danger" : "warning"}>
            <strong>{t("audit.highRisk")}</strong> · {getHighRiskReason(row, t)}
            {failureReason ? ` (${failureReason})` : ""}
          </AppAlert>
        ) : null}

        <section className="drive-audit-detail-section">
          <h3>{t("audit.detailOverview")}</h3>
          <dl className="drive-audit-detail-grid">
            <div>
              <dt>{t("audit.id")}</dt>
              <dd className="drive-audit-detail-mono">{row.id}</dd>
            </div>
            <div>
              <dt>{t("files.modified")}</dt>
              <dd>{formatAbsoluteDate(row.createdAt, locale, timeZone)}</dd>
            </div>
            <div>
              <dt>{t("audit.actionType")}</dt>
              <dd>
                <span>{actionLabel}</span>
                <small className="drive-audit-detail-mono">{row.action}</small>
              </dd>
            </div>
            <div>
              <dt>{t("audit.result")}</dt>
              <dd className="drive-audit-detail-pills">
                <StatusPill palette={palette} tone={failed ? "risk" : "secure"}>
                  {failed ? t("transfers.failed") : t("audit.success")}
                </StatusPill>
                <StatusPill
                  palette={palette}
                  tone={highRisk ? "risk" : "neutral"}
                >
                  {highRisk ? t("audit.highRisk") : t("audit.normalRisk")}
                </StatusPill>
              </dd>
            </div>
            {failureReason ? (
              <div data-span="full">
                <dt>{t("audit.failureReason")}</dt>
                <dd>{failureReason}</dd>
              </div>
            ) : null}
          </dl>
        </section>

        <section className="drive-audit-detail-section">
          <h3>{t("audit.detailIdentitySource")}</h3>
          <dl className="drive-audit-detail-grid">
            <div>
              <dt>{t("audit.actor")}</dt>
              <dd>
                <span>{actor.name}</span>
                {actor.detail && actor.detail !== actor.name ? (
                  <small>{actor.detail}</small>
                ) : null}
              </dd>
            </div>
            <div>
              <dt>{t("audit.actorType")}</dt>
              <dd>{t(`audit.actors.${row.actor}`)}</dd>
            </div>
            <div>
              <dt>{t("audit.ipAddress")}</dt>
              <dd className="drive-audit-detail-mono">
                {row.ipAddress ?? "--"}
              </dd>
            </div>
            <div>
              <dt>{t("app.workspace")}</dt>
              <dd>{workspaceName}</dd>
            </div>
            <div data-span="full">
              <dt>{t("audit.userAgent")}</dt>
              <dd className="drive-audit-detail-ua">
                {summarizeUserAgent(rawUserAgent)}
              </dd>
            </div>
          </dl>
        </section>

        <section className="drive-audit-detail-section">
          <h3>{t("audit.detailResourceTarget")}</h3>
          <dl className="drive-audit-detail-grid">
            <div>
              <dt>{t("audit.resourceType")}</dt>
              <dd>{resourceLabel}</dd>
            </div>
            <div>
              <dt>{t("audit.fileReference")}</dt>
              <dd>{safeFileName}</dd>
            </div>
            <div>
              <dt>{t("audit.shareReference")}</dt>
              <dd className="drive-audit-detail-mono">{shareLabel}</dd>
            </div>
            <div>
              <dt>{t("audit.actionContent")}</dt>
              <dd>{getAuditContent(row, actionLabel, t)}</dd>
            </div>
          </dl>
        </section>

        <section className="drive-audit-detail-section">
          <h3>{t("audit.detailMetadata")}</h3>
          {hasExtraMetadata ? (
            <pre className="drive-audit-detail-json">
              {JSON.stringify(extraMetadata, null, 2)}
            </pre>
          ) : (
            <p className="drive-audit-detail-empty">
              {t("audit.detailNoMetadata")}
            </p>
          )}
        </section>
      </AppDialogBody>

      <AppDialogFooter className="drive-audit-detail-footer">
        <ToolButton
          label={copiedId === row.id ? t("audit.copiedId") : t("audit.copyId")}
          onClick={handleCopyId}
          palette={palette}
          showLabel
          size="sm"
          visual="surface"
        >
          <LocalIcon name="copy" size={15} />
        </ToolButton>
        <ToolButton
          label={t("actions.close")}
          onClick={onClose}
          palette={palette}
          showLabel
          size="sm"
          visual="surface"
        >
          <LocalIcon name="cross" size={15} />
        </ToolButton>
      </AppDialogFooter>
    </AppDialogShell>
  );
}
