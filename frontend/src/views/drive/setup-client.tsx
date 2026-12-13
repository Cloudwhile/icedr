"use client";

import { useRouter, useSearchParams } from "@/compat/navigation";
import { useLocale, useTranslations } from "@/i18n/react";
import { Suspense, useCallback, useId, useMemo, useRef, useState } from "react";
import { copyTextToClipboard } from "@/features/file/actions";
import {
  isValidEmailAddress,
  isValidPasswordLength,
  normalizeEmailAddress,
} from "@/features/auth/auth-input-validation";
import { resolveAuthNextTarget } from "@/features/auth/auth-navigation";
import { validatePasskeySettingsInput } from "@/features/auth/passkey-settings-validation";
import { validateOAuthDraft } from "@/extensions/oauth/provider-catalog";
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
  resolveStorageMode,
  resolveStoragePreset,
  splitHybridThresholdBytes,
  STORAGE_PROVIDER_PRESET_MAP,
  syncStorageEndpointForRegionChange,
  type HybridThresholdUnit,
} from "@/extensions/storage/provider-catalog";
import {
  getMailStaticWarnings,
  validateMailSettingsDraft,
  validateObjectStorageDraft,
} from "@/features/settings/connection-input-validation";
import { completeSetup, defaultPublicSiteSettings, getApiBaseUrl, getDriveApiErrorMessage, resolvePublicSiteName, setStoredAuthToken, testSetupMailSettings, toOAuthSettingsInput, updateSetupMailSettings, verifySetupDatabase, verifySetupMailSettings, type CompleteSetupInput, type DatabaseProfile, type MailSecurityMode, type MailSettings, type MailSettingsInput, type OAuthSettings, type PasskeySettings, type PublicSiteSettings, type StorageMode, type StorageSettingsInput, type VerifyDatabaseInput } from "@/lib/drive-api";
import { formatFileSize, type Palette, type ThemeMode } from "@/features/file/model";
import { AppSelect } from "@/components/ui/app-select";
import { MailPresetSelector } from "@/components/ui/mail-preset-selector";
import { StoragePresetSelector } from "@/components/ui/storage-preset-selector";
import { SetupAccessGate } from "@/components/setup/setup-access-gate";
import {
  buildLoginCallbackUrl,
  defaultSetupMailSettings,
  defaultSetupOAuth,
  defaultSetupPasskey,
  defaultSetupSharePolicy,
  defaultSetupStorage,
  emptyRemoteSetupDatabase,
  emptySetupDatabase,
  getCallbackBaseUrl,
  getCurrentSystemBaseUrl,
  icetowneBlogOAuthPreset,
} from "@/features/setup/setup-defaults";
import {
  type AuthorizedSetupStatus,
  useSetupAccess,
} from "@/features/setup/use-setup-access";
import { ActionButton } from "@/components/ui/action-button";
import { LocaleToggle } from "@/components/ui/locale-toggle";
import { AuthField, AuthInput, AuthStatusNotice, type AuthNoticeStatus } from "./auth-form-primitives";
import { LocalizedDriveShell, ThemeActions } from "./drive-shell";
import { LocalIcon, StatusPill, ToolButton } from "./drive-primitives";
import { AppTextarea } from "@/components/ui/app-input";
import { AppImage } from "@/components/ui/app-image";
import {
  SetupInfoTile as InfoTile,
  SetupSection,
  SetupSelectCard as SelectButton,
  SetupStepNavItem,
  SetupToggleRow as ToggleRow,
} from "@/components/ui/setup-flow-primitives";
const setupSteps = [{
  id: "database",
  key: "setup.database",
  icon: "database",
  summaryKey: "setup.databaseCard"
}, {
  id: "admin",
  key: "setup.admin",
  icon: "user_avatar",
  summaryKey: "setup.adminCard"
}, {
  id: "auth",
  key: "setup.auth",
  icon: "key",
  summaryKey: "setup.authCard"
}, {
  id: "mail",
  key: "setup.mail",
  icon: "mail",
  summaryKey: "setup.mailCard"
}, {
  id: "policy",
  key: "setup.policy",
  icon: "lock_keyhole",
  summaryKey: "setup.policyCard"
}, {
  id: "brand",
  key: "setup.brand",
  icon: "image",
  summaryKey: "setup.brandCard"
}, {
  id: "finish",
  key: "setup.finish",
  icon: "tick",
  summaryKey: "setup.finishCard"
}] as const;
type SetupStepId = (typeof setupSteps)[number]["id"];
type DatabaseSetupMode = DatabaseProfile["provider"];
export function SetupRoute() {
  return <Suspense fallback={<div aria-busy="true" style={{
    alignItems: "center",
    background: "var(--background)",
    color: "var(--muted)",
    display: "flex",
    fontSize: "var(--text-ui-xs)",
    justifyContent: "center",
    minHeight: "100dvh"
  }} />}>
      <LocalizedDriveShell>
        {shellState => <SetupPage {...shellState} />}
      </LocalizedDriveShell>
    </Suspense>;
}
function SetupPage({
  palette,
  setThemeMode,
  themeMode
}: {
  palette: Palette;
  setThemeMode: React.Dispatch<React.SetStateAction<ThemeMode>>;
  themeMode: ThemeMode;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const setupRegionListId = useId();
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = resolveAuthNextTarget(searchParams.get("next") || "/");
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<AuthNoticeStatus | null>(null);
  const [database, setDatabase] = useState<DatabaseProfile>(emptySetupDatabase);
  const [databaseMode, setDatabaseMode] = useState<DatabaseSetupMode>("sqlite");
  const [remoteDatabase, setRemoteDatabase] = useState(emptyRemoteSetupDatabase);
  const [remoteDatabasePortDraft, setRemoteDatabasePortDraft] = useState<string | null>(null);
  const [remoteDatabaseTouched, setRemoteDatabaseTouched] = useState(false);
  const [site, setSite] = useState<PublicSiteSettings>(defaultPublicSiteSettings);
  const [oauth, setOAuth] = useState<OAuthSettings>(defaultSetupOAuth);
  const [oauthSecret, setOAuthSecret] = useState("");
  const [mail, setMail] = useState<MailSettings>(defaultSetupMailSettings);
  const [mailPortDraft, setMailPortDraft] = useState<string | null>(null);
  const [mailPassword, setMailPassword] = useState("");
  const [mailTestEmail, setMailTestEmail] = useState("");
  const [mailTestEmailTouched, setMailTestEmailTouched] = useState(false);
  const [passkey, setPasskey] = useState<PasskeySettings>(defaultSetupPasskey);
  const [admin, setAdmin] = useState({
    displayName: "",
    email: "",
    password: ""
  });
  const localEnabled = true;
  const [localSignupEnabled, setLocalSignupEnabled] = useState(false);
  const [oauthEnabled, setOAuthEnabled] = useState(false);
  const [passkeyEnabled, setPasskeyEnabled] = useState(false);
  const [storageMode, setStorageMode] = useState<StorageMode>("local");
  const distributedStorageEnabled = storageMode !== "local";
  const [objectStorage, setObjectStorage] = useState(defaultSetupStorage);
  const [objectStorageSecret, setObjectStorageSecret] = useState("");
  const [hybridThresholdDraft, setHybridThresholdDraft] = useState<{
    sourceBytes: number;
    unit: HybridThresholdUnit;
    value: string;
  } | null>(null);
  const [sharePolicy, setSharePolicy] = useState(defaultSetupSharePolicy);
  const [domainText, setDomainText] = useState("");
  const [stepIndex, setStepIndex] = useState(0);
  const [touchedFields, setTouchedFields] = useState<Record<string, boolean>>({});
  const markFieldTouched = useCallback((field: string) => {
    setTouchedFields(current => current[field] ? current : { ...current, [field]: true });
  }, []);
  const currentSystemBaseUrl = useMemo(() => getCurrentSystemBaseUrl(), []);
  const defaultOAuthRedirectUri = useMemo(() => buildLoginCallbackUrl(currentSystemBaseUrl) || `${getApiBaseUrl()}/auth/oauth/callback`, [currentSystemBaseUrl]);
  const effectiveOAuthRedirectUri = oauth.redirectUri.trim() || defaultOAuthRedirectUri;
  const oauthCallbackBaseUrl = getCallbackBaseUrl(effectiveOAuthRedirectUri, currentSystemBaseUrl);
  const clearSensitiveSetupState = useCallback(() => {
    setRemoteDatabase(value => ({ ...value, password: "" }));
    setAdmin(value => ({ ...value, password: "" }));
    setOAuthSecret("");
    setMailPassword("");
    setObjectStorageSecret("");
    setTouchedFields({});
    setStatus(null);
  }, []);
  const hydrateSetupStatus = useCallback((setup: AuthorizedSetupStatus) => {
    setDatabase(setup.databaseProfile);
    setDatabaseMode(setup.databaseProfile.provider);
    setRemoteDatabase(value => ({
      ...value,
      host: setup.databaseProfile.provider === "postgresql" ? setup.databaseProfile.host : "",
      port: setup.databaseProfile.provider === "postgresql" ? setup.databaseProfile.port : 5432,
      dbName: setup.databaseProfile.provider === "postgresql" ? setup.databaseProfile.dbName : "",
      user: setup.databaseProfile.provider === "postgresql" ? setup.databaseProfile.user : "",
      password: "",
    }));
    setRemoteDatabaseTouched(false);
    setSite(setup.site);
    setOAuth(setup.oauth);
    setPasskey(setup.passkey);
    setMail(setup.mail);
    setOAuthEnabled(setup.oauth.enabled);
    const resolvedStorageMode = resolveStorageMode(setup.storage);
    setStorageMode(resolvedStorageMode);
    setObjectStorage({
      accessKeyId: setup.storage.accessKeyId,
      bucket: setup.storage.bucket,
      endpoint: setup.storage.endpoint,
      forcePathStyle: setup.storage.forcePathStyle,
      hybridObjectThresholdBytes:
        setup.storage.hybridObjectThresholdBytes ??
        DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES,
      objectStorageConfigured: setup.storage.objectStorageConfigured,
      region: setup.storage.region,
      secretAccessKeyConfigured: setup.storage.secretAccessKeyConfigured,
      storagePreset: resolveStoragePreset(setup.storage),
    });
    setHybridThresholdDraft(null);
    setOAuthSecret("");
    setMailPassword("");
    setObjectStorageSecret("");
    setTouchedFields({});
    setStatus(null);
  }, []);
  const navigateAfterSetup = useCallback(() => {
    router.replace(next);
  }, [next, router]);
  const setupAccess = useSetupAccess({
    onAccessCleared: clearSensitiveSetupState,
    onAuthorized: hydrateSetupStatus,
    onCompleted: navigateAfterSetup,
  });
  const logoPreview = site.authLogoDataUrl || "/logo.png";
  const adminComplete = Boolean(
    admin.displayName.trim() &&
    admin.displayName.trim().length <= 80 &&
    isValidEmailAddress(admin.email) &&
    isValidPasswordLength(admin.password),
  );
  const oauthValidation = validateOAuthDraft(
    { ...oauth, redirectUri: effectiveOAuthRedirectUri },
    oauthSecret,
  );
  const oauthReady = !oauthEnabled || oauthValidation.valid;
  const passkeyValidation = validatePasskeySettingsInput(passkey);
  const passkeyReady = !passkeyEnabled || passkeyValidation.valid;
  const authComplete = Boolean((localEnabled || oauthEnabled || passkeyEnabled) && oauthReady && passkeyReady);
  const brandComplete = Boolean(site.siteName.trim());
  const mailComplete = !mail.enabled || Boolean(mail.verifiedAt);
  const mailValidation = validateMailSettingsDraft(mail, mailPassword);
  const activeStoragePreset = resolveStoragePreset(objectStorage);
  const activeStoragePresetSpec =
    STORAGE_PROVIDER_PRESET_MAP[activeStoragePreset];
  const setupHybridThresholdBytes =
    objectStorage.hybridObjectThresholdBytes ??
    DEFAULT_HYBRID_OBJECT_THRESHOLD_BYTES;
  const resolvedSetupThreshold = splitHybridThresholdBytes(
    setupHybridThresholdBytes,
  );
  const activeSetupThresholdDraft =
    hybridThresholdDraft &&
    hybridThresholdDraft.sourceBytes === setupHybridThresholdBytes
      ? hybridThresholdDraft
      : {
          sourceBytes: setupHybridThresholdBytes,
          unit: resolvedSetupThreshold.unit,
          value: resolvedSetupThreshold.value,
        };
  const commitSetupThreshold = (value: string, unit: HybridThresholdUnit) => {
    const parsed = parseHybridThresholdBytes(value, unit);
    setHybridThresholdDraft({
      sourceBytes: parsed ?? setupHybridThresholdBytes,
      unit,
      value,
    });
    if (parsed !== null) {
      setObjectStorage((current) => ({
        ...current,
        hybridObjectThresholdBytes: parsed,
      }));
    }
  };
  const objectStorageValidation = validateObjectStorageDraft(
    { ...objectStorage, distributedStorageEnabled, storageMode },
    objectStorageSecret,
  );
  const objectStorageComplete = objectStorageValidation.valid;
  const remoteDatabaseDirty = Boolean(
    remoteDatabaseTouched &&
      (remoteDatabase.host.trim() ||
        remoteDatabase.dbName.trim() ||
        remoteDatabase.user.trim() ||
        remoteDatabase.password),
  );
  const remoteDatabaseReady = Boolean(remoteDatabase.host.trim() && remoteDatabase.dbName.trim() && remoteDatabase.user.trim());
  const remoteDatabaseSelected = databaseMode === "postgresql";
  const databaseComplete = database.provider === databaseMode && database.verified && !(remoteDatabaseSelected && remoteDatabaseDirty);
  const canComplete = databaseComplete && adminComplete && authComplete && mailComplete && objectStorageComplete && brandComplete;
  const canSelectLocalDatabase = database.provider !== "postgresql";
  const databaseSummary = useMemo(() => {
    if (databaseMode === "sqlite") return t("setup.databaseLocal");
    if (database.provider !== "postgresql") return [remoteDatabase.host, remoteDatabase.port, remoteDatabase.dbName, remoteDatabase.user].filter(Boolean).join(" / ");
    return [database.host, database.port, database.dbName, database.user].filter(Boolean).join(" / ");
  }, [database, databaseMode, remoteDatabase, t]);
  const databaseActionLabel = remoteDatabaseSelected
    ? databaseComplete && !remoteDatabaseDirty
      ? t("setup.verifyAgain")
      : t("setup.migrateDatabase")
    : databaseComplete
      ? t("setup.verifyAgain")
      : t("setup.verifyDatabase");
  const databasePasswordSummary = remoteDatabaseSelected
    ? remoteDatabase.password || database.passwordProvided
      ? t("setup.passwordProvided")
      : t("setup.passwordMissing")
    : t("setup.passwordLocal");
  const currentStep = setupSteps[stepIndex];
  const stepCompletion: Record<SetupStepId, boolean> = {
    database: databaseComplete,
    admin: adminComplete,
    auth: authComplete,
    mail: mailComplete,
    policy: objectStorageComplete,
    brand: brandComplete,
    finish: canComplete
  };
  const requiredSetupSteps = setupSteps.filter(step => step.id !== "finish");
  const completedRequiredSteps = requiredSetupSteps.filter(step => stepCompletion[step.id]).length;
  const currentStepReady = stepCompletion[currentStep.id];
  const isFinishStep = currentStep.id === "finish";
  const canContinue = isFinishStep ? canComplete : true;
  const canReachStep = (targetIndex: number) => {
    const targetStep = setupSteps[targetIndex];
    if (!targetStep) return false;
    if (targetStep.id === "finish") return canComplete || targetIndex <= stepIndex;
    return true;
  };
  const getStepStatusLabel = (step: (typeof setupSteps)[number], index: number) => {
    if (index === stepIndex) return t("setup.cardActive");
    return stepCompletion[step.id] ? t("setup.cardReady") : t("setup.cardPending");
  };
  const goBack = () => {
    if (busy) return;
    setStepIndex(value => Math.max(value - 1, 0));
  };
  const goNext = () => {
    if (!canContinue || busy) return;
    if (stepIndex === setupSteps.length - 1) {
      complete();
      return;
    }
    setStepIndex(value => Math.min(value + 1, setupSteps.length - 1));
  };
  const verifyDatabase = () => {
    if (busy) return;
    const setupToken = setupAccess.token;
    if (!setupToken) {
      setupAccess.clearAccess("expired");
      return;
    }
    if (remoteDatabaseSelected && !remoteDatabaseReady) {
      setStatus({
        tone: "error",
        message: t("setup.databasePostgresMissing")
      });
      return;
    }
    setBusy(true);
    setStatus(null);
    const input: VerifyDatabaseInput = remoteDatabaseSelected
      ? {
          provider: "postgresql",
          host: remoteDatabase.host.trim(),
          port: remoteDatabase.port,
          dbName: remoteDatabase.dbName.trim(),
          user: remoteDatabase.user.trim(),
          ...(remoteDatabase.password ? { password: remoteDatabase.password } : {}),
        }
      : {};
    void verifySetupDatabase(setupToken, input).then(profile => {
      setDatabase(profile);
      setDatabaseMode(profile.provider);
      setRemoteDatabase(value => ({
        ...value,
        password: ""
      }));
      setRemoteDatabaseTouched(false);
      setStatus({
        tone: "success",
        message: t("setup.databaseVerified")
      });
    }).catch(error => {
      if (setupAccess.handleOperationError(error)) return;
      setStatus({
        tone: "error",
        message: getDriveApiErrorMessage(error, t, { fallbackKey: "setup.databaseFailed", scope: "form" })
      });
    }).finally(() => setBusy(false));
  };
  const currentMailInput = (): MailSettingsInput => {
    if (!mail.enabled) return {
      enabled: false
    };
    const securityMode = resolveMailSecurityMode(mail);
    const providerPreset = resolveMailPreset(mail);
    const isPlaintext = securityMode === "none";
    return {
      enabled: true,
      providerPreset,
      host: mail.host,
      port: mail.port,
      securityMode,
      secure: securityMode === "tls",
      username: isPlaintext ? "" : mail.username,
      ...(isPlaintext
        ? { clearPassword: true }
        : mailPassword
          ? { password: mailPassword }
          : {}),
      authMethod: mail.authMethod ?? "auto",
      ehloDomain: mail.ehloDomain?.trim() || undefined,
      fromName: mail.fromName,
      fromEmail: mail.fromEmail,
      envelopeFrom: mail.envelopeFrom?.trim() || undefined,
      replyTo: mail.replyTo || undefined
    };
  };
  const currentStorageInput = (): StorageSettingsInput => {
    if (storageMode === "local") return {
      distributedStorageEnabled: false,
      storageMode: "local",
    };
    return {
      accessKeyId: objectStorage.accessKeyId.trim(),
      bucket: objectStorage.bucket.trim(),
      distributedStorageEnabled: true,
      storageMode,
      storagePreset: activeStoragePreset,
      hybridObjectThresholdBytes: setupHybridThresholdBytes,
      endpoint: objectStorage.endpoint.trim(),
      forcePathStyle: objectStorage.forcePathStyle,
      region: objectStorage.region.trim(),
      ...(objectStorageSecret.trim() ? {
        secretAccessKey: objectStorageSecret.trim()
      } : {})
    };
  };
  const verifyMail = () => {
    if (!mail.enabled || busy) return;
    const setupToken = setupAccess.token;
    if (!setupToken) {
      setupAccess.clearAccess("expired");
      return;
    }
    if (!mailValidation.valid) {
      setStatus({
        tone: "error",
        message: t(mailValidation.errorKey ?? "admin.saveFailed"),
      });
      return;
    }
    setBusy(true);
    setStatus(null);
    void verifySetupMailSettings(setupToken, currentMailInput()).then(() => {
      setStatus({
        tone: "success",
        message: t("setup.mailConnectionVerified")
      });
    }).catch(error => {
      if (setupAccess.handleOperationError(error)) return;
      setStatus({
        tone: "error",
        message: getDriveApiErrorMessage(error, t, { fallbackKey: "setup.mailFailed", scope: "form" })
      });
    }).finally(() => setBusy(false));
  };
  const testMail = () => {
    const recipientEmail = (mailTestEmail || admin.email).trim();
    if (!mail.enabled || busy) return;
    const setupToken = setupAccess.token;
    if (!setupToken) {
      setupAccess.clearAccess("expired");
      return;
    }
    if (!mailValidation.valid) {
      setStatus({
        tone: "error",
        message: t(mailValidation.errorKey ?? "admin.saveFailed"),
      });
      return;
    }
    if (!isValidEmailAddress(recipientEmail)) {
      setStatus({ tone: "error", message: t("auth.emailInvalid") });
      return;
    }
    setBusy(true);
    setStatus(null);
    const mailLocale: "en" | "zh" = locale === "zh" ? "zh" : "en";
    void updateSetupMailSettings(setupToken, currentMailInput()).then(settings => {
      setMail(settings);
      return testSetupMailSettings(setupToken, {
        recipientEmail,
        locale: mailLocale,
      });
    }).then(settings => {
      setMail(settings);
      setStatus({
        tone: "success",
        message: t("setup.mailVerified")
      });
    }).catch(error => {
      if (setupAccess.handleOperationError(error)) return;
      setStatus({
        tone: "error",
        message: getDriveApiErrorMessage(error, t, { fallbackKey: "setup.mailFailed", scope: "form" })
      });
    }).finally(() => setBusy(false));
  };
  const copyOAuthCallback = (value: string) => {
    const target = value.trim();
    if (!target) return;
    void copyTextToClipboard(target).then(() => {
      setStatus({
        tone: "success",
        message: t("setup.oauthRedirectCopied")
      });
    });
  };
  const applyIcetowneBlogOAuthPreset = () => {
    setOAuth(value => ({
      ...value,
      ...icetowneBlogOAuthPreset,
      providerKey: "icetowne-blog",
      displayName: "ICETOWNE BLOG",
      providerMode: "compatibility",
      redirectUri: buildLoginCallbackUrl(oauthCallbackBaseUrl)
    }));
    setOAuthEnabled(true);
  };
  const complete = () => {
    if (!canComplete || busy) return;
    const setupToken = setupAccess.token;
    if (!setupToken) {
      setupAccess.clearAccess("expired");
      return;
    }
    setBusy(true);
    setStatus(null);
    const allowedDomains = domainText.split(/[\n,]/).map(domain => domain.trim().replace(/^@/, "").toLowerCase()).filter(Boolean);
    const input: CompleteSetupInput = {
      admin: {
        ...admin,
        displayName: admin.displayName.trim(),
        email: normalizeEmailAddress(admin.email),
      },
      site,
      ...(oauthEnabled ? {
        oauth: toOAuthSettingsInput({
          ...oauth,
          enabled: true,
          redirectUri: effectiveOAuthRedirectUri,
          ...(oauthSecret ? {
            clientSecret: oauthSecret
          } : {})
        }),
      } : {}),
      ...(passkeyEnabled ? { passkey: passkeyValidation.normalized } : {}),
      mail: currentMailInput(),
      storage: currentStorageInput(),
      localEnabled,
      localSignupEnabled,
      oauthEnabled,
      passkeyEnabled,
      distributedStorageEnabled,
      storageMode,
      sharePolicy: {
        ...sharePolicy,
        allowedDomains,
        emailRule: allowedDomains.length > 0 ? "domains" : sharePolicy.emailRule
      }
    };
    void completeSetup(setupToken, input).then(response => {
      setupAccess.completeAccess();
      setStoredAuthToken(response.session.token);
      router.replace(next);
    }).catch(error => {
      if (setupAccess.handleOperationError(error)) return;
      setStatus({
        tone: "error",
        message: getDriveApiErrorMessage(error, t, { fallbackKey: "setup.completeFailed", scope: "form" })
      });
    }).finally(() => setBusy(false));
  };
  const pickLogo = () => logoInputRef.current?.click();
  const updateLogo = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setStatus({
        tone: "error",
        message: t("setup.logoTypeUnsupported")
      });
      return;
    }
    if (file.size > 256 * 1024) {
      setStatus({
        tone: "error",
        message: t("setup.logoTooLarge")
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const value = typeof reader.result === "string" ? reader.result : null;
      setSite(current => ({
        ...current,
        authLogoDataUrl: value
      }));
    };
    reader.readAsDataURL(file);
  };
  const authSummary = [localEnabled ? t("admin.localAuth") : "", oauthEnabled ? t("admin.oauthAuth") : "", passkeyEnabled ? t("admin.passkeyAuth") : ""].filter(Boolean).join(" / ") || "--";
  const mailSummary = !mail.enabled ? t("setup.mailDisabled") : mail.verifiedAt ? t("setup.mailVerified") : t("setup.testMail");
  const storageSummary =
    storageMode === "local"
      ? t("admin.localFileStorage")
      : objectStorageComplete
        ? storageMode === "hybrid"
          ? `${t("admin.hybridFileStorage")} · ${t(activeStoragePresetSpec.labelKey)} (${formatFileSize(setupHybridThresholdBytes, locale)})`
          : `${t("admin.objectFileStorage")} · ${t(activeStoragePresetSpec.labelKey)}`
        : t("admin.objectStorageMissing");

  const hasCustomLogo = Boolean(site.authLogoDataUrl);
  const adminDisplayNameInvalid = Boolean(touchedFields["admin.displayName"] && admin.displayName && (!admin.displayName.trim() || admin.displayName.trim().length > 80));
  const adminEmailInvalid = Boolean(touchedFields["admin.email"] && admin.email && !isValidEmailAddress(admin.email));
  const adminPasswordInvalid = Boolean(touchedFields["admin.password"] && admin.password && !isValidPasswordLength(admin.password));
  const passkeyRpNameInvalid = Boolean(touchedFields["passkey.rpName"] && passkeyValidation.errors.rpName);
  const passkeyRpIdInvalid = Boolean(touchedFields["passkey.rpId"] && passkeyValidation.errors.rpId);
  const passkeyOriginInvalid = Boolean(touchedFields["passkey.origin"] && passkeyValidation.errors.origin);

  return <div className="icedr-setup-page">
      <a className="icedr-skip-link" href="#main-content">
        {t("app.skipToMain")}
      </a>
      <header className="icedr-setup-topbar">
        <div className="icedr-setup-brand">
          <span className="icedr-setup-logo-frame" data-custom-logo={hasCustomLogo ? "true" : undefined}>
            <AppImage src={logoPreview} alt="" className="icedr-setup-logo" />
          </span>
          <div className="icedr-setup-brand-text">
            <strong className="icedr-truncate">{resolvePublicSiteName(site.siteName)}</strong>
            {setupAccess.phase === "authorized" ? (
              <h1 className="icedr-setup-page-title icedr-truncate">{t("setup.title")}</h1>
            ) : (
              <span className="icedr-truncate">{t("setup.title")}</span>
            )}
          </div>
        </div>
        <div className="icedr-setup-topbar-actions">
          {setupAccess.phase === "authorized" ? <ToolButton showLabel label={t("setup.accessLock")} onClick={() => setupAccess.clearAccess()} palette={palette} visual="surface">
              <LocalIcon name="lock" size={17} />
            </ToolButton> : null}
          <LocaleToggle palette={palette} />
          <ThemeActions palette={palette} setThemeMode={setThemeMode} themeMode={themeMode} />
        </div>
      </header>

      {setupAccess.phase === "authorized" ? <div className="icedr-setup-body">
        <aside className="icedr-setup-rail">
          <div className="icedr-setup-rail-head">
            <span>{t("setup.flowBoard")}</span>
            <strong>{completedRequiredSteps}/{requiredSetupSteps.length}</strong>
          </div>
          <div className="icedr-setup-rail-steps">
            {setupSteps.map((step, index) => <SetupStepNavItem key={step.id} active={index === stepIndex} completed={index !== stepIndex && stepCompletion[step.id]} disabled={!canReachStep(index) || busy} index={index} label={t(step.key)} onClick={() => {
            if (canReachStep(index) && !busy) setStepIndex(index);
          }} palette={palette} statusLabel={getStepStatusLabel(step, index)} step={step} />)}
          </div>
          <div className="icedr-setup-rail-summary">
            <InfoTile label={t("setup.database")} value={database.verified ? t("setup.databaseVerified") : t("setup.verifyDatabase")} palette={palette} tone={databaseComplete ? "secure" : "warning"} />
            <InfoTile label={t("setup.admin")} value={adminComplete ? admin.email : t("setup.cardPending")} palette={palette} tone={adminComplete ? "secure" : "neutral"} />
            <InfoTile label={t("setup.mail")} value={mailSummary} palette={palette} tone={mailComplete ? "secure" : "warning"} />
          </div>
        </aside>
        <main id="main-content" tabIndex={-1} className="icedr-setup-main-scroll">
          <div className="icedr-setup-main">
            {status ? <AuthStatusNotice palette={palette} status={status} /> : null}

            <div className="icedr-setup-mobile-steps icedr-hide-scrollbar">
              {setupSteps.map((step, index) => <SetupStepNavItem key={step.id} active={index === stepIndex} compact completed={index !== stepIndex && stepCompletion[step.id]} disabled={!canReachStep(index) || busy} index={index} label={t(step.key)} onClick={() => {
              if (canReachStep(index) && !busy) setStepIndex(index);
            }} palette={palette} step={step} />)}
            </div>

            <div className="icedr-setup-content-grid">
              <div className="icedr-setup-step-head">
                <div className="icedr-setup-step-kicker">
                  <span>{String(stepIndex + 1).padStart(2, "0")} / {String(setupSteps.length).padStart(2, "0")}</span>
                  <StatusPill palette={palette} tone={currentStepReady ? "secure" : "neutral"}>
                    {currentStepReady ? t("setup.cardReady") : t("setup.cardActive")}
                  </StatusPill>
                </div>
                <div className="icedr-setup-step-title-group">
                  <h2>{t(currentStep.key)}</h2>
                  <p>{t(currentStep.summaryKey)}</p>
                </div>
              </div>
            {currentStep.id === "database" ? <SetupSection icon="database" palette={palette} title={t("setup.database")}>
                <div className="icedr-setup-form-grid">
                  <SelectButton active={databaseMode === "sqlite"} disabled={!canSelectLocalDatabase || busy} label={t("setup.databaseLocalChoice")} onClick={() => {
                  setDatabaseMode("sqlite");
                  setRemoteDatabaseTouched(false);
                  setStatus(null);
                }} palette={palette} />
                  <SelectButton active={databaseMode === "postgresql"} disabled={busy} label={t("setup.databaseRemoteChoice")} onClick={() => {
                  setDatabaseMode("postgresql");
                  setStatus(null);
                }} palette={palette} />
                </div>
                <div className="icedr-setup-form-grid">
                  <InfoTile label={t("setup.databaseProvider")} value={databaseMode === "sqlite" ? t("setup.databaseLocal") : t("setup.databaseRemote")} palette={palette} tone={databaseMode === "sqlite" ? "neutral" : "secure"} />
                  <InfoTile label={t("setup.databaseProfile")} value={databaseSummary || "--"} palette={palette} />
                  <InfoTile label={t("setup.databasePassword")} value={databasePasswordSummary} palette={palette} />
                </div>
                {remoteDatabaseSelected ? <div className="icedr-setup-form-grid" data-columns="3">
                  <AuthField label={t("setup.databaseHost")} palette={palette}>
                    <AuthInput autoCapitalize="none" autoCorrect="off" spellCheck={false} palette={palette} value={remoteDatabase.host} onChange={event => {
                      setRemoteDatabaseTouched(true);
                      setRemoteDatabase(value => ({
                  ...value,
                  host: event.target.value
                }));
                    }} />
                  </AuthField>
                  <AuthField label={t("setup.databasePort")} palette={palette}>
                    <AuthInput autoCapitalize="none" autoCorrect="off" spellCheck={false} palette={palette} inputMode="numeric" value={remoteDatabasePortDraft ?? String(remoteDatabase.port)} onBlur={() => {
                      if (remoteDatabasePortDraft === null) return;
                      const parsed = Number(remoteDatabasePortDraft);
                      if (remoteDatabasePortDraft.trim() && Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 65535) {
                        setRemoteDatabase(value => ({ ...value, port: parsed }));
                      }
                      setRemoteDatabasePortDraft(null);
                    }} onChange={event => {
                      setRemoteDatabaseTouched(true);
                      const digits = event.target.value.replace(/\D/g, "").slice(0, 5);
                      setRemoteDatabasePortDraft(digits);
                      const parsed = Number(digits);
                      if (digits && Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 65535) {
                        setRemoteDatabase(value => ({ ...value, port: parsed }));
                      }
                    }} />
                  </AuthField>
                  <AuthField label={t("setup.databaseName")} palette={palette}>
                    <AuthInput autoCapitalize="none" autoCorrect="off" spellCheck={false} palette={palette} value={remoteDatabase.dbName} onChange={event => {
                      setRemoteDatabaseTouched(true);
                      setRemoteDatabase(value => ({
                  ...value,
                  dbName: event.target.value
                }));
                    }} />
                  </AuthField>
                  <AuthField label={t("setup.databaseUser")} palette={palette}>
                    <AuthInput autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} palette={palette} value={remoteDatabase.user} onChange={event => {
                      setRemoteDatabaseTouched(true);
                      setRemoteDatabase(value => ({
                  ...value,
                  user: event.target.value
                }));
                    }} />
                  </AuthField>
                  <AuthField label={t("setup.databaseRemotePassword")} palette={palette}>
                    <AuthInput autoComplete="new-password" palette={palette} type="password" value={remoteDatabase.password} onChange={event => {
                      setRemoteDatabaseTouched(true);
                      setRemoteDatabase(value => ({
                  ...value,
                  password: event.target.value
                }));
                    }} />
                  </AuthField>
                </div> : null}
                <div className="icedr-setup-section-actions">
                  <ActionButton icon={<LocalIcon name="tick" size={16} />} isPending={busy} disabled={busy || remoteDatabaseSelected && !remoteDatabaseReady} onClick={verifyDatabase} palette={palette} tone="surface">
                    {databaseActionLabel}
                  </ActionButton>
                </div>
              </SetupSection> : null}

            {currentStep.id === "admin" ? <SetupSection icon="user_avatar" palette={palette} title={t("setup.admin")}>
                <div className="icedr-setup-form-grid">
                  <AuthField errorText={adminDisplayNameInvalid ? t(admin.displayName.trim() ? "auth.displayNameTooLong" : "auth.displayNameRequired") : undefined} invalid={adminDisplayNameInvalid} label={t("auth.displayName")} palette={palette} required>
                    <AuthInput autoComplete="name" invalid={adminDisplayNameInvalid} maxLength={80} name="displayName" palette={palette} value={admin.displayName} onBlur={() => { if (admin.displayName) markFieldTouched("admin.displayName"); }} onChange={event => setAdmin(value => ({
                  ...value,
                  displayName: event.target.value
                }))} />
                  </AuthField>
                  <AuthField errorText={adminEmailInvalid ? t("auth.emailInvalid") : undefined} invalid={adminEmailInvalid} label={t("auth.email")} palette={palette} required>
                    <AuthInput autoCapitalize="none" autoComplete="email" autoCorrect="off" invalid={adminEmailInvalid} maxLength={254} name="email" palette={palette} spellCheck={false} type="email" value={admin.email} onBlur={() => { if (admin.email) markFieldTouched("admin.email"); }} onChange={event => setAdmin(value => ({
                  ...value,
                  email: event.target.value
                }))} />
                  </AuthField>
                </div>
                <AuthField errorText={adminPasswordInvalid ? t("auth.passwordLengthInvalid") : undefined} helperText={t("auth.passwordLengthInvalid")} invalid={adminPasswordInvalid} label={t("auth.password")} palette={palette} required>
                  <AuthInput autoComplete="new-password" invalid={adminPasswordInvalid} maxLength={128} name="password" palette={palette} type="password" value={admin.password} onBlur={() => { if (admin.password) markFieldTouched("admin.password"); }} onChange={event => setAdmin(value => ({
                ...value,
                password: event.target.value
              }))} />
                </AuthField>
              </SetupSection> : null}

            {currentStep.id === "auth" ? <SetupSection icon="key" palette={palette} title={t("setup.auth")}>
                <ToggleRow checked={localEnabled} disabled label={t("admin.localAuth")} palette={palette} />
                <ToggleRow checked={localSignupEnabled} label={t("admin.localSignupEnabled")} onToggle={() => setLocalSignupEnabled(value => !value)} palette={palette} />
                <ToggleRow checked={oauthEnabled} label={t("admin.oauthAuth")} onToggle={() => setOAuthEnabled(value => !value)} palette={palette} />
                {oauthEnabled ? <>
                  <div className="icedr-setup-section-actions">
                    <ActionButton icon={<LocalIcon name="import" size={16} />} onClick={applyIcetowneBlogOAuthPreset} palette={palette} tone="surface">
                      {t("setup.applyIcetowneBlogPreset")}
                    </ActionButton>
                  </div>
                  <div className="icedr-setup-form-grid">
                    <SelectButton active={oauth.providerProfile === "oidc"} label={t("setup.providerOidc")} onClick={() => setOAuth(value => ({
                ...value,
                providerKey: "oidc",
                displayName: "Custom OIDC",
                providerProfile: "oidc",
                providerMode: "standard"
              }))} palette={palette} />
                    <SelectButton active={oauth.providerProfile === "icetowne-blog"} label={t("setup.providerIcetowneBlog")} onClick={applyIcetowneBlogOAuthPreset} palette={palette} />
                  </div>
                  <StatusPill palette={palette} tone={oauth.providerMode === "compatibility" ? "warning" : "secure"} style={{
              alignSelf: "flex-start"
                }}>
                    {oauth.providerMode === "compatibility" ? t("setup.oauthCompatibilityMode") : t("setup.oauthStandardMode")}
                  </StatusPill>
                  <div className="icedr-setup-form-grid">
                    <AuthField label={t("setup.oauthIssuer")} palette={palette}>
                      <AuthInput autoCapitalize="none" autoCorrect="off" spellCheck={false} type="url" palette={palette} value={oauth.issuerUrl} onChange={event => setOAuth(value => ({
                  ...value,
                  issuerUrl: event.target.value
                }))} />
                    </AuthField>
                    <AuthField label={t("setup.oauthClientId")} palette={palette}>
                      <AuthInput autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} palette={palette} value={oauth.clientId} onChange={event => setOAuth(value => ({
                  ...value,
                  clientId: event.target.value
                }))} />
                    </AuthField>
                    <AuthField label={t("setup.oauthAudience")} palette={palette}>
                      <AuthInput autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} palette={palette} value={oauth.audience} onChange={event => setOAuth(value => ({
                  ...value,
                  audience: event.target.value
                }))} />
                    </AuthField>
                    <AuthField label={t("setup.oauthScopes")} palette={palette}>
                      <AuthInput autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} palette={palette} value={oauth.scopes} onChange={event => setOAuth(value => ({
                  ...value,
                  scopes: event.target.value
                }))} />
                    </AuthField>
                    <AuthField label={t("setup.systemBaseUrl")} palette={palette}>
                      <AuthInput autoCapitalize="none" autoCorrect="off" spellCheck={false} type="url" palette={palette} value={oauthCallbackBaseUrl} onChange={event => setOAuth(value => ({
                  ...value,
                  redirectUri: buildLoginCallbackUrl(event.target.value)
                }))} />
                    </AuthField>
                    <AuthField label={t("setup.oauthRedirectUri")} palette={palette}>
                      <div className="icedr-setup-inline-field">
                        <AuthInput autoCapitalize="none" autoCorrect="off" spellCheck={false} palette={palette} readOnly value={effectiveOAuthRedirectUri} style={{
                    flex: "1 1 auto",
                    minWidth: "0px"
                  }} />
                        <ToolButton showLabel size="sm" label={t("setup.copyOAuthRedirectUri")} palette={palette} onClick={() => copyOAuthCallback(effectiveOAuthRedirectUri)} visual="surface">
                          <LocalIcon name="copy" size={17} />
                        </ToolButton>
                      </div>
                    </AuthField>
                    <AuthField label={t("setup.oauthSecret")} palette={palette}>
                      <AuthInput autoComplete="new-password" palette={palette} type="password" value={oauthSecret} placeholder={oauth.clientSecretConfigured ? t("setup.secretConfigured") : ""} onChange={event => setOAuthSecret(event.target.value)} />
                    </AuthField>
                  </div>
                </> : null}
                <ToggleRow checked={passkeyEnabled} label={t("admin.passkeyAuth")} onToggle={() => setPasskeyEnabled(value => !value)} palette={palette} />
                {passkeyEnabled ? <div className="icedr-setup-form-grid" data-columns="3">
                    <AuthField errorText={passkeyRpNameInvalid && passkeyValidation.errors.rpName ? t(passkeyValidation.errors.rpName) : undefined} invalid={passkeyRpNameInvalid} label={t("setup.rpName")} palette={palette}>
                      <AuthInput invalid={passkeyRpNameInvalid} maxLength={80} palette={palette} value={passkey.rpName} onBlur={() => markFieldTouched("passkey.rpName")} onChange={event => setPasskey(value => ({
                  ...value,
                  rpName: event.target.value
                }))} />
                    </AuthField>
                    <AuthField errorText={passkeyRpIdInvalid && passkeyValidation.errors.rpId ? t(passkeyValidation.errors.rpId) : undefined} invalid={passkeyRpIdInvalid} label={t("setup.rpId")} palette={palette}>
                      <AuthInput autoCapitalize="none" autoCorrect="off" invalid={passkeyRpIdInvalid} maxLength={253} palette={palette} spellCheck={false} value={passkey.rpId} onBlur={() => markFieldTouched("passkey.rpId")} onChange={event => setPasskey(value => ({
                  ...value,
                  rpId: event.target.value
                }))} />
                    </AuthField>
                    <AuthField errorText={passkeyOriginInvalid && passkeyValidation.errors.origin ? t(passkeyValidation.errors.origin) : undefined} invalid={passkeyOriginInvalid} label={t("setup.origin")} palette={palette}>
                      <AuthInput autoCapitalize="none" autoCorrect="off" invalid={passkeyOriginInvalid} maxLength={2048} palette={palette} spellCheck={false} type="url" value={passkey.origin} onBlur={() => markFieldTouched("passkey.origin")} onChange={event => setPasskey(value => ({
                  ...value,
                  origin: event.target.value
                }))} />
                    </AuthField>
                  </div> : null}
              </SetupSection> : null}

            {currentStep.id === "mail" ? (() => {
              const setupMailSecurityMode = resolveMailSecurityMode(mail);
              const setupMailPreset = resolveMailPreset(mail);
              const setupMailPresetSpec = MAIL_PROVIDER_PRESET_MAP[setupMailPreset];
              const setupMailPlaintext = setupMailSecurityMode === "none";
              const setupMailWarnings = getMailStaticWarnings({
                enabled: mail.enabled,
                fromEmail: mail.fromEmail,
                host: mail.host,
                port: mail.port,
                providerPreset: setupMailPreset,
                secure: mail.secure,
                securityMode: setupMailSecurityMode,
                username: mail.username,
              });
              return <SetupSection icon="mail" palette={palette} title={t("setup.mail")}>
                <ToggleRow checked={mail.enabled} label={t("setup.smtpEnabled")} onToggle={() => setMail(value => ({
                  ...value,
                  enabled: !value.enabled,
                  verifiedAt: null
                }))} palette={palette} />
                {mail.enabled ? <>
                  <MailPresetSelector
                    onSelect={(preset) => {
                      setMailPortDraft(null);
                      setMail((value) => ({
                        ...value,
                        ...applyMailPresetSelection(value, preset),
                        verifiedAt: null,
                      }));
                    }}
                    palette={palette}
                    value={setupMailPreset}
                  />
                  <div className="icedr-setup-form-grid">
                    <AuthField label={t("setup.smtpHost")} palette={palette} required>
                      <AuthInput autoCapitalize="none" autoCorrect="off" spellCheck={false} palette={palette} placeholder={setupMailPresetSpec.defaultHost || "smtp.example.com"} value={mail.host} onChange={event => setMail(value => ({
                        ...value,
                        host: event.target.value,
                        verifiedAt: null
                      }))} />
                    </AuthField>
                    <AuthField label={t("setup.smtpPort")} palette={palette} required>
                      <AuthInput autoCapitalize="none" autoCorrect="off" spellCheck={false} palette={palette} inputMode="numeric" value={mailPortDraft ?? String(mail.port)} onBlur={() => {
                        if (mailPortDraft === null) return;
                        const parsed = Number(mailPortDraft);
                        if (mailPortDraft.trim() && Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 65535) {
                          setMail(value => ({ ...value, port: parsed, verifiedAt: null }));
                        }
                        setMailPortDraft(null);
                      }} onChange={event => {
                        const digits = event.target.value.replace(/\D/g, "").slice(0, 5);
                        setMailPortDraft(digits);
                        const parsed = Number(digits);
                        if (digits && Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 65535) {
                          setMail(value => ({ ...value, port: parsed, verifiedAt: null }));
                        }
                      }} />
                    </AuthField>
                    <AuthField label={t("admin.smtpSecurityMode")} palette={palette} required>
                      <AppSelect
                        aria-label={t("admin.smtpSecurityMode")}
                        options={[
                          { label: t("admin.smtpSecurityStarttls"), value: "starttls" },
                          { label: t("admin.smtpSecurityTls"), value: "tls" },
                          { label: t("admin.smtpSecurityNone"), value: "none" },
                        ]}
                        palette={palette}
                        value={setupMailSecurityMode}
                        onChange={(event) => {
                          const nextMode = event.target.value as MailSecurityMode;
                          const nextPort = syncPortForSecurityModeChange(mail.port, nextMode);
                          setMailPortDraft(null);
                          if (nextMode === "none") {
                            setMailPassword("");
                          }
                          setMail((value) => ({
                            ...value,
                            securityMode: nextMode,
                            secure: nextMode === "tls",
                            port: nextPort,
                            ...(nextMode === "none" ? { username: "" } : {}),
                            verifiedAt: null,
                          }));
                        }}
                      />
                    </AuthField>
                    <AuthField
                      helperText={t(setupMailPlaintext ? "admin.smtpPlaintextAuthDisabledHint" : "admin.smtpAuthOptionalHint")}
                      label={t("setup.smtpUsername")}
                      palette={palette}
                    >
                      <AuthInput autoCapitalize="none" autoComplete="off" autoCorrect="off" disabled={setupMailPlaintext} spellCheck={false} palette={palette} placeholder={setupMailPresetSpec.usernamePlaceholderKey ? t(setupMailPresetSpec.usernamePlaceholderKey) : setupMailPresetSpec.fixedUsername ?? ""} value={setupMailPlaintext ? "" : mail.username} onChange={event => setMail(value => ({
                        ...value,
                        username: event.target.value,
                        verifiedAt: null
                      }))} />
                    </AuthField>
                    <AuthField label={t("setup.smtpPassword")} palette={palette}>
                      <AuthInput autoComplete="new-password" disabled={setupMailPlaintext} palette={palette} type="password" value={setupMailPlaintext ? "" : mailPassword} placeholder={mail.passwordConfigured ? t("setup.secretConfigured") : setupMailPresetSpec.passwordPlaceholderKey ? t(setupMailPresetSpec.passwordPlaceholderKey) : ""} onChange={event => {
                        setMailPassword(event.target.value);
                        setMail(value => ({
                          ...value,
                          verifiedAt: null
                        }));
                      }} />
                    </AuthField>
                    <AuthField label={t("setup.smtpFromName")} palette={palette} required>
                      <AuthInput palette={palette} value={mail.fromName} onChange={event => setMail(value => ({
                        ...value,
                        fromName: event.target.value,
                        verifiedAt: null
                      }))} />
                    </AuthField>
                    <AuthField label={t("setup.smtpFromEmail")} palette={palette} required>
                      <AuthInput autoCapitalize="none" autoCorrect="off" spellCheck={false} palette={palette} type="email" value={mail.fromEmail} onChange={event => setMail(value => ({
                        ...value,
                        fromEmail: event.target.value,
                        verifiedAt: null
                      }))} />
                    </AuthField>
                    <AuthField label={t("setup.smtpReplyTo")} palette={palette}>
                      <AuthInput autoCapitalize="none" autoCorrect="off" spellCheck={false} palette={palette} type="email" value={mail.replyTo} onChange={event => setMail(value => ({
                        ...value,
                        replyTo: event.target.value,
                        verifiedAt: null
                      }))} />
                    </AuthField>
                    <AuthField label={t("setup.smtpTestEmail")} palette={palette} required>
                      <AuthInput autoCapitalize="none" autoCorrect="off" spellCheck={false} palette={palette} type="email" value={mailTestEmailTouched ? mailTestEmail : admin.email} onChange={event => {
                        setMailTestEmailTouched(true);
                        setMailTestEmail(event.target.value);
                      }} />
                    </AuthField>
                  </div>
                  {setupMailWarnings.map((warningKey) => (
                    <div key={warningKey} style={{ color: palette.dangerText ?? "var(--ui-danger-text)", fontSize: "12px", lineHeight: 1.5 }}>
                      {t(warningKey)}
                    </div>
                  ))}
                  <div className="icedr-setup-section-actions">
                    <ActionButton icon={<LocalIcon name="connection" size={16} />} isPending={busy} disabled={busy || !mail.host.trim()} onClick={verifyMail} palette={palette} tone="surface">
                      {t("setup.verifyMail")}
                    </ActionButton>
                    <ActionButton icon={<LocalIcon name="mail" size={16} />} isPending={busy} disabled={busy || !(mailTestEmail || admin.email).trim()} onClick={testMail} palette={palette} tone="surface">
                      {mail.verifiedAt ? t("setup.testMailAgain") : t("setup.testMail")}
                    </ActionButton>
                  </div>
                </> : null}
              </SetupSection>;
            })() : null}

            {currentStep.id === "policy" ? <SetupSection icon="lock_keyhole" palette={palette} title={t("setup.policy")}>
                <div className="icedr-setup-form-grid" data-columns="3" role="radiogroup" aria-label={t("admin.fileStorage")}>
                  <SelectButton active={storageMode === "local"} label={t("admin.localFileStorage")} onClick={() => setStorageMode("local")} palette={palette} />
                  <SelectButton active={storageMode === "object"} label={t("admin.objectFileStorage")} onClick={() => setStorageMode("object")} palette={palette} />
                  <SelectButton active={storageMode === "hybrid"} label={t("admin.hybridFileStorage")} onClick={() => setStorageMode("hybrid")} palette={palette} />
                </div>
                {distributedStorageEnabled ? <>
                  {storageMode === "hybrid" ? (
                    <div className="icedr-setup-form-grid">
                      <AuthField helperText={t("admin.hybridThresholdHint")} label={t("admin.hybridObjectThreshold")} palette={palette} required>
                        <div style={{ display: "flex", gap: "8px" }}>
                          <AuthInput
                            inputMode="decimal"
                            palette={palette}
                            value={activeSetupThresholdDraft.value}
                            onChange={(event) => commitSetupThreshold(event.target.value, activeSetupThresholdDraft.unit)}
                          />
                          <AppSelect
                            aria-label={t("admin.hybridObjectThresholdUnit")}
                            onChange={(event) => commitSetupThreshold(activeSetupThresholdDraft.value, event.target.value as HybridThresholdUnit)}
                            options={[
                              { label: "KiB", value: "KiB" },
                              { label: "MiB", value: "MiB" },
                              { label: "GiB", value: "GiB" },
                            ]}
                            palette={palette}
                            style={{ flex: "0 0 96px" }}
                            value={activeSetupThresholdDraft.unit}
                          />
                        </div>
                      </AuthField>
                    </div>
                  ) : null}
                  <StoragePresetSelector
                    onSelect={(nextPreset) =>
                      setObjectStorage((current) => ({
                        ...current,
                        ...applyStoragePresetSelection(current, nextPreset),
                      }))
                    }
                    palette={palette}
                    value={activeStoragePreset}
                  />
                  <InfoTile label={t(activeStoragePresetSpec.labelKey)} value={t(activeStoragePresetSpec.hintKey)} palette={palette} />
                  <div className="icedr-setup-form-grid" data-columns="3">
                    <AuthField label={t("admin.s3Endpoint")} palette={palette} required>
                      <AuthInput autoCapitalize="none" autoCorrect="off" placeholder={activeStoragePresetSpec.endpointPattern} spellCheck={false} type="url" palette={palette} value={objectStorage.endpoint} onChange={event => setObjectStorage(value => ({
                    ...value,
                    endpoint: event.target.value
                  }))} />
                    </AuthField>
                    <AuthField label={t("admin.s3Region")} palette={palette} required>
                      <>
                        <AuthInput autoCapitalize="none" autoCorrect="off" list={setupRegionListId} placeholder={activeStoragePresetSpec.defaultRegion} spellCheck={false} palette={palette} value={objectStorage.region} onChange={event => setObjectStorage(value => ({
                      ...value,
                      ...syncStorageEndpointForRegionChange(value, event.target.value)
                    }))} />
                        <datalist id={setupRegionListId}>
                          {activeStoragePresetSpec.regionExamples.map((region) => (
                            <option key={region} value={region} />
                          ))}
                        </datalist>
                      </>
                    </AuthField>
                    <AuthField label={t("admin.s3Bucket")} palette={palette} required>
                      <AuthInput autoCapitalize="none" autoCorrect="off" placeholder={activeStoragePresetSpec.bucketPlaceholder} spellCheck={false} palette={palette} value={objectStorage.bucket} onChange={event => setObjectStorage(value => ({
                    ...value,
                    bucket: event.target.value
                  }))} />
                    </AuthField>
                    <AuthField label={t("admin.s3AccessKeyId")} palette={palette} required>
                      <AuthInput autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} palette={palette} value={objectStorage.accessKeyId} onChange={event => setObjectStorage(value => ({
                    ...value,
                    accessKeyId: event.target.value
                  }))} />
                    </AuthField>
                    <AuthField label={t("admin.s3SecretAccessKey")} palette={palette} required>
                      <AuthInput autoComplete="new-password" palette={palette} type="password" value={objectStorageSecret} placeholder={objectStorage.secretAccessKeyConfigured ? t("admin.secretConfigured") : ""} onChange={event => setObjectStorageSecret(event.target.value)} />
                    </AuthField>
                    <ToggleRow checked={objectStorage.forcePathStyle} label={t("admin.s3ForcePathStyle")} onToggle={() => setObjectStorage(value => ({
                  ...value,
                  forcePathStyle: !value.forcePathStyle
                }))} palette={palette} />
                  </div>
                  <InfoTile label={t("admin.fileStorage")} value={storageSummary} palette={palette} tone={objectStorageComplete ? "secure" : "warning"} />
                </> : null}
                <div className="icedr-setup-form-grid">
                  <SelectButton active={sharePolicy.anonymousAccess === "blocked"} label={t("admin.blockAnonymous")} onClick={() => setSharePolicy(value => ({
                ...value,
                anonymousAccess: "blocked"
              }))} palette={palette} />
                  <SelectButton active={sharePolicy.anonymousAccess === "email-required"} label={t("admin.emailRequiredAnonymous")} onClick={() => setSharePolicy(value => ({
                ...value,
                anonymousAccess: "email-required"
              }))} palette={palette} />
                </div>
                <AuthField label={t("admin.specifiedDomains")} palette={palette}>
                  <AppTextarea autoCapitalize="none" autoCorrect="off" spellCheck={false} palette={palette} value={domainText} onChange={event => setDomainText(event.target.value)} style={{
                background: "var(--ui-control-surface)",
                borderColor: "var(--ui-control-border)",
                color: palette.ink,
                minHeight: "80px",
                borderRadius: "var(--radius-md)"
              }} />
                </AuthField>
              </SetupSection> : null}

            {currentStep.id === "brand" ? <SetupSection icon="image" palette={palette} title={t("setup.brand")}>
                <div className="icedr-setup-form-grid" data-columns="brand">
                  <div className="icedr-setup-brand-preview" data-custom-logo={hasCustomLogo ? "true" : undefined}>
                    <span className="icedr-setup-brand-preview-frame" data-custom-logo={hasCustomLogo ? "true" : undefined}>
                      <AppImage src={logoPreview} alt="" />
                    </span>
                  </div>
                  <div style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)"
              }}>
                    <AuthField label={t("setup.siteName")} palette={palette} required>
                      <AuthInput maxLength={80} palette={palette} value={site.siteName} onChange={event => setSite(value => ({
                    ...value,
                      siteName: event.target.value
                  }))} />
                    </AuthField>
                    <div className="icedr-setup-brand-actions">
                      <ToolButton showLabel label={t("setup.chooseLogo")} palette={palette} onClick={pickLogo} visual="surface">
                        <LocalIcon name="upload" size={17} />
                      </ToolButton>
                      <ToolButton showLabel label={t("setup.removeLogo")} palette={palette} onClick={() => setSite(value => ({
                    ...value,
                    authLogoDataUrl: null
                  }))} visual="surface">
                        <LocalIcon name="trash" size={17} />
                      </ToolButton>
                    </div>
                  </div>
                </div>
                <input ref={logoInputRef} type="file" accept="image/png,image/jpeg,image/webp" onChange={updateLogo} style={{
              display: "none"
            }} />
              </SetupSection> : null}

            {currentStep.id === "finish" ? <SetupSection icon="tick" palette={palette} title={t("setup.finish")}>
                <div className="icedr-setup-form-grid">
                  <InfoTile label={t("setup.database")} value={database.verified ? t("setup.databaseVerified") : t("setup.verifyDatabase")} palette={palette} />
                  <InfoTile label={t("setup.admin")} value={admin.email || "--"} palette={palette} />
                  <InfoTile label={t("setup.auth")} value={authSummary} palette={palette} />
                  <InfoTile label={t("setup.mail")} value={mailSummary} palette={palette} />
                  <InfoTile label={t("admin.fileStorage")} value={storageSummary} palette={palette} tone={objectStorageComplete ? "secure" : "warning"} />
                  <InfoTile label={t("setup.brand")} value={site.siteName || "--"} palette={palette} />
                </div>
              </SetupSection> : null}

            </div>

            <div className="icedr-setup-sticky-actions">
              <ToolButton showLabel label={t("setup.previous")} palette={palette} disabled={stepIndex === 0 || busy} onClick={goBack} visual="surface">
                <LocalIcon name="arrow_left" size={17} />
              </ToolButton>
              <div className="icedr-setup-primary-action">
                <ToolButton showLabel disabled={!canContinue || busy} isPending={busy} label={stepIndex === setupSteps.length - 1 ? t("setup.complete") : t("share.continue")} onClick={goNext} palette={palette} size="lg" tone="accent" visual="solid">
                  <LocalIcon name={stepIndex === setupSteps.length - 1 ? "tick" : "arrow_right"} size={18} />
                </ToolButton>
              </div>
            </div>
          </div>
        </main>
      </div> : <main id="main-content" className="icedr-setup-access-shell">
          <SetupAccessGate
            busy={setupAccess.busy}
            credential={setupAccess.credential}
            notice={setupAccess.notice}
            onAuthorize={setupAccess.authorize}
            onCredentialChange={setupAccess.setCredential}
            onRetry={setupAccess.retry}
            palette={palette}
            phase={setupAccess.phase}
          />
        </main>}
    </div>;
}
