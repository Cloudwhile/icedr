"use client";

import { useId, useState, type CSSProperties } from "react";
import {
  SystemBlockActions,
  SystemConfigBlock,
} from "@/components/admin/system-config-block";
import { AppSelect } from "@/components/ui/app-select";
import { MailPresetSelector } from "@/components/ui/mail-preset-selector";
import { StoragePresetSelector } from "@/components/ui/storage-preset-selector";
import {
  applyMailPresetSelection,
  MAIL_PROVIDER_PRESET_MAP,
  resolveMailPreset,
  resolveMailSecurityMode,
  syncPortForSecurityModeChange,
} from "@/extensions/mail/mail-provider-catalog";
import {
  applyStoragePresetSelection,
  DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES,
  parseHybridThresholdBytes,
  resolveStoragePreset,
  splitHybridThresholdBytes,
  STORAGE_PROVIDER_PRESET_MAP,
  syncStorageEndpointForRegionChange,
  type HybridThresholdUnit,
} from "@/extensions/storage/provider-catalog";
import { getMailStaticWarnings } from "@/features/settings/connection-input-validation";
import {
  formatFileSize,
  type LocalIconName,
  type Palette,
} from "@/features/file/model";
import { useLocale, useTranslations } from "@/i18n/react";
import type {
  MailAuthMethodOption,
  MailDiagnosticCheckId,
  MailDiagnosticsReport,
  MailDiagnosticStatus,
  MailSecurityMode,
  MailSettings,
  StorageMode,
  StorageSettings,
} from "@/lib/drive-api";
import { AuthField, AuthInput } from "./auth-form-primitives";
import { LocalIcon, ToolButton } from "./drive-primitives";
import {
  InlineConfigPanel,
  PolicyCheck,
  RadioRow,
  SettingStatusLine,
} from "./external-share-admin-primitives";

const mailDiagnosticCheckLabelKey: Record<MailDiagnosticCheckId, string> = {
  "transport-security": "admin.mailDiagCheckTransport",
  "provider-alignment": "admin.mailDiagCheckProvider",
  "envelope-alignment": "admin.mailDiagCheckEnvelope",
  "ehlo-fqdn": "admin.mailDiagCheckEhlo",
  "dns-mx": "admin.mailDiagCheckMx",
  "dns-spf": "admin.mailDiagCheckSpf",
  "dns-dmarc": "admin.mailDiagCheckDmarc",
  "dkim-advisory": "admin.mailDiagCheckDkim",
};

function getDiagnosticStatusMeta(
  status: MailDiagnosticStatus,
  palette: Palette,
): { bg: string; color: string; icon: LocalIconName; labelKey: string } {
  switch (status) {
    case "pass":
      return {
        bg: "color-mix(in srgb, var(--ui-success-text) 12%, transparent)",
        color: palette.successText ?? "var(--ui-success-text)",
        icon: "tick",
        labelKey: "admin.mailDiagStatusPass",
      };
    case "warn":
      return {
        bg: "color-mix(in srgb, var(--ui-warning-text, #b45309) 14%, transparent)",
        color: palette.warningText ?? "var(--ui-warning-text, #b45309)",
        icon: "exclamation",
        labelKey: "admin.mailDiagStatusWarn",
      };
    case "fail":
      return {
        bg: "color-mix(in srgb, var(--ui-danger-text) 12%, transparent)",
        color: palette.dangerText ?? "var(--ui-danger-text)",
        icon: "alert_circle",
        labelKey: "admin.mailDiagStatusFail",
      };
    case "info":
      return {
        bg: "color-mix(in srgb, var(--ui-accent-text) 12%, transparent)",
        color: palette.primaryText ?? "var(--ui-accent-text)",
        icon: "info",
        labelKey: "admin.mailDiagStatusInfo",
      };
    default:
      return {
        bg: "color-mix(in srgb, var(--ui-text-secondary) 12%, transparent)",
        color: palette.muted,
        icon: "clock",
        labelKey: "admin.mailDiagStatusUnavailable",
      };
  }
}

export function PlatformDeliverySection({
  clearPassword = false,
  mail,
  mailDiagnostics = null,
  mailDirty,
  mailFeedback = null,
  mailPassword,
  mailTestEmail,
  onClearPasswordChange,
  onDiagnose,
  onMailChange,
  onPasswordChange,
  onSave,
  onTest,
  onTestEmailChange,
  onVerify,
  palette,
  savingKey,
}: {
  clearPassword?: boolean;
  mail: MailSettings;
  mailDiagnostics?: MailDiagnosticsReport | null;
  mailDirty: boolean;
  mailFeedback?: {
    message: string;
    tone: "neutral" | "risk" | "secure";
  } | null;
  mailPassword: string;
  mailTestEmail: string;
  onClearPasswordChange?: (value: boolean) => void;
  onDiagnose?: () => void;
  onMailChange: (patch: Partial<MailSettings>) => void;
  onPasswordChange: (value: string) => void;
  onSave: () => void;
  onTest: () => void;
  onTestEmailChange: (value: string) => void;
  onVerify?: () => void;
  palette: Palette;
  savingKey: string | null;
}) {
  const t = useTranslations();
  const [portDraft, setPortDraft] = useState<string | null>(null);
  const displayedPort = portDraft ?? String(mail.port);
  const securityMode = resolveMailSecurityMode(mail);
  const activePreset = resolveMailPreset(mail);
  const presetSpec = MAIL_PROVIDER_PRESET_MAP[activePreset];
  const isPlaintextMode = securityMode === "none";
  const staticWarnings = getMailStaticWarnings({
    enabled: mail.enabled,
    fromEmail: mail.fromEmail,
    host: mail.host,
    port: mail.port,
    providerPreset: activePreset,
    secure: mail.secure,
    securityMode,
    username: mail.username,
  });
  const hasAdvancedValues = Boolean(
    mail.ehloDomain?.trim() ||
      mail.envelopeFrom?.trim() ||
      (mail.authMethod && mail.authMethod !== "auto"),
  );
  const derivedEhloPlaceholder =
    mail.envelopeFrom?.trim().split("@")[1] ||
    mail.fromEmail.trim().split("@")[1] ||
    "mail.example.com";
  const panelVars = {
    "--mail-panel-accent": palette.primary,
    "--mail-panel-border": palette.controlBorder,
    "--mail-panel-hairline": palette.hairline,
    "--mail-panel-ink": palette.ink,
    "--mail-panel-subtle": palette.subtle,
    "--mail-panel-surface": palette.surface2,
  } as CSSProperties;

  const handleSecurityModeChange = (nextMode: MailSecurityMode) => {
    const nextPort = syncPortForSecurityModeChange(mail.port, nextMode);
    setPortDraft(null);
    if (nextMode === "none") {
      onPasswordChange("");
      if (mail.passwordConfigured && onClearPasswordChange) {
        onClearPasswordChange(true);
      }
      onMailChange({
        securityMode: nextMode,
        secure: false,
        port: nextPort,
        username: "",
      });
      return;
    }
    if (clearPassword && onClearPasswordChange && mail.passwordConfigured) {
      onClearPasswordChange(false);
    }
    onMailChange({
      securityMode: nextMode,
      secure: nextMode === "tls",
      port: nextPort,
    });
  };

  return (
    <div id="mail" style={panelVars}>
      <SystemConfigBlock
        actions={
          <SystemBlockActions>
            {onVerify ? (
              <ToolButton
                showLabel
                disabled={!mail.enabled || !mail.host.trim()}
                disabledReason={t(
                  !mail.enabled
                    ? "admin.testMailEnableFirst"
                    : "admin.smtpHostRequired",
                )}
                isPending={savingKey === "mail-verify"}
                label={t("admin.verifyMailConnection")}
                palette={palette}
                onClick={onVerify}
                visual="surface"
              >
                <LocalIcon name="connection" size={17} />
              </ToolButton>
            ) : null}
            <ToolButton
              showLabel
              disabled={
                !mail.enabled || !(mailTestEmail || mail.fromEmail).trim()
              }
              disabledReason={t(
                !mail.enabled
                  ? "admin.testMailEnableFirst"
                  : "admin.testMailRecipientRequired",
              )}
              isPending={savingKey === "mail-test"}
              label={t("admin.testMail")}
              palette={palette}
              onClick={onTest}
              visual="surface"
            >
              <LocalIcon name="send" size={17} />
            </ToolButton>
            <ToolButton
              showLabel
              disabled={!mailDirty}
              isPending={savingKey === "mail"}
              label={t("admin.save")}
              palette={palette}
              onClick={onSave}
              visual="solid"
              tone="accent"
            >
              <LocalIcon name="tick" size={17} />
            </ToolButton>
          </SystemBlockActions>
        }
        description={t("settings.mailSettingsSubtitle")}
        icon="mail"
        id="mail-settings"
        palette={palette}
        title={t("admin.mailSettings")}
      >
        <PolicyCheck
          checked={mail.enabled}
          label={t("admin.smtpEnabled")}
          onToggle={() => onMailChange({ enabled: !mail.enabled })}
          palette={palette}
        />

        <MailPresetSelector
          disabled={!mail.enabled}
          onSelect={(preset) => {
            setPortDraft(null);
            onMailChange(applyMailPresetSelection(mail, preset));
          }}
          palette={palette}
          value={activePreset}
        />

        <div className="drive-system-control-grid">
          <AuthField label={t("admin.smtpHost")} palette={palette}>
            <AuthInput
              autoCapitalize="none"
              autoCorrect="off"
              palette={palette}
              placeholder={presetSpec.defaultHost || "smtp.example.com"}
              spellCheck={false}
              value={mail.host}
              onChange={(event) => onMailChange({ host: event.target.value })}
            />
          </AuthField>
          <AuthField label={t("admin.smtpPort")} palette={palette}>
            <AuthInput
              inputMode="numeric"
              palette={palette}
              value={displayedPort}
              onBlur={() => {
                if (portDraft === null) return;
                const parsed = Number(portDraft);
                if (
                  portDraft.trim() &&
                  Number.isSafeInteger(parsed) &&
                  parsed >= 1 &&
                  parsed <= 65535
                ) {
                  onMailChange({ port: parsed });
                }
                setPortDraft(null);
              }}
              onChange={(event) => {
                const digits = event.target.value.replace(/\D/g, "").slice(0, 5);
                setPortDraft(digits);
                const parsed = Number(digits);
                if (
                  digits &&
                  Number.isSafeInteger(parsed) &&
                  parsed >= 1 &&
                  parsed <= 65535
                ) {
                  onMailChange({ port: parsed });
                }
              }}
            />
          </AuthField>
          <AuthField label={t("admin.smtpSecurityMode")} palette={palette}>
            <AppSelect
              aria-label={t("admin.smtpSecurityMode")}
              options={[
                {
                  label: t("admin.smtpSecurityStarttls"),
                  value: "starttls",
                },
                {
                  label: t("admin.smtpSecurityTls"),
                  value: "tls",
                },
                {
                  label: t("admin.smtpSecurityNone"),
                  value: "none",
                },
              ]}
              palette={palette}
              value={securityMode}
              onChange={(event) =>
                handleSecurityModeChange(event.target.value as MailSecurityMode)
              }
            />
          </AuthField>
          <AuthField
            helperText={t(
              isPlaintextMode
                ? "admin.smtpPlaintextAuthDisabledHint"
                : "admin.smtpAuthOptionalHint",
            )}
            label={t("admin.smtpUsername")}
            palette={palette}
          >
            <AuthInput
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              disabled={isPlaintextMode}
              palette={palette}
              placeholder={
                presetSpec.usernamePlaceholderKey
                  ? t(presetSpec.usernamePlaceholderKey)
                  : presetSpec.fixedUsername ?? ""
              }
              spellCheck={false}
              value={isPlaintextMode ? "" : mail.username}
              onChange={(event) =>
                onMailChange({ username: event.target.value })
              }
            />
          </AuthField>
          <AuthField label={t("admin.smtpPassword")} palette={palette}>
            <AuthInput
              autoComplete="new-password"
              disabled={isPlaintextMode}
              palette={palette}
              placeholder={
                mail.passwordConfigured && !clearPassword
                  ? t("admin.secretConfigured")
                  : presetSpec.passwordPlaceholderKey
                    ? t(presetSpec.passwordPlaceholderKey)
                    : ""
              }
              type="password"
              value={isPlaintextMode ? "" : mailPassword}
              onChange={(event) => onPasswordChange(event.target.value)}
            />
          </AuthField>
          <AuthField label={t("admin.smtpFromName")} palette={palette}>
            <AuthInput
              palette={palette}
              value={mail.fromName}
              onChange={(event) =>
                onMailChange({ fromName: event.target.value })
              }
            />
          </AuthField>
          <AuthField label={t("admin.smtpFromEmail")} palette={palette}>
            <AuthInput
              autoCapitalize="none"
              autoCorrect="off"
              palette={palette}
              spellCheck={false}
              type="email"
              value={mail.fromEmail}
              onChange={(event) =>
                onMailChange({ fromEmail: event.target.value })
              }
            />
          </AuthField>
          <AuthField label={t("admin.smtpReplyTo")} palette={palette}>
            <AuthInput
              autoCapitalize="none"
              autoCorrect="off"
              palette={palette}
              spellCheck={false}
              type="email"
              value={mail.replyTo}
              onChange={(event) =>
                onMailChange({ replyTo: event.target.value })
              }
            />
          </AuthField>
          <AuthField label={t("admin.smtpTestEmail")} palette={palette}>
            <AuthInput
              autoCapitalize="none"
              autoCorrect="off"
              palette={palette}
              placeholder={mail.fromEmail || t("admin.smtpTestEmail")}
              spellCheck={false}
              type="email"
              value={mailTestEmail}
              onChange={(event) => onTestEmailChange(event.target.value)}
            />
          </AuthField>
        </div>

        {mail.passwordConfigured && onClearPasswordChange && !isPlaintextMode ? (
          <PolicyCheck
            checked={clearPassword}
            label={t("admin.clearSavedPassword")}
            onToggle={() => onClearPasswordChange(!clearPassword)}
            palette={palette}
          />
        ) : null}

        <details
          className="icedr-mail-advanced-details"
          open={hasAdvancedValues || undefined}
        >
          <summary className="icedr-mail-advanced-summary">
            <span>{t("admin.smtpAdvancedTitle")}</span>
            <span className="icedr-mail-advanced-subtitle">
              {t("admin.smtpAdvancedSummary")}
            </span>
          </summary>
          <div className="icedr-mail-advanced-body">
            <div className="drive-system-control-grid">
              <AuthField
                helperText={t("admin.smtpEhloDomainHint")}
                label={t("admin.smtpEhloDomain")}
                palette={palette}
              >
                <AuthInput
                  autoCapitalize="none"
                  autoCorrect="off"
                  palette={palette}
                  placeholder={derivedEhloPlaceholder}
                  spellCheck={false}
                  value={mail.ehloDomain ?? ""}
                  onChange={(event) =>
                    onMailChange({ ehloDomain: event.target.value })
                  }
                />
              </AuthField>
              <AuthField
                helperText={t("admin.smtpEnvelopeFromHint")}
                label={t("admin.smtpEnvelopeFrom")}
                palette={palette}
              >
                <AuthInput
                  autoCapitalize="none"
                  autoCorrect="off"
                  palette={palette}
                  placeholder={mail.fromEmail || "bounces@example.com"}
                  spellCheck={false}
                  type="email"
                  value={mail.envelopeFrom ?? ""}
                  onChange={(event) =>
                    onMailChange({ envelopeFrom: event.target.value })
                  }
                />
              </AuthField>
              <AuthField label={t("admin.smtpAuthMethod")} palette={palette}>
                <AppSelect
                  aria-label={t("admin.smtpAuthMethod")}
                  disabled={isPlaintextMode}
                  options={[
                    {
                      label: t("admin.smtpAuthMethodAuto"),
                      value: "auto",
                    },
                    { label: "PLAIN", value: "PLAIN" },
                    { label: "LOGIN", value: "LOGIN" },
                    { label: "CRAM-MD5", value: "CRAM-MD5" },
                  ]}
                  palette={palette}
                  value={mail.authMethod ?? "auto"}
                  onChange={(event) =>
                    onMailChange({
                      authMethod: event.target.value as MailAuthMethodOption,
                    })
                  }
                />
              </AuthField>
            </div>
          </div>
        </details>

        {staticWarnings.map((warningKey) => (
          <SettingStatusLine
            icon="exclamation"
            key={warningKey}
            palette={palette}
            tone="risk"
          >
            {t(warningKey)}
          </SettingStatusLine>
        ))}

        {mailFeedback ? (
          <div aria-live="polite" role="status">
            <SettingStatusLine
              icon={
                mailFeedback.tone === "secure"
                  ? "tick"
                  : mailFeedback.tone === "risk"
                    ? "alert_circle"
                    : "info"
              }
              palette={palette}
              tone={mailFeedback.tone}
            >
              {mailFeedback.message}
            </SettingStatusLine>
          </div>
        ) : null}

        <SettingStatusLine
          icon={mail.verifiedAt && !mailDirty ? "tick" : "exclamation"}
          palette={palette}
          tone={mail.verifiedAt && !mailDirty ? "secure" : "risk"}
        >
          {mailDirty
            ? t("admin.smtpDraftPendingSave")
            : mail.verifiedAt
              ? t("admin.smtpVerified")
              : t("admin.smtpNeedsTest")}
        </SettingStatusLine>

        {onDiagnose ? (
          <div className="icedr-mail-diagnostics-panel">
            <div className="icedr-mail-diagnostics-header">
              <span className="icedr-mail-diagnostics-title">
                {t("admin.mailDiagnosticsTitle")}
              </span>
              <ToolButton
                showLabel
                disabled={!mail.fromEmail.trim() && !mail.host.trim()}
                isPending={savingKey === "mail-diagnose"}
                label={t("admin.mailDiagnosticsAction")}
                palette={palette}
                onClick={onDiagnose}
                visual="surface"
              >
                <LocalIcon name="shield" size={16} />
              </ToolButton>
            </div>
            {mailDiagnostics ? (
              <ul
                aria-live="polite"
                className="icedr-mail-diagnostics-list"
                role="status"
              >
                {mailDiagnostics.checks.map((check) => {
                  const statusMeta = getDiagnosticStatusMeta(
                    check.status,
                    palette,
                  );
                  return (
                    <li
                      className="icedr-mail-diagnostics-item"
                      key={check.id}
                    >
                      <span
                        className="icedr-mail-diagnostics-badge"
                        style={{
                          background: statusMeta.bg,
                          color: statusMeta.color,
                        }}
                      >
                        <LocalIcon name={statusMeta.icon} size={12} />
                        <span>{t(statusMeta.labelKey)}</span>
                      </span>
                      <span className="icedr-mail-diagnostics-copy">
                        <span className="icedr-mail-diagnostics-label">
                          {t(mailDiagnosticCheckLabelKey[check.id])}
                        </span>
                        <span className="icedr-mail-diagnostics-summary">
                          {check.summary}
                        </span>
                        {check.record ? (
                          <code className="icedr-mail-diagnostics-record">
                            {check.record}
                          </code>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        ) : null}
      </SystemConfigBlock>
    </div>
  );
}

export function PlatformStorageSection({
  canTestStorage,
  clearSecret = false,
  onClearSecretChange,
  onDraftChange,
  onModeChange,
  onSave,
  onSecretChange,
  onTest,
  palette,
  savingKey,
  storageDirty,
  storageDraft,
  storageMode,
  storageSecret,
}: {
  canTestStorage: boolean;
  clearSecret?: boolean;
  onClearSecretChange?: (value: boolean) => void;
  onDraftChange: (patch: Partial<StorageSettings>) => void;
  onModeChange: (value: StorageMode) => void;
  onSave: () => void;
  onSecretChange: (value: string) => void;
  onTest: () => void;
  palette: Palette;
  savingKey: string | null;
  storageDirty: boolean;
  storageDraft: StorageSettings;
  storageMode: StorageMode;
  storageSecret: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const regionListId = useId();
  const activePreset = resolveStoragePreset(storageDraft);
  const presetSpec = STORAGE_PROVIDER_PRESET_MAP[activePreset];
  const usesObjectStorage = storageMode !== "local";
  const thresholdBytes =
    storageDraft.hybridObjectThresholdBytes ??
    DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES;
  const resolvedThreshold = splitHybridThresholdBytes(thresholdBytes);
  const [thresholdDraft, setThresholdDraft] = useState<{
    sourceBytes: number;
    unit: HybridThresholdUnit;
    value: string;
  } | null>(null);
  const activeThresholdDraft =
    thresholdDraft && thresholdDraft.sourceBytes === thresholdBytes
      ? thresholdDraft
      : {
          sourceBytes: thresholdBytes,
          unit: resolvedThreshold.unit,
          value: resolvedThreshold.value,
        };

  const commitThreshold = (value: string, unit: HybridThresholdUnit) => {
    const parsed = parseHybridThresholdBytes(value, unit);
    setThresholdDraft({
      sourceBytes: parsed ?? thresholdBytes,
      unit,
      value,
    });
    if (parsed !== null) {
      onDraftChange({ hybridObjectThresholdBytes: parsed });
    }
  };

  return (
    <div id="storage">
    <SystemConfigBlock
      actions={
        <SystemBlockActions>
          <ToolButton showLabel
            disabled={!canTestStorage}
            disabledReason={t("admin.testStorageEnableFirst")}
            isPending={savingKey === "storage-test"}
            label={t("admin.testObjectStorage")}
            palette={palette}
            onClick={onTest}
            visual="surface"
          >
            <LocalIcon name="connection" size={17} />
          </ToolButton>
          <ToolButton showLabel
            disabled={!storageDirty}
            isPending={savingKey === "storage-backend"}
            label={t("admin.save")}
            palette={palette}
            onClick={onSave}
            visual="solid"
           tone="accent">
            <LocalIcon name="tick" size={17} />
          </ToolButton>
        </SystemBlockActions>
      }
      description={t("settings.storageBackendSubtitle")}
      icon="storage"
      id="storage-backend"
      palette={palette}
      title={t("admin.fileStorage")}
    >
      <div className="drive-system-control-grid" role="radiogroup" aria-label={t("admin.fileStorage")}>
        <RadioRow
          active={storageMode === "object"}
          label={t("admin.objectFileStorage")}
          onClick={() => onModeChange("object")}
          palette={palette}
        />
        <RadioRow
          active={storageMode === "hybrid"}
          label={t("admin.hybridFileStorage")}
          onClick={() => onModeChange("hybrid")}
          palette={palette}
        />
        <RadioRow
          active={storageMode === "local"}
          label={t("admin.localFileStorage")}
          onClick={() => onModeChange("local")}
          palette={palette}
        />
      </div>
      <SettingStatusLine icon="info" palette={palette} tone="neutral">
        {storageMode === "object"
          ? t("admin.objectStorageHint")
          : storageMode === "hybrid"
            ? t("admin.hybridStorageHint", {
                path: storageDraft.localRoot || "data/local-files",
                threshold: formatFileSize(thresholdBytes, locale),
              })
            : t("admin.localStorageHint", {
                path: storageDraft.localRoot || "data/local-files",
              })}
      </SettingStatusLine>
      {usesObjectStorage ? (
        <InlineConfigPanel palette={palette}>
          {storageMode === "hybrid" ? (
            <div className="drive-system-control-grid">
              <AuthField
                helperText={t("admin.hybridThresholdHint")}
                label={t("admin.hybridObjectThreshold")}
                palette={palette}
              >
                <div style={{ display: "flex", gap: "8px" }}>
                  <AuthInput
                    inputMode="decimal"
                    palette={palette}
                    value={activeThresholdDraft.value}
                    onChange={(event) =>
                      commitThreshold(
                        event.target.value,
                        activeThresholdDraft.unit,
                      )
                    }
                  />
                  <AppSelect
                    aria-label={t("admin.hybridObjectThresholdUnit")}
                    onChange={(event) => {
                      const nextUnit = event.target.value as HybridThresholdUnit;
                      commitThreshold(activeThresholdDraft.value, nextUnit);
                    }}
                    options={[
                      { label: "KiB", value: "KiB" },
                      { label: "MiB", value: "MiB" },
                      { label: "GiB", value: "GiB" },
                    ]}
                    palette={palette}
                    style={{ flex: "0 0 96px" }}
                    value={activeThresholdDraft.unit}
                  />
                </div>
              </AuthField>
            </div>
          ) : null}

          <StoragePresetSelector
            onSelect={(nextPreset) =>
              onDraftChange(
                applyStoragePresetSelection(storageDraft, nextPreset),
              )
            }
            palette={palette}
            value={activePreset}
          />
          <SettingStatusLine icon="info" palette={palette} tone="neutral">
            {t(presetSpec.hintKey)}
          </SettingStatusLine>

          <div className="drive-system-control-grid">
            <AuthField label={t("admin.s3Endpoint")} palette={palette}>
              <AuthInput
                autoCapitalize="none"
                autoCorrect="off"
                palette={palette}
                placeholder={presetSpec.endpointPattern}
                spellCheck={false}
                type="url"
                value={storageDraft.endpoint}
                onChange={(event) =>
                  onDraftChange({ endpoint: event.target.value })
                }
              />
            </AuthField>
            <AuthField label={t("admin.s3Region")} palette={palette}>
              <>
                <AuthInput
                  autoCapitalize="none"
                  autoCorrect="off"
                  list={regionListId}
                  palette={palette}
                  placeholder={presetSpec.defaultRegion}
                  spellCheck={false}
                  value={storageDraft.region}
                  onChange={(event) =>
                    onDraftChange(
                      syncStorageEndpointForRegionChange(
                        storageDraft,
                        event.target.value,
                      ),
                    )
                  }
                />
                <datalist id={regionListId}>
                  {presetSpec.regionExamples.map((region) => (
                    <option key={region} value={region} />
                  ))}
                </datalist>
              </>
            </AuthField>
            <AuthField label={t("admin.s3Bucket")} palette={palette}>
              <AuthInput
                autoCapitalize="none"
                autoCorrect="off"
                palette={palette}
                placeholder={presetSpec.bucketPlaceholder}
                spellCheck={false}
                value={storageDraft.bucket}
                onChange={(event) =>
                  onDraftChange({ bucket: event.target.value })
                }
              />
            </AuthField>
            <AuthField label={t("admin.s3AccessKeyId")} palette={palette}>
              <AuthInput
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                palette={palette}
                spellCheck={false}
                value={storageDraft.accessKeyId}
                onChange={(event) =>
                  onDraftChange({ accessKeyId: event.target.value })
                }
              />
            </AuthField>
            <AuthField label={t("admin.s3SecretAccessKey")} palette={palette}>
              <AuthInput
                autoComplete="new-password"
                palette={palette}
                placeholder={
                  storageDraft.secretAccessKeyConfigured && !clearSecret
                    ? t("admin.secretConfigured")
                    : ""
                }
                type="password"
                value={storageSecret}
                onChange={(event) => onSecretChange(event.target.value)}
              />
            </AuthField>
            {storageDraft.secretAccessKeyConfigured && onClearSecretChange ? (
              <PolicyCheck
                checked={clearSecret}
                label={t("admin.clearSavedSecret")}
                onToggle={() => onClearSecretChange(!clearSecret)}
                palette={palette}
              />
            ) : null}
            <PolicyCheck
              checked={storageDraft.forcePathStyle}
              label={t("admin.s3ForcePathStyle")}
              onToggle={() =>
                onDraftChange({ forcePathStyle: !storageDraft.forcePathStyle })
              }
              palette={palette}
            />
          </div>
          <SettingStatusLine
            icon={
              storageDirty
                ? "info"
                : storageDraft.objectStorageConfigured
                  ? "tick"
                  : "exclamation"
            }
            palette={palette}
            tone={
              storageDirty
                ? "neutral"
                : storageDraft.objectStorageConfigured
                  ? "secure"
                  : "risk"
            }
          >
            {storageDirty
              ? t("admin.storageUnsavedChanges")
              : storageDraft.objectStorageConfigured
                ? t("admin.objectStorageConfigured")
                : t("admin.objectStorageMissing")}
          </SettingStatusLine>
          <SettingStatusLine icon="info" palette={palette} tone="neutral">
            {t("admin.storageSwitchWarning")}
          </SettingStatusLine>
        </InlineConfigPanel>
      ) : (
        <SettingStatusLine icon="info" palette={palette} tone="neutral">
          {t("admin.storageSwitchWarning")}
        </SettingStatusLine>
      )}
    </SystemConfigBlock>
    </div>
  );
}
