"use client";

import { useId, useState } from "react";
import {
  SystemBlockActions,
  SystemConfigBlock,
} from "@/components/admin/system-config-block";
import { AppSelect } from "@/components/ui/app-select";
import { StoragePresetSelector } from "@/components/ui/storage-preset-selector";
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
import { formatFileSize, type Palette } from "@/features/file/model";
import { useLocale, useTranslations } from "@/i18n/react";
import type {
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

export function PlatformDeliverySection({
  clearPassword = false,
  mail,
  mailDirty,
  mailPassword,
  mailTestEmail,
  onClearPasswordChange,
  onMailChange,
  onPasswordChange,
  onSave,
  onTest,
  onTestEmailChange,
  palette,
  savingKey,
}: {
  clearPassword?: boolean;
  mail: MailSettings;
  mailDirty: boolean;
  mailPassword: string;
  mailTestEmail: string;
  onClearPasswordChange?: (value: boolean) => void;
  onMailChange: (patch: Partial<MailSettings>) => void;
  onPasswordChange: (value: string) => void;
  onSave: () => void;
  onTest: () => void;
  onTestEmailChange: (value: string) => void;
  palette: Palette;
  savingKey: string | null;
}) {
  const t = useTranslations();
  const [portDraft, setPortDraft] = useState<string | null>(null);
  const displayedPort = portDraft ?? String(mail.port);
  return (
    <div id="mail">
    <SystemConfigBlock
      actions={
        <SystemBlockActions>
          <ToolButton showLabel
            disabled={
              !mail.enabled || !(mailTestEmail || mail.fromEmail).trim()
            }
            disabledReason={t(!mail.enabled ? "admin.testMailEnableFirst" : "admin.testMailRecipientRequired")}
            isPending={savingKey === "mail-test"}
            label={t("admin.testMail")}
            palette={palette}
            onClick={onTest}
            visual="surface"
          >
            <LocalIcon name="send" size={17} />
          </ToolButton>
          <ToolButton showLabel
            disabled={!mailDirty}
            isPending={savingKey === "mail"}
            label={t("admin.save")}
            palette={palette}
            onClick={onSave}
            visual="solid"
           tone="accent">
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
      <div className="drive-system-control-grid">
        <AuthField label={t("admin.smtpHost")} palette={palette}>
          <AuthInput
            palette={palette}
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
        <AuthField label={t("admin.smtpUsername")} palette={palette}>
          <AuthInput
            palette={palette}
            value={mail.username}
            onChange={(event) => onMailChange({ username: event.target.value })}
          />
        </AuthField>
        <AuthField label={t("admin.smtpPassword")} palette={palette}>
          <AuthInput
            palette={palette}
            placeholder={
              mail.passwordConfigured && !clearPassword ? t("admin.secretConfigured") : ""
            }
            type="password"
            value={mailPassword}
            onChange={(event) => onPasswordChange(event.target.value)}
          />
        </AuthField>
        <AuthField label={t("admin.smtpFromName")} palette={palette}>
          <AuthInput
            palette={palette}
            value={mail.fromName}
            onChange={(event) => onMailChange({ fromName: event.target.value })}
          />
        </AuthField>
        <AuthField label={t("admin.smtpFromEmail")} palette={palette}>
          <AuthInput
            palette={palette}
            type="email"
            value={mail.fromEmail}
            onChange={(event) =>
              onMailChange({ fromEmail: event.target.value })
            }
          />
        </AuthField>
        <AuthField label={t("admin.smtpReplyTo")} palette={palette}>
          <AuthInput
            palette={palette}
            type="email"
            value={mail.replyTo}
            onChange={(event) => onMailChange({ replyTo: event.target.value })}
          />
        </AuthField>
        <AuthField label={t("admin.smtpTestEmail")} palette={palette}>
          <AuthInput
            palette={palette}
            placeholder={mail.fromEmail || t("admin.smtpTestEmail")}
            type="email"
            value={mailTestEmail}
            onChange={(event) => onTestEmailChange(event.target.value)}
          />
        </AuthField>
      </div>
      {mail.passwordConfigured && onClearPasswordChange ? (
        <PolicyCheck
          checked={clearPassword}
          label={t("admin.clearSavedPassword")}
          onToggle={() => onClearPasswordChange(!clearPassword)}
          palette={palette}
        />
      ) : null}
      <PolicyCheck
        checked={mail.secure}
        label={t("admin.smtpSecure")}
        onToggle={() => onMailChange({ secure: !mail.secure })}
        palette={palette}
      />
      <SettingStatusLine
        icon={mail.verifiedAt ? "tick" : "exclamation"}
        palette={palette}
        tone={mail.verifiedAt ? "secure" : "risk"}
      >
        {mail.verifiedAt ? t("admin.smtpVerified") : t("admin.smtpNeedsTest")}
      </SettingStatusLine>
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
