"use client";

import { useState } from "react";
import {
  SystemBlockActions,
  SystemConfigBlock,
} from "@/components/admin/system-config-block";
import type { Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import type { MailSettings, StorageSettings } from "@/lib/drive-api";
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
  onChoiceChange,
  onClearSecretChange,
  onDraftChange,
  onSave,
  onSecretChange,
  onTest,
  palette,
  savingKey,
  storageChoice,
  storageDirty,
  storageDraft,
  storageSecret,
}: {
  canTestStorage: boolean;
  clearSecret?: boolean;
  onChoiceChange: (value: boolean) => void;
  onClearSecretChange?: (value: boolean) => void;
  onDraftChange: (patch: Partial<StorageSettings>) => void;
  onSave: () => void;
  onSecretChange: (value: string) => void;
  onTest: () => void;
  palette: Palette;
  savingKey: string | null;
  storageChoice: boolean;
  storageDirty: boolean;
  storageDraft: StorageSettings;
  storageSecret: string;
}) {
  const t = useTranslations();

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
          active={storageChoice}
          label={t("admin.objectFileStorage")}
          onClick={() => onChoiceChange(true)}
          palette={palette}
        />
        <RadioRow
          active={!storageChoice}
          label={t("admin.localFileStorage")}
          onClick={() => onChoiceChange(false)}
          palette={palette}
        />
      </div>
      <SettingStatusLine icon="info" palette={palette} tone="neutral">
        {storageChoice
          ? t("admin.objectStorageHint")
          : t("admin.localStorageHint", {
              path: storageDraft.localRoot || "data/local-files",
            })}
      </SettingStatusLine>
      {storageChoice ? (
        <InlineConfigPanel palette={palette}>
          <div className="drive-system-control-grid">
            <AuthField label={t("admin.s3Endpoint")} palette={palette}>
              <AuthInput
                palette={palette}
                value={storageDraft.endpoint}
                onChange={(event) =>
                  onDraftChange({ endpoint: event.target.value })
                }
              />
            </AuthField>
            <AuthField label={t("admin.s3Region")} palette={palette}>
              <AuthInput
                palette={palette}
                value={storageDraft.region}
                onChange={(event) =>
                  onDraftChange({ region: event.target.value })
                }
              />
            </AuthField>
            <AuthField label={t("admin.s3Bucket")} palette={palette}>
              <AuthInput
                palette={palette}
                value={storageDraft.bucket}
                onChange={(event) =>
                  onDraftChange({ bucket: event.target.value })
                }
              />
            </AuthField>
            <AuthField label={t("admin.s3AccessKeyId")} palette={palette}>
              <AuthInput
                palette={palette}
                value={storageDraft.accessKeyId}
                onChange={(event) =>
                  onDraftChange({ accessKeyId: event.target.value })
                }
              />
            </AuthField>
            <AuthField label={t("admin.s3SecretAccessKey")} palette={palette}>
              <AuthInput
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
