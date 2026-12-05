"use client";

import {
  useContext,
  useId,
  useMemo,
  useState,
  type ComponentProps,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { SystemConfigBlock as SettingsBlock } from "@/components/admin/system-config-block";
import { UnsavedChangesContext } from "@/components/admin/unsaved-changes-context";
import { useUnsavedChangesSection } from "@/components/admin/use-unsaved-changes-section";
import { StoragePoliciesCenter } from "@/components/storage/storage-policies-center";
import { AppInput } from "@/components/ui/app-input";
import { UsageBreakdownList } from "@/components/admin/usage-breakdown-list";
import { AppSelect } from "@/components/ui/app-select";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { EChart, type EChartOption } from "@/components/ui/e-chart";
import { useTranslations } from "@/i18n/react";
import {
  cleanupExpiredTrash,
  runStorageReconcile,
  type FilePolicySettings,
  type StorageReconcileTask,
  type StorageUsageBreakdown,
} from "@/lib/drive-api";
import { getDriveApiErrorMessage } from "@/lib/drive-api-errors";
import {
  formatFileSize,
  getIntlLocale,
  type Locale,
  type Palette,
} from "@/features/file/model";
import { LocalIcon, ToolButton } from "./drive-primitives";
import {
  formatSystemDate,
  normalizeQuotaInput,
  parseQuotaBytes,
  quotaUnits,
  type QuotaDraftState,
  type QuotaUnit,
} from "./drive-system-settings-helpers";

export function StoragePolicySection({
  defaultUserQuotaDraft,
  locale,
  onDefaultUserQuotaUnitChange,
  onDefaultUserQuotaValueChange,
  onQuotaUnitChange,
  onQuotaValueChange,
  onRefreshUsage,
  onSaveQuota,
  onSaveUserQuota,
  onUserQuotaDraftChange,
  onUserQuotaEmailChange,
  onUserQuotaUnitChange,
  palette,
  quotaDraft,
  savingKey,
  storagePolicyRows,
  timeZone,
  usageBreakdown,
  usageRows,
  userQuotaDraft,
  userQuotaEmail,
  userQuotaUnit,
  workspaceId,
}: {
  defaultUserQuotaDraft: QuotaDraftState;
  locale: Locale;
  onDefaultUserQuotaUnitChange: (unit: QuotaUnit) => void;
  onDefaultUserQuotaValueChange: (value: string) => void;
  onQuotaUnitChange: (unit: QuotaUnit) => void;
  onQuotaValueChange: (value: string) => void;
  onRefreshUsage: () => void;
  onSaveQuota: () => void;
  onSaveUserQuota: () => Promise<void> | void;
  onUserQuotaDraftChange: (value: string) => void;
  onUserQuotaEmailChange: (value: string) => void;
  onUserQuotaUnitChange: (unit: QuotaUnit) => void;
  palette: Palette;
  quotaDraft: QuotaDraftState;
  savingKey: string | null;
  storagePolicyRows: Array<{ label: string; value: string }>;
  timeZone?: string;
  usageBreakdown: StorageUsageBreakdown | null;
  usageRows: Array<{ label: string; value: string }>;
  userQuotaDraft: string;
  userQuotaEmail: string;
  userQuotaUnit: QuotaUnit;
  workspaceId?: string | null;
}) {
  const t = useTranslations();
  const userQuotaEmailId = useId();
  const [savedUserQuotaSnapshot, setSavedUserQuotaSnapshot] = useState("::GiB");
  const currentUserQuotaSnapshot = `${userQuotaEmail.trim()}:${userQuotaDraft.trim()}:${userQuotaUnit}`;
  const hasUserQuotaInput =
    Boolean(userQuotaEmail.trim()) || Boolean(userQuotaDraft.trim());
  const userQuotaDirty =
    hasUserQuotaInput && currentUserQuotaSnapshot !== savedUserQuotaSnapshot;

  const handleSaveUserQuota = async () => {
    const email = userQuotaEmail.trim();
    const parsedBytes = parseQuotaBytes(userQuotaDraft, userQuotaUnit);
    await onSaveUserQuota();
    if (email && parsedBytes !== undefined) {
      setSavedUserQuotaSnapshot(currentUserQuotaSnapshot);
    }
  };

  const handleDiscardUserQuota = () => {
    onUserQuotaEmailChange("");
    onUserQuotaDraftChange("");
    onUserQuotaUnitChange("GiB");
    setSavedUserQuotaSnapshot("::GiB");
  };

  const quotaAndUsageContent = (
    <div className="storage-center-quota-surface">
      <SettingsBlock
        actions={
          <BlockActions>
            <ToolButton
              isPending={savingKey === "usage"}
              label={t("app.refresh")}
              palette={palette}
              onClick={onRefreshUsage}
              visual="surface"
            >
              <LocalIcon name="refresh" size={17} />
            </ToolButton>

            <ToolButton
              showLabel
              isPending={savingKey === "quota"}
              label={t("admin.save")}
              palette={palette}
              onClick={onSaveQuota}
              tone="accent"
              visual="solid"
            >
              <LocalIcon name="tick" size={17} />
            </ToolButton>
          </BlockActions>
        }
        description={t("settings.storagePolicySubtitle")}
        icon="storage"
        id="storage-policy"
        palette={palette}
        title={t("settings.workspaceQuota")}
      >
        <form
          className="drive-system-control-grid drive-system-quota-grid"
          onSubmit={(event) => {
            event.preventDefault();
            onSaveQuota();
          }}
        >
          <QuotaField
            label={t("settings.storagePolicyQuota")}
            onUnitChange={onQuotaUnitChange}
            onValueChange={onQuotaValueChange}
            palette={palette}
            unit={quotaDraft.unit}
            value={quotaDraft.value}
          />
          <QuotaField
            label={t("settings.defaultUserQuota")}
            onUnitChange={onDefaultUserQuotaUnitChange}
            onValueChange={onDefaultUserQuotaValueChange}
            palette={palette}
            unit={defaultUserQuotaDraft.unit}
            value={defaultUserQuotaDraft.value}
          />
        </form>
        <div className="drive-system-policy-strip">
          {storagePolicyRows.map((row) => (
            <SettingsFact key={row.label} label={row.label} value={row.value} />
          ))}
        </div>
        <div className="drive-system-usage-grid">
          {usageRows.map((row) => (
            <div className="drive-settings-fact" key={row.label}>
              <span className="drive-settings-label">{row.label}</span>
              <span className="drive-settings-value icedr-truncate">
                {row.value}
              </span>
            </div>
          ))}
        </div>
        {usageBreakdown ? (
          <div className="drive-system-breakdown-grid">
            <UsageBreakdownList
              items={usageBreakdown.byUser}
              locale={locale}
              title={t("settings.usageByUser")}
            />
            <UsageBreakdownList
              items={usageBreakdown.byDirectory}
              locale={locale}
              title={t("settings.usageByDirectory")}
            />
            <UsageBreakdownList
              items={usageBreakdown.byType}
              locale={locale}
              title={t("settings.usageByType")}
            />
            {usageBreakdown.byPolicy && usageBreakdown.byPolicy.length > 0 ? (
              <UsageBreakdownList
                items={usageBreakdown.byPolicy}
                locale={locale}
                title={t("storagePolicies.usageByPolicy")}
              />
            ) : null}
            <UsageTrendSummary
              locale={locale}
              palette={palette}
              points={usageBreakdown.trend}
              title={t("settings.usageTrend")}
            />
          </div>
        ) : null}
      </SettingsBlock>

      <SettingsBlock
        actions={
          <BlockActions>
            <ToolButton
              showLabel
              isPending={savingKey === "user-quota"}
              label={t("settings.saveUserQuota")}
              palette={palette}
              onClick={() => void handleSaveUserQuota().catch(() => undefined)}
              tone={userQuotaDirty ? "accent" : "neutral"}
              visual="surface"
            >
              <LocalIcon name="tick" size={17} />
            </ToolButton>
          </BlockActions>
        }
        icon="user_check"
        id="user-storage-quota"
        palette={palette}
        title={t("settings.userQuota")}
      >
        <form
          className="drive-system-control-grid drive-system-quota-grid"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSaveUserQuota().catch(() => undefined);
          }}
        >
          <SettingsField
            htmlFor={userQuotaEmailId}
            label={t("settings.userQuotaEmail")}
          >
            <AppInput
              autoCapitalize="none"
              autoCorrect="off"
              id={userQuotaEmailId}
              inputMode="email"
              palette={palette}
              spellCheck={false}
              type="email"
              value={userQuotaEmail}
              onChange={(event) => onUserQuotaEmailChange(event.target.value)}
            />
          </SettingsField>
          <QuotaField
            label={t("settings.userQuota")}
            onUnitChange={onUserQuotaUnitChange}
            onValueChange={onUserQuotaDraftChange}
            palette={palette}
            unit={userQuotaUnit}
            value={userQuotaDraft}
          />
        </form>
      </SettingsBlock>
    </div>
  );

  return (
    <>
      <OptionalUnsavedChangesSection
        id="admin-user-storage-quota"
        isDirty={userQuotaDirty}
        onDiscard={handleDiscardUserQuota}
        onSave={handleSaveUserQuota}
      />
      <StoragePoliciesCenter
        locale={locale}
        onPoliciesMutated={onRefreshUsage}
        palette={palette}
        quotaAndUsageContent={quotaAndUsageContent}
        timeZone={timeZone}
        workspaceId={workspaceId ?? "workspace-default"}
      />
    </>
  );
}

export function LifecyclePolicySection({
  locale,
  onPolicyChange,
  onSavePolicy,
  palette,
  policy,
  savingKey,
  timeZone,
}: {
  locale: Locale;
  onPolicyChange: Dispatch<SetStateAction<FilePolicySettings>>;
  onSavePolicy: () => void;
  palette: Palette;
  policy: FilePolicySettings;
  savingKey: string | null;
  timeZone?: string;
}) {
  const t = useTranslations();
  return (
    <SettingsBlock
      actions={
        <BlockActions>
          <ToolButton
            showLabel
            isPending={savingKey === "policy"}
            label={t("admin.save")}
            palette={palette}
            onClick={onSavePolicy}
            tone="accent"
            visual="solid"
          >
            <LocalIcon name="tick" size={17} />
          </ToolButton>
        </BlockActions>
      }
      description={t("settings.lifecyclePolicySubtitle")}
      icon="trash"
      id="lifecycle-policy"
      palette={palette}
      showHeading={false}
      title={t("settings.lifecyclePolicy")}
    >
      <form
        className="drive-system-control-grid"
        onSubmit={(event) => {
          event.preventDefault();
          onSavePolicy();
        }}
      >
        <SettingsSelectRow
          label={t("settings.trashRetentionDays")}
          onChange={(value) =>
            onPolicyChange((current) => ({
              ...current,
              trashRetentionDays: Number(value),
            }))
          }
          options={["7", "30", "90", "180", "365"]}
          palette={palette}
          value={String(policy.trashRetentionDays)}
        />
        <SettingsSelectRow
          label={t("settings.versionRetentionCount")}
          onChange={(value) =>
            onPolicyChange((current) => ({
              ...current,
              versionRetentionCount: Number(value),
            }))
          }
          options={["5", "10", "20", "50", "100"]}
          palette={palette}
          value={String(policy.versionRetentionCount)}
        />
        <SettingsSelectRow
          label={t("settings.versionRetentionDays")}
          onChange={(value) =>
            onPolicyChange((current) => ({
              ...current,
              versionRetentionDays: Number(value),
            }))
          }
          options={["30", "90", "180", "365", "730"]}
          palette={palette}
          value={String(policy.versionRetentionDays)}
        />
      </form>
      <div className="drive-system-fact-grid">
        <SettingsFact
          label={t("settings.lastUpdated")}
          value={formatSystemDate(policy.updatedAt, locale, timeZone)}
        />
      </div>
      <LifecycleMaintenanceControls locale={locale} palette={palette} timeZone={timeZone} />
    </SettingsBlock>
  );
}

function LifecycleMaintenanceControls({
  locale,
  palette,
  timeZone,
}: {
  locale: Locale;
  palette: Palette;
  timeZone?: string;
}) {
  const t = useTranslations();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<
    "reconcile-cleanup" | "trash-cleanup" | null
  >(null);
  const [reconcileTask, setReconcileTask] =
    useState<StorageReconcileTask | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const handleReconcile = async (cleanup: boolean) => {
    setBusyAction(cleanup ? "reconcile-cleanup" : "reconcile-dry");
    setStatusMessage(null);
    try {
      const task = await runStorageReconcile({ cleanup });
      setReconcileTask(task);
      setStatusMessage(
        t("settings.reconcileCompleted", {
          missing: task.summary.missingObjects,
          orphans: task.summary.orphanObjects,
          deleted: task.summary.deletedObjects,
        }),
      );
    } catch (error) {
      setStatusMessage(
        getDriveApiErrorMessage(error, t, {
          fallbackKey: "settings.reconcileFailed",
          scope: "form",
        }),
      );
    } finally {
      setBusyAction(null);
      setPendingConfirm(null);
    }
  };

  const handleTrashCleanup = async () => {
    setBusyAction("trash-cleanup");
    setStatusMessage(null);
    try {
      const result = await cleanupExpiredTrash();
      setStatusMessage(
        t("settings.trashCleanupCompleted", {
          count: result.deleted,
        }),
      );
    } catch (error) {
      setStatusMessage(
        getDriveApiErrorMessage(error, t, {
          fallbackKey: "settings.trashCleanupFailed",
          scope: "form",
        }),
      );
    } finally {
      setBusyAction(null);
      setPendingConfirm(null);
    }
  };

  return (
    <div id="reconcile" className="drive-system-maintenance">
      <ConfirmationDialog
        confirmLabel={
          pendingConfirm === "reconcile-cleanup"
            ? t("settings.runReconcileCleanup")
            : t("settings.runTrashCleanup")
        }
        description={
          pendingConfirm === "reconcile-cleanup"
            ? t("settings.reconcileCleanupConfirmDescription")
            : t("settings.trashCleanupConfirmDescription")
        }
        icon="trash"
        isPending={busyAction !== null}
        onClose={() => {
          if (!busyAction) setPendingConfirm(null);
        }}
        onConfirm={() => {
          if (pendingConfirm === "reconcile-cleanup") {
            void handleReconcile(true);
          } else if (pendingConfirm === "trash-cleanup") {
            void handleTrashCleanup();
          }
        }}
        open={pendingConfirm !== null}
        palette={palette}
        title={
          pendingConfirm === "reconcile-cleanup"
            ? t("settings.reconcileCleanupConfirmTitle")
            : t("settings.trashCleanupConfirmTitle")
        }
        tone="danger"
      />
      <div className="drive-system-maintenance-actions">
        <ToolButton
          showLabel
          disabled={busyAction !== null}
          isPending={busyAction === "reconcile-dry"}
          label={t("settings.runReconcileScan")}
          onClick={() => void handleReconcile(false)}
          palette={palette}
          visual="surface"
        >
          <LocalIcon name="search" size={16} />
        </ToolButton>
        <ToolButton
          showLabel
          disabled={busyAction !== null}
          isPending={busyAction === "reconcile-cleanup"}
          label={t("settings.runReconcileCleanup")}
          onClick={() => setPendingConfirm("reconcile-cleanup")}
          palette={palette}
          tone="danger"
          visual="surface"
        >
          <LocalIcon name="trash" size={16} />
        </ToolButton>
        <ToolButton
          showLabel
          disabled={busyAction !== null}
          isPending={busyAction === "trash-cleanup"}
          label={t("settings.runTrashCleanup")}
          onClick={() => setPendingConfirm("trash-cleanup")}
          palette={palette}
          tone="danger"
          visual="surface"
        >
          <LocalIcon name="trash" size={16} />
        </ToolButton>
      </div>
      {statusMessage ? (
        <p className="drive-system-maintenance-status" role="status">
          {statusMessage}
          {reconcileTask
            ? ` (${formatSystemDate(reconcileTask.finishedAt, locale, timeZone)})`
            : ""}
        </p>
      ) : null}
    </div>
  );
}

function OptionalUnsavedChangesSection(
  props: Parameters<typeof useUnsavedChangesSection>[0],
) {
  const store = useContext(UnsavedChangesContext);
  if (!store) return null;
  return <UnsavedChangesRegistrar {...props} />;
}

function UnsavedChangesRegistrar(
  props: Parameters<typeof useUnsavedChangesSection>[0],
) {
  useUnsavedChangesSection(props);
  return null;
}

function SettingsField({
  children,
  htmlFor,
  label,
}: {
  children: ReactNode;
  htmlFor?: string;
  label: string;
}) {
  if (htmlFor) {
    return (
      <div className="drive-settings-field">
        <label className="drive-settings-label" htmlFor={htmlFor}>
          {label}
        </label>
        {children}
      </div>
    );
  }
  return (
    <label className="drive-settings-field">
      <span className="drive-settings-label">{label}</span>
      {children}
    </label>
  );
}

function QuotaField({
  label,
  onUnitChange,
  onValueChange,
  palette,
  unit,
  value,
}: {
  label: string;
  onUnitChange: (unit: QuotaUnit) => void;
  onValueChange: (value: string) => void;
  palette: Palette;
  unit: QuotaUnit;
  value: string;
}) {
  const t = useTranslations();
  const inputId = useId();
  const selectId = useId();
  const unitOptions = quotaUnits.map((quotaUnit) => ({
    label: t(quotaUnit.key),
    value: quotaUnit.value,
  }));
  const selectedUnitLabel =
    unitOptions.find((option) => option.value === unit)?.label ?? unit;

  return (
    <fieldset className="drive-settings-field drive-quota-fieldset">
      <legend className="drive-settings-label">{label}</legend>
      <div className="drive-quota-field">
        <label className="icedr-sr-only" htmlFor={inputId}>
          {`${label} (${selectedUnitLabel})`}
        </label>
        <AppInput
          id={inputId}
          inputMode="decimal"
          palette={palette}
          placeholder={t("settings.unlimitedQuota")}
          value={value}
          onChange={(event) =>
            onValueChange(normalizeQuotaInput(event.target.value))
          }
        />
        <label className="icedr-sr-only" htmlFor={selectId}>
          {`${label} ${t("settings.quotaUnit")}`}
        </label>
        <AppSelect
          id={selectId}
          onChange={(event) => onUnitChange(event.target.value as QuotaUnit)}
          options={unitOptions}
          palette={palette}
          value={unit}
        />
      </div>
    </fieldset>
  );
}

function SettingsSelectRow({
  label,
  onChange,
  options = ["true", "false"],
  palette,
  value,
}: {
  label: string;
  onChange: (value: string) => void;
  options?: string[];
  palette: Palette;
  value: string;
}) {
  const t = useTranslations();
  const selectId = useId();
  const mappedOptions = options.map((option) => ({
    label:
      option === "true"
        ? t("setup.toggleEnabled")
        : option === "false"
          ? t("setup.toggleDisabled")
          : option,
    value: option,
  }));
  return (
    <div className="drive-settings-option-row">
      <label className="drive-settings-label" htmlFor={selectId}>
        {label}
      </label>
      <AppSelect
        id={selectId}
        onChange={(event) => onChange(event.target.value)}
        options={mappedOptions}
        palette={palette}
        value={value}
      />
    </div>
  );
}

function SettingsFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="drive-settings-fact">
      <span className="drive-settings-label">{label}</span>
      <span className="drive-settings-value icedr-truncate">{value}</span>
    </div>
  );
}

export function SettingsSideCard({
  children,
  icon,
  title,
}: {
  children: ReactNode;
  icon: ComponentProps<typeof LocalIcon>["name"];
  title: string;
}) {
  return (
    <section className="drive-system-side-card">
      <header className="drive-system-side-card-header">
        <LocalIcon name={icon} size={16} />
        <span className="icedr-truncate">{title}</span>
      </header>
      <div className="drive-system-side-card-body">{children}</div>
    </section>
  );
}

export function SettingsSideRow({
  label,
  tone,
  value,
}: {
  label: string;
  tone?: "secure";
  value: string;
}) {
  return (
    <div className="drive-system-side-row">
      <span>{label}</span>
      <span data-tone={tone} className="icedr-truncate">
        {value}
      </span>
    </div>
  );
}

function UsageTrendSummary({
  locale,
  palette,
  points,
  title,
}: {
  locale: Locale;
  palette: Palette;
  points: Array<{ bytes: number; count: number; date: string }>;
  title: string;
}) {
  const t = useTranslations();
  const totalBytes = points.reduce((sum, point) => sum + point.bytes, 0);
  const totalCount = points.reduce((sum, point) => sum + point.count, 0);
  const trendOption = useMemo(
    () => buildSystemUsageTrendOption(points, palette, locale, t),
    [locale, palette, points, t],
  );
  const summaryPoints =
    points.length > 0 ? points : [{ bytes: 0, count: 0, date: "--" }];

  return (
    <div className="drive-system-breakdown-panel drive-system-trend-panel">
      <span>{title}</span>
      <EChart
        ariaLabel={title}
        className="drive-system-trend-echart"
        option={trendOption}
        srSummary={
          <table>
            <caption>{title}</caption>
            <thead>
              <tr>
                <th scope="col">{t("settings.usageDate")}</th>
                <th scope="col">{t("settings.usedStorage")}</th>
                <th scope="col">{t("settings.fileCount")}</th>
              </tr>
            </thead>
            <tbody>
              {summaryPoints.map((point, index) => (
                <tr key={`${point.date}-${index}`}>
                  <th scope="row">{point.date}</th>
                  <td>{formatFileSize(point.bytes, locale)}</td>
                  <td>{point.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        }
      />
      <div>
        <span>{points[0]?.date ?? "--"}</span>
        <span>{points.at(-1)?.date ?? "--"}</span>
      </div>
      <div>
        <span>{totalCount}</span>
        <span>{formatFileSize(totalBytes, locale)}</span>
      </div>
    </div>
  );
}

function buildSystemUsageTrendOption(
  points: Array<{ bytes: number; count: number; date: string }>,
  palette: Palette,
  locale: Locale,
  t: ReturnType<typeof useTranslations>,
): EChartOption {
  const dateFormatter = new Intl.DateTimeFormat(getIntlLocale(locale), {
    month: "2-digit",
    day: "2-digit",
    timeZone: "UTC",
  });
  const normalizedPoints =
    points.length > 0 ? points : [{ bytes: 0, count: 0, date: "--" }];
  const labels = normalizedPoints.map((point) => {
    const date = new Date(`${point.date}T00:00:00.000Z`);
    return Number.isNaN(date.getTime())
      ? point.date
      : dateFormatter.format(date);
  });

  return {
    animationDuration: 460,
    animationEasing: "cubicOut",
    backgroundColor: "transparent",
    grid: { bottom: 18, containLabel: false, left: 8, right: 8, top: 10 },
    series: [
      {
        areaStyle: {
          color: {
            colorStops: [
              { color: "rgba(0, 98, 230, 0.16)", offset: 0 },
              { color: "rgba(0, 98, 230, 0.02)", offset: 1 },
            ],
            type: "linear",
            x: 0,
            x2: 0,
            y: 0,
            y2: 1,
          },
        },
        data: normalizedPoints.map((point) => ({
          count: point.count,
          date: point.date,
          value: point.bytes,
        })),
        itemStyle: { color: palette.primary },
        lineStyle: { color: palette.primary, width: 2.5 },
        showSymbol: true,
        smooth: true,
        symbol: "circle",
        symbolSize: 6,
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
        const data =
          typeof item === "object" && item && "data" in item
            ? (
                item as {
                  data?: { count?: number; date?: string; value?: number };
                }
              ).data
            : undefined;
        const bytes = data?.value ?? 0;
        const count = data?.count ?? 0;
        return `${data?.date ?? "--"}<br/>${formatFileSize(bytes, locale)}<br/>${t("settings.fileCount")}: ${count}`;
      },
      textStyle: { color: palette.ink, fontSize: 12, fontWeight: 700 },
      trigger: "axis",
    },
    xAxis: {
      axisLabel: { color: palette.subtle, fontSize: 12, fontWeight: 700 },
      axisLine: { show: false },
      axisTick: { show: false },
      data: labels,
      splitLine: { show: false },
      type: "category",
    },
    yAxis: {
      axisLabel: { show: false },
      min: 0,
      splitLine: { lineStyle: { color: "rgba(148, 163, 184, 0.14)" } },
      type: "value",
    },
  };
}

function BlockActions({ children }: { children: ReactNode }) {
  return <div className="drive-system-settings-actions">{children}</div>;
}
