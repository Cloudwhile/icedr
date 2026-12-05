"use client";

import { useState } from "react";
import { ProviderConfigDialog } from "@/components/admin/provider-admin-kit";
import { AppAlert } from "@/components/ui/app-alert";
import { AppField } from "@/components/ui/app-field";
import { LocalIcon } from "@/components/ui/app-icon";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { StorageProviderMark } from "@/components/ui/storage-provider-mark";
import { ToolButton } from "@/components/ui/tool-button";
import {
  applyStoragePresetSelection,
  STORAGE_PROVIDER_PRESET_MAP,
  syncStorageEndpointForRegionChange,
} from "@/extensions/storage/provider-catalog";
import type { Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import type {
  CreateStoragePolicyInput,
  StoragePolicyItem,
  StoragePolicyProviderType,
  StoragePolicyTestResponse,
  StorageProviderPreset,
  TestStoragePolicyInput,
  UpdateStoragePolicyInput,
} from "@/lib/drive-api-types";
import {
  createQuotaDraftState,
  normalizeQuotaInput,
  parseQuotaBytes,
  quotaUnits,
  type QuotaUnit,
} from "@/views/drive/drive-system-settings-helpers";

import { STORAGE_PROVIDER_TEMPLATES } from "./storage-provider-templates";

export type StoragePolicyEditorMode = "create" | "edit";

export function StoragePolicyDialog({
  busy,
  errorText,
  initialPolicy,
  initialProviderType,
  mode,
  onClose,
  onSave,
  onTest,
  open,
  palette,
  testResult,
}: {
  busy: boolean;
  errorText: string | null;
  initialPolicy: StoragePolicyItem | null;
  initialProviderType?: StoragePolicyProviderType;
  mode: StoragePolicyEditorMode;
  onClose: () => void;
  onSave: (
    payload: CreateStoragePolicyInput | UpdateStoragePolicyInput,
    activateNow: boolean,
  ) => void;
  onTest: (payload: TestStoragePolicyInput) => void;
  open: boolean;
  palette: Palette;
  testResult: StoragePolicyTestResponse | null;
}) {
  const t = useTranslations();
  const initialQuotaDraft = initialPolicy
    ? createQuotaDraftState(initialPolicy.quotaBytes)
    : null;
  const [name, setName] = useState(() => initialPolicy?.name ?? "");
  const [providerType, setProviderType] = useState<StoragePolicyProviderType>(
    () => initialPolicy?.providerType ?? initialProviderType ?? "cloudflare-r2",
  );
  const [localSubpath, setLocalSubpath] = useState(
    () => initialPolicy?.localSubpath ?? "",
  );
  const [endpoint, setEndpoint] = useState(
    () => initialPolicy?.endpoint ?? "",
  );
  const [region, setRegion] = useState(
    () => initialPolicy?.region || (initialPolicy ? "us-east-1" : "auto"),
  );
  const [bucket, setBucket] = useState(() => initialPolicy?.bucket ?? "");
  const [accessKeyId, setAccessKeyId] = useState(
    () => initialPolicy?.accessKeyId ?? "",
  );
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [clearSecret, setClearSecret] = useState(false);
  const [forcePathStyle, setForcePathStyle] = useState(
    () => initialPolicy?.forcePathStyle ?? true,
  );
  const [isDefault, setIsDefault] = useState(
    () => initialPolicy?.isDefault ?? false,
  );
  const [quotaValue, setQuotaValue] = useState(
    () => initialQuotaDraft?.value ?? "",
  );
  const [quotaUnit, setQuotaUnit] = useState<QuotaUnit>(
    () => initialQuotaDraft?.unit ?? "GiB",
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const isBuiltInDefaultLocal = initialPolicy?.id === "sp_default_local";
  const activeOption =
    STORAGE_PROVIDER_TEMPLATES.find((item) => item.id === providerType) ??
    STORAGE_PROVIDER_TEMPLATES[0]!;
  const activeProviderName = t(activeOption.labelKey);

  const selectProvider = (next: StoragePolicyProviderType) => {
    if (isBuiltInDefaultLocal && next !== "local") return;
    setProviderType(next);
    setLocalError(null);
    if (next === "local") {
      setForcePathStyle(true);
      return;
    }
    const presetResult = applyStoragePresetSelection(
      {
        endpoint,
        forcePathStyle,
        region,
        storagePreset:
          providerType === "local"
            ? "custom"
            : (providerType as StorageProviderPreset),
      },
      next,
    );
    setEndpoint(presetResult.endpoint);
    setRegion(presetResult.region);
    setForcePathStyle(presetResult.forcePathStyle);
  };

  const handleRegionChange = (nextRegion: string) => {
    if (providerType === "local") {
      setRegion(nextRegion);
      return;
    }
    const synced = syncStorageEndpointForRegionChange(
      {
        endpoint,
        region,
        storagePreset: providerType,
      },
      nextRegion,
    );
    setRegion(synced.region);
    if (synced.endpoint !== undefined) {
      setEndpoint(synced.endpoint);
    }
  };

  const buildPayload = (activateNow: boolean) => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setLocalError(t("storagePolicies.validation.nameRequired"));
      return null;
    }
    const parsedQuota = parseQuotaBytes(quotaValue, quotaUnit);
    if (parsedQuota === undefined) {
      setLocalError(t("settings.quotaInvalid"));
      return null;
    }
    setLocalError(null);
    const base: CreateStoragePolicyInput & UpdateStoragePolicyInput = {
      name: trimmedName,
      providerType,
      enabled: activateNow
        ? true
        : mode === "edit"
          ? Boolean(initialPolicy?.enabled)
          : false,
      isDefault: activateNow
        ? isDefault
        : Boolean(initialPolicy?.isDefault && initialPolicy?.enabled),
      localSubpath: providerType === "local" ? localSubpath.trim() : "",
      endpoint: providerType === "local" ? "" : endpoint.trim(),
      region: providerType === "local" ? "us-east-1" : region.trim(),
      bucket: providerType === "local" ? "" : bucket.trim(),
      accessKeyId: providerType === "local" ? "" : accessKeyId.trim(),
      forcePathStyle: providerType === "local" ? true : forcePathStyle,
      quotaBytes: parsedQuota,
      ...(secretAccessKey.trim()
        ? { secretAccessKey: secretAccessKey.trim() }
        : clearSecret
          ? { clearSecretAccessKey: true }
          : {}),
    };
    return base;
  };

  const handleTest = () => {
    const parsedQuota = parseQuotaBytes(quotaValue, quotaUnit);
    onTest({
      ...(initialPolicy ? { policyId: initialPolicy.id } : {}),
      name: name.trim() || "Test",
      providerType,
      localSubpath: providerType === "local" ? localSubpath.trim() : "",
      endpoint: providerType === "local" ? "" : endpoint.trim(),
      region: providerType === "local" ? "us-east-1" : region.trim(),
      bucket: providerType === "local" ? "" : bucket.trim(),
      accessKeyId: providerType === "local" ? "" : accessKeyId.trim(),
      forcePathStyle: providerType === "local" ? true : forcePathStyle,
      quotaBytes: parsedQuota === undefined ? null : parsedQuota,
      ...(secretAccessKey.trim()
        ? { secretAccessKey: secretAccessKey.trim() }
        : clearSecret
          ? { clearSecretAccessKey: true }
          : {}),
    });
  };

  const activePresetSpec =
    providerType !== "local"
      ? STORAGE_PROVIDER_PRESET_MAP[providerType]
      : null;
  const displayedError = localError || errorText;
  const isAlreadyActive = mode === "edit" && Boolean(initialPolicy?.enabled);

  return (
    <ProviderConfigDialog
      activeMark={<StorageProviderMark provider={providerType} size="sm" />}
      activeMeta={t(activeOption.captionKey)}
      activeName={activeProviderName}
      busy={busy}
      closeLabel={t("actions.close")}
      errorText={displayedError}
      footerLeft={
        <ToolButton
          showLabel
          disabled={busy}
          label={t("actions.cancel")}
          onClick={onClose}
          palette={palette}
          size="md"
          visual="surface"
        />
      }
      footerRight={
        <>
          <ToolButton
            showLabel
            disabled={busy}
            isPending={busy}
            label={t("storagePolicies.testConnection")}
            onClick={handleTest}
            palette={palette}
            size="md"
            visual="surface"
          >
            <LocalIcon name="connection" size={15} />
          </ToolButton>
          {providerType !== "local" && !initialPolicy?.isDefault && !isAlreadyActive ? (
            <ToolButton
              showLabel
              disabled={busy}
              label={t("admin.oauthSaveDraft")}
              onClick={() => {
                const payload = buildPayload(false);
                if (payload) {
                  onSave({ ...payload, enabled: false, isDefault: false }, false);
                }
              }}
              palette={palette}
              size="md"
              visual="surface"
            >
              <LocalIcon name="save" size={15} />
            </ToolButton>
          ) : null}
          <ToolButton
            showLabel
            disabled={busy}
            isPending={busy}
            label={
              mode === "create"
                ? t("storagePolicies.saveAndEnable")
                : t("admin.oauthSaveChanges")
            }
            onClick={() => {
              const payload = buildPayload(
                mode === "create"
                  ? true
                  : Boolean(initialPolicy?.enabled || isDefault),
              );
              if (payload) onSave(payload, true);
            }}
            palette={palette}
            size="md"
            tone="accent"
            visual="solid"
          >
            <LocalIcon name={mode === "create" ? "power" : "tick"} size={15} />
          </ToolButton>
        </>
      }
      onClose={onClose}
      onSelectTemplate={
        mode === "create"
          ? (nextId) => selectProvider(nextId as StoragePolicyProviderType)
          : undefined
      }
      open={open}
      palette={palette}
      sectionTitle={t("admin.oauthBasicConfigFor", {
        provider: activeProviderName,
      })}
      selectedTemplateId={providerType}
      templateHeading={t("storagePolicies.providerLabel")}
      templates={
        mode === "create"
          ? STORAGE_PROVIDER_TEMPLATES.map((option) => ({
              caption: t(option.captionKey),
              disabled: isBuiltInDefaultLocal && option.id !== "local",
              id: option.id,
              label: t(option.labelKey),
              mark: <StorageProviderMark provider={option.id} size="md" />,
            }))
          : undefined
      }
      testFeedback={
        testResult ? (
          <AppAlert compact tone="success">
            {t("storagePolicies.testPassed", { target: testResult.target })}
          </AppAlert>
        ) : null
      }
      title={
        mode === "create"
          ? t("storagePolicies.addPolicy")
          : t("storagePolicies.editPolicy")
      }
    >
      <div className="icedr-provider-form-grid">
        <AppField
          label={t("storagePolicies.policyName")}
          palette={palette}
          required
        >
          <AppInput
            disabled={busy}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            palette={palette}
            placeholder={t("storagePolicies.policyNamePlaceholder")}
            value={name}
          />
        </AppField>

        <AppField
          label={t("settings.storagePolicyQuota")}
          palette={palette}
        >
          <div className="storage-policy-quota-row">
            <AppInput
              disabled={busy}
              inputMode="decimal"
              onChange={(event) =>
                setQuotaValue(normalizeQuotaInput(event.target.value))
              }
              palette={palette}
              placeholder={t("settings.unlimitedQuota")}
              value={quotaValue}
            />
            <AppSelect
              aria-label={t("settings.quotaUnit")}
              disabled={busy}
              onChange={(event) => setQuotaUnit(event.target.value as QuotaUnit)}
              options={quotaUnits.map((u) => ({
                label: t(u.key),
                value: u.value,
              }))}
              palette={palette}
              value={quotaUnit}
            />
          </div>
        </AppField>

        {providerType === "local" ? (
          <div className="icedr-provider-form-span">
            <AppField
              helperText={t("storagePolicies.localSubpathHint")}
              label={t("storagePolicies.localSubpath")}
              palette={palette}
            >
              <AppInput
                disabled={busy || isBuiltInDefaultLocal}
                maxLength={160}
                onChange={(event) => setLocalSubpath(event.target.value)}
                palette={palette}
                placeholder={
                  isBuiltInDefaultLocal
                    ? t("storagePolicies.localRootDefault")
                    : "ssd-tier/archive"
                }
                value={localSubpath}
              />
            </AppField>
          </div>
        ) : (
          <>
            <AppField label={t("admin.s3Endpoint")} palette={palette}>
              <AppInput
                autoCapitalize="none"
                autoCorrect="off"
                disabled={busy}
                onChange={(event) => setEndpoint(event.target.value)}
                palette={palette}
                placeholder={
                  activePresetSpec?.endpointPattern ?? "https://s3.example.com"
                }
                spellCheck={false}
                value={endpoint}
              />
            </AppField>

            <AppField label={t("admin.s3Region")} palette={palette}>
              <AppInput
                autoCapitalize="none"
                autoCorrect="off"
                disabled={busy}
                onChange={(event) => handleRegionChange(event.target.value)}
                palette={palette}
                placeholder={activePresetSpec?.defaultRegion ?? "us-east-1"}
                spellCheck={false}
                value={region}
              />
            </AppField>

            <AppField label={t("admin.s3Bucket")} palette={palette}>
              <AppInput
                autoCapitalize="none"
                autoCorrect="off"
                disabled={busy}
                onChange={(event) => setBucket(event.target.value)}
                palette={palette}
                placeholder={
                  activePresetSpec?.bucketPlaceholder ?? "icedr-drive"
                }
                spellCheck={false}
                value={bucket}
              />
            </AppField>

            <AppField label={t("admin.s3AccessKeyId")} palette={palette}>
              <AppInput
                autoCapitalize="none"
                autoCorrect="off"
                disabled={busy}
                onChange={(event) => setAccessKeyId(event.target.value)}
                palette={palette}
                spellCheck={false}
                value={accessKeyId}
              />
            </AppField>

            <div className="icedr-provider-form-span">
              <AppField label={t("admin.s3SecretAccessKey")} palette={palette}>
                <div className="drive-oauth-copy-field drive-oauth-secret-field">
                  <AppInput
                    autoCapitalize="none"
                    autoCorrect="off"
                    disabled={busy}
                    onChange={(event) => {
                      setSecretAccessKey(event.target.value);
                      if (event.target.value) setClearSecret(false);
                    }}
                    palette={palette}
                    placeholder={
                      initialPolicy?.secretAccessKeyConfigured && !clearSecret
                        ? t("admin.secretConfigured")
                        : ""
                    }
                    spellCheck={false}
                    type="password"
                    value={secretAccessKey}
                  />
                  {initialPolicy?.secretAccessKeyConfigured ? (
                    <ToolButton
                      showLabel
                      disabled={busy}
                      label={t("storagePolicies.clearSavedSecret")}
                      onClick={() => {
                        setSecretAccessKey("");
                        setClearSecret((prev) => !prev);
                      }}
                      palette={palette}
                      size="sm"
                      tone={clearSecret ? "danger" : "neutral"}
                      visual={clearSecret ? "soft" : "surface"}
                    >
                      <LocalIcon name="trash" size={15} />
                    </ToolButton>
                  ) : null}
                </div>
              </AppField>
            </div>

            <div className="storage-policy-check-row icedr-provider-form-span">
              <label className="icedr-provider-switch">
                <input
                  checked={forcePathStyle}
                  disabled={busy}
                  onChange={(event) => setForcePathStyle(event.target.checked)}
                  type="checkbox"
                />
                <span>{t("admin.s3ForcePathStyle")}</span>
              </label>
            </div>
          </>
        )}

        <div className="storage-policy-check-row icedr-provider-form-span">
          <label className="icedr-provider-switch">
            <input
              checked={isDefault}
              disabled={busy || Boolean(initialPolicy?.isDefault)}
              onChange={(event) => setIsDefault(event.target.checked)}
              type="checkbox"
            />
            <span>{t("storagePolicies.setAsGlobalDefault")}</span>
          </label>
        </div>
      </div>
    </ProviderConfigDialog>
  );
}
