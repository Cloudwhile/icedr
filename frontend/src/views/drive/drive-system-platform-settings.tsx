"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
} from "react";
import { UnsavedSettingsBanner } from "@/components/admin/unsaved-settings-banner";
import { AppImage } from "@/components/ui/app-image";
import {
  SettingsFact,
  SettingsField,
  SystemBlockActions,
  SystemConfigBlock,
} from "@/components/admin/system-config-block";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import {
  showAppToast,
  type AppToastTone,
} from "@/components/ui/app-toast-store";
import { useUnsavedChangesSection } from "@/components/admin/use-unsaved-changes-section";
import { notifySiteSettingsChanged } from "@/features/brand/sync-site-favicon";
import {
  getIntlLocale,
  type Locale,
  type Palette,
} from "@/features/file/model";
import { isValidEmailAddress } from "@/features/auth/auth-input-validation";
import { validatePasskeySettingsInput } from "@/features/auth/passkey-settings-validation";
import { validateMailSettingsDraft } from "@/features/settings/connection-input-validation";
import { useLocale, useTimeZone, useTranslations } from "@/i18n/react";
import {
  defaultPublicSiteSettings,
  diagnoseMailSettings,
  fetchAuthSettings,
  fetchMailSettings,
  fetchSiteSettings,
  fetchTranslationSettings,
  getDriveApiErrorMessage,
  testMailSettings,
  updateAdminAuthPolicy,
  updateMailSettings,
  updateSiteSettings,
  upsertTranslationBundle,
  verifyMailSettings,
  type AuthSettings,
  type MailDiagnosticsReport,
  type MailSettings,
  type MailSettingsInput,
  type PasskeySettings,
  type PublicSiteSettings,
  type StorageSettings,
  type TranslationBundle,
} from "@/lib/drive-api";
import {
  resolveMailPreset,
  resolveMailSecurityMode,
} from "@/extensions/mail/mail-provider-catalog";
import { AuthField, AuthInput } from "./auth-form-primitives";
import { LocalIcon, ToolButton } from "./drive-primitives";
import { PolicyCheck, SettingStatusLine } from "./external-share-admin-primitives";
import { PlatformDeliverySection } from "./drive-system-platform-sections";

const defaultAuthSettings: AuthSettings = {
  localEnabled: true,
  localSignupEnabled: false,
  oauthConfigured: false,
  oauthEnabled: false,
  passkeyConfigured: false,
  passkeyEnabled: false,
  minimumAuthenticationMethods: 1,
  updatedAt: new Date(0).toISOString(),
};

const defaultMailSettings: MailSettings = {
  authMethod: "auto",
  configured: false,
  ehloDomain: "",
  enabled: true,
  envelopeFrom: "",
  fromEmail: "",
  fromName: defaultPublicSiteSettings.siteName,
  host: "",
  passwordConfigured: false,
  port: 587,
  providerPreset: "custom",
  replyTo: "",
  secure: false,
  securityMode: "starttls",
  username: "",
  verifiedAt: null,
};

type DriveSystemPlatformSettingsProps = {
  onStorageSettingsUpdated?: (settings: StorageSettings) => void;
  palette: Palette;
  storageSettings?: StorageSettings;
};

type PlatformSettingsSection = "access" | "delivery" | "general";
type PasskeyFieldName = "origin" | "rpId" | "rpName";

const initialPasskeyTouched: Record<PasskeyFieldName, boolean> = {
  origin: false,
  rpId: false,
  rpName: false,
};

const platformSettingsSections: Array<{
  icon: ComponentProps<typeof LocalIcon>["name"];
  id: PlatformSettingsSection;
  labelKey: string;
}> = [
  { icon: "earth", id: "general", labelKey: "admin.platformGeneral" },
  { icon: "lock_keyhole", id: "access", labelKey: "admin.platformAccess" },
  { icon: "mail", id: "delivery", labelKey: "admin.platformDelivery" },
];

function settingChanged<T>(left: T, right: T) {
  return JSON.stringify(left) !== JSON.stringify(right);
}

function getAdminSaveFailedMessage(
  error: unknown,
  t: ReturnType<typeof useTranslations>,
) {
  return getDriveApiErrorMessage(error, t, {
    fallbackKey: "admin.saveFailed",
    scope: "form",
  });
}

function mailInputFromSettings(
  settings: MailSettings,
  password?: string,
  clearPassword?: boolean,
): MailSettingsInput {
  const securityMode = resolveMailSecurityMode(settings);
  const providerPreset = resolveMailPreset(settings);
  const isPlaintext = securityMode === "none";
  return {
    authMethod: settings.authMethod ?? "auto",
    ehloDomain: (settings.ehloDomain ?? "").trim(),
    enabled: settings.enabled,
    envelopeFrom: (settings.envelopeFrom ?? "").trim(),
    fromName: settings.fromName,
    host: settings.host,
    port: settings.port,
    providerPreset,
    secure: securityMode === "tls",
    securityMode,
    username: isPlaintext ? "" : settings.username,
    ...(isPlaintext
      ? { clearPassword: true }
      : password
        ? { password }
        : clearPassword
          ? { clearPassword: true }
          : {}),
    ...(settings.fromEmail.trim() ? { fromEmail: settings.fromEmail } : {}),
    replyTo: settings.replyTo.trim(),
  };
}

function resolvePlatformSectionFromHash(
  hash: string,
): PlatformSettingsSection | null {
  const normalized = hash.replace(/^#/, "").trim().toLowerCase();
  if (!normalized) return null;
  if (
    normalized === "mail" ||
    normalized === "mail-settings" ||
    normalized === "delivery"
  ) {
    return "delivery";
  }
  if (
    normalized === "access" ||
    normalized === "auth-methods" ||
    normalized === "passkey-settings"
  ) {
    return "access";
  }
  if (
    normalized === "general" ||
    normalized === "site-brand" ||
    normalized === "translation-bundles"
  ) {
    return "general";
  }
  return null;
}

export function DriveSystemPlatformSettings({
  palette,
}: DriveSystemPlatformSettingsProps) {
  const t = useTranslations();
  const locale = useLocale();
  const timeZone = useTimeZone();
  const unsavedBadgeId = useId();
  const siteNameId = useId();
  const minAuthMethodsId = useId();
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const translationInputRef = useRef<HTMLInputElement | null>(null);
  const [auth, setAuth] = useState<AuthSettings>(defaultAuthSettings);
  const [site, setSite] = useState<PublicSiteSettings>(
    defaultPublicSiteSettings,
  );
  const [passkey, setPasskey] = useState<PasskeySettings | null>(null);
  const [passkeyTouched, setPasskeyTouched] = useState(initialPasskeyTouched);
  const [passkeySubmitAttempted, setPasskeySubmitAttempted] = useState(false);
  const [mail, setMail] = useState<MailSettings>(defaultMailSettings);
  const [mailPassword, setMailPassword] = useState("");
  const [clearMailPassword, setClearMailPassword] = useState(false);
  const [mailTestEmail, setMailTestEmail] = useState("");
  const [mailDiagnostics, setMailDiagnostics] =
    useState<MailDiagnosticsReport | null>(null);
  const [mailFeedback, setMailFeedback] = useState<{
    message: string;
    tone: "neutral" | "risk" | "secure";
  } | null>(null);
  const [translations, setTranslations] = useState<TranslationBundle[]>([]);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<PlatformSettingsSection>(
    () =>
      (typeof window !== "undefined"
        ? resolvePlatformSectionFromHash(window.location.hash)
        : null) ?? "general",
  );
  const [savedSite, setSavedSite] = useState(site);
  const [savedAuth, setSavedAuth] = useState(auth);
  const [savedPasskey, setSavedPasskey] = useState<PasskeySettings | null>(
    passkey,
  );
  const [savedMail, setSavedMail] = useState(mail);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncHash = () => {
      const normalized = window.location.hash.replace(/^#/, "").trim().toLowerCase();
      if (normalized === "storage" || normalized === "storage-backend") {
        window.history.replaceState(null, "", "/admin/system/storage");
        window.dispatchEvent(new PopStateEvent("popstate"));
        return;
      }
      const targetSection = resolvePlatformSectionFromHash(window.location.hash);
      if (targetSection) {
        setActiveSection(targetSection);
        const anchorId = window.location.hash.replace(/^#/, "").trim();
        if (anchorId) {
          window.requestAnimationFrame(() => {
            document.getElementById(anchorId)?.scrollIntoView?.({ block: "start" });
          });
        }
      }
    };
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, []);

  const showToast = useCallback(
    (message: string, tone: AppToastTone) => {
      showAppToast({ title: message, tone });
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    void Promise.allSettled([
      fetchAuthSettings(),
      fetchSiteSettings(),
      fetchMailSettings(),
      fetchTranslationSettings(),
    ]).then(([authResult, siteResult, mailResult, translationResult]) => {
      if (cancelled) return;
      if (authResult.status === "fulfilled") {
        setAuth(authResult.value);
        setSavedAuth(authResult.value);
      }
      if (siteResult.status === "fulfilled") {
        setSite(siteResult.value.site);
        setSavedSite(siteResult.value.site);
        setPasskey(siteResult.value.passkey);
        setSavedPasskey(siteResult.value.passkey);
      }
      if (mailResult.status === "fulfilled") {
        setMail(mailResult.value);
        setSavedMail(mailResult.value);
      }
      if (translationResult.status === "fulfilled") {
        setTranslations(translationResult.value.bundles);
      }
      if (
        [authResult, siteResult, mailResult, translationResult].some(
          (result) => result.status === "rejected",
        )
      ) {
        showToast(t("admin.loadFailed"), "error");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [showToast, t]);

  const siteDirty = settingChanged(savedSite, site);
  const authDirty = settingChanged(savedAuth, auth);
  const passkeyDirty = Boolean(
    passkey && savedPasskey && settingChanged(savedPasskey, passkey),
  );
  const passkeyValidation = passkey
    ? validatePasskeySettingsInput(passkey)
    : null;
  const mailDirty =
    settingChanged(
      mailInputFromSettings(savedMail),
      mailInputFromSettings(mail),
    ) ||
    mailPassword.length > 0 ||
    clearMailPassword;
  const mailValidation = validateMailSettingsDraft(
    { ...mail, clearPassword: clearMailPassword },
    mailPassword,
  );
  const dirtySections: Record<PlatformSettingsSection, boolean> = {
    access: authDirty || passkeyDirty,
    delivery: mailDirty,
    general: siteDirty,
  };
  const hasUnsavedChanges = Object.values(dirtySections).some(Boolean);

  const showPasskeyFieldError = (field: PasskeyFieldName) =>
    Boolean(passkeyValidation?.errors[field]) &&
    (passkeySubmitAttempted || passkeyTouched[field]);

  const handlePasskeyBlur = (field: PasskeyFieldName) => {
    const currentValue = passkey?.[field] ?? "";
    const savedValue = savedPasskey?.[field] ?? "";
    if (currentValue !== savedValue || Boolean(currentValue.trim())) {
      setPasskeyTouched((current) => ({ ...current, [field]: true }));
    }
  };

  const saveSite = useCallback(async () => {
    setSavingKey("site");
    try {
      const next = await updateSiteSettings(site);
      setSite(next);
      setSavedSite(next);
      notifySiteSettingsChanged(next);
      showToast(t("admin.saved"), "success");
    } catch (error) {
      showToast(getAdminSaveFailedMessage(error, t), "error");
      throw error;
    } finally {
      setSavingKey(null);
    }
  }, [showToast, site, t]);

  const pickLogo = () => logoInputRef.current?.click();
  const updateLogo = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 256 * 1024) {
      showToast(t("setup.logoTooLarge"), "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const value = typeof reader.result === "string" ? reader.result : null;
      setSite((current) => ({ ...current, authLogoDataUrl: value }));
    };
    reader.readAsDataURL(file);
  };

  const uploadTranslationBundle = () => translationInputRef.current?.click();
  const updateTranslationBundle = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const match = file.name.match(/^([a-z]{2,3}_[A-Z0-9]{2,8})\.tsln$/);
    if (!match) {
      showToast(t("admin.translationFileInvalid"), "error");
      return;
    }
    if (file.size > 1024 * 1024) {
      showToast(t("admin.translationFileTooLarge"), "error");
      return;
    }
    setSavingKey("translation");
    void file
      .text()
      .then((content) => upsertTranslationBundle({ code: match[1], content }))
      .then((bundle) => {
        setTranslations((current) =>
          [bundle, ...current.filter((item) => item.code !== bundle.code)].sort(
            (left, right) => left.code.localeCompare(right.code),
          ),
        );
        showToast(t("admin.translationUploaded"), "success");
      })
      .catch((error) => showToast(getAdminSaveFailedMessage(error, t), "error"))
      .finally(() => setSavingKey(null));
  };

  const refreshAuthoritativeAuthPolicy = useCallback(async () => {
    const [authResult, siteResult] = await Promise.allSettled([
      fetchAuthSettings(),
      fetchSiteSettings(),
    ]);
    if (authResult.status === "fulfilled") {
      setSavedAuth(authResult.value);
    }
    if (siteResult.status === "fulfilled") {
      setSavedPasskey(siteResult.value.passkey);
    }
  }, []);

  const saveAuthPolicy = useCallback(async () => {
    if (!auth.localEnabled && !auth.oauthEnabled && !auth.passkeyEnabled) {
      const message = t("admin.authMethodRequired");
      showToast(message, "error");
      throw new Error(message);
    }
    if (auth.oauthEnabled && !auth.oauthConfigured) {
      const message = t("admin.oauthConfigRequired");
      showToast(message, "error");
      throw new Error(message);
    }
    const passkeyDraftReady = Boolean(passkeyValidation?.valid);
    if (
      auth.passkeyEnabled &&
      !auth.passkeyConfigured &&
      !passkeyDraftReady
    ) {
      setPasskeySubmitAttempted(true);
      const message = t("admin.passkeyConfigRequired");
      showToast(message, "error");
      throw new Error(message);
    }
    if (passkey && passkeyDirty && !passkeyValidation?.valid) {
      setPasskeySubmitAttempted(true);
      const message = t(
        passkeyValidation?.firstError ?? "admin.passkeyConfigRequired",
      );
      showToast(message, "error");
      throw new Error(message);
    }
    setSavingKey("auth");
    try {
      const next = await updateAdminAuthPolicy({
        auth: {
          localEnabled: auth.localEnabled,
          localSignupEnabled: Boolean(auth.localSignupEnabled),
          oauthEnabled: auth.oauthEnabled,
          passkeyEnabled: auth.passkeyEnabled,
          minimumAuthenticationMethods: auth.minimumAuthenticationMethods,
        },
        ...(passkey &&
        passkeyDraftReady &&
        (passkeyDirty || (auth.passkeyEnabled && !auth.passkeyConfigured))
          ? { passkey: passkeyValidation?.normalized ?? passkey }
          : {}),
      });
      setAuth(next.auth);
      setSavedAuth(next.auth);
      setPasskey(next.passkey);
      setSavedPasskey(next.passkey);
      setPasskeyTouched(initialPasskeyTouched);
      setPasskeySubmitAttempted(false);
      showToast(t("admin.saved"), "success");
    } catch (error) {
      await refreshAuthoritativeAuthPolicy();
      showToast(getAdminSaveFailedMessage(error, t), "error");
      throw error;
    } finally {
      setSavingKey(null);
    }
  }, [
    auth,
    passkey,
    passkeyDirty,
    passkeyValidation,
    refreshAuthoritativeAuthPolicy,
    showToast,
    t,
  ]);

  const saveMail = useCallback(async () => {
    if (!mailValidation.valid) {
      const message = t(mailValidation.errorKey ?? "admin.saveFailed");
      showToast(message, "error");
      throw new Error(message);
    }
    setSavingKey("mail");
    try {
      const next = await updateMailSettings(
        mailInputFromSettings(
          mail,
          mailPassword.length > 0 ? mailPassword : undefined,
          clearMailPassword,
        ),
      );
      setMail(next);
      setSavedMail(next);
      setMailPassword("");
      setClearMailPassword(false);
      setMailFeedback(null);
      showToast(t("admin.saved"), "success");
    } catch (error) {
      showToast(getAdminSaveFailedMessage(error, t), "error");
      throw error;
    } finally {
      setSavingKey(null);
    }
  }, [clearMailPassword, mail, mailPassword, mailValidation, showToast, t]);

  const currentMailDraftInput = () =>
    mailInputFromSettings(
      mail,
      mailPassword.length > 0 ? mailPassword : undefined,
      clearMailPassword,
    );

  const mailLocale: "en" | "zh" = locale === "zh" ? "zh" : "en";

  const runMailVerify = () => {
    if (!mailValidation.valid) {
      const message = t(mailValidation.errorKey ?? "admin.saveFailed");
      setMailFeedback({ message, tone: "risk" });
      showToast(message, "error");
      return;
    }
    setSavingKey("mail-verify");
    setMailFeedback(null);
    void verifyMailSettings(mailDirty ? currentMailDraftInput() : undefined)
      .then((result) => {
        const message = t(
          result.isDraft
            ? "admin.mailVerifyDraftPassed"
            : "admin.mailVerifyPassed",
          { latencyMs: String(result.latencyMs) },
        );
        setMailFeedback({ message, tone: "secure" });
        showToast(message, "success");
      })
      .catch((error) => {
        const message = getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.mailVerifyFailed",
          scope: "form",
        });
        setMailFeedback({ message, tone: "risk" });
        showToast(message, "error");
      })
      .finally(() => setSavingKey(null));
  };

  const runMailTest = () => {
    const recipientEmail = (mailTestEmail || mail.fromEmail).trim();
    if (!mailValidation.valid) {
      const message = t(mailValidation.errorKey ?? "admin.saveFailed");
      setMailFeedback({ message, tone: "risk" });
      showToast(message, "error");
      return;
    }
    if (!isValidEmailAddress(recipientEmail)) {
      const message = t("auth.emailInvalid");
      setMailFeedback({ message, tone: "risk" });
      showToast(message, "error");
      return;
    }
    setSavingKey("mail-test");
    setMailFeedback(null);
    void testMailSettings({
      recipientEmail,
      locale: mailLocale,
      ...(mailDirty ? { draft: currentMailDraftInput() } : {}),
    })
      .then((next) => {
        const isDraft = Boolean(next.testResult?.isDraft ?? mailDirty);
        if (!isDraft) {
          setMail(next);
          setSavedMail(next);
        }
        const message = isDraft
          ? t("admin.mailTestDraftSent", {
              latencyMs: String(next.testResult?.latencyMs ?? 0),
            })
          : t("admin.mailTestSent");
        setMailFeedback({ message, tone: "secure" });
        showToast(message, "success");
      })
      .catch((error) => {
        const message = getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.mailTestFailed",
          scope: "form",
        });
        setMailFeedback({ message, tone: "risk" });
        showToast(message, "error");
      })
      .finally(() => setSavingKey(null));
  };

  const runMailDiagnostics = () => {
    setSavingKey("mail-diagnose");
    void diagnoseMailSettings(mailDirty ? currentMailDraftInput() : undefined)
      .then((report) => {
        setMailDiagnostics(report);
      })
      .catch((error) => {
        const message = getDriveApiErrorMessage(error, t, {
          fallbackKey: "admin.mailDiagnosticsFailed",
          scope: "form",
        });
        showToast(message, "error");
      })
      .finally(() => setSavingKey(null));
  };

  const savePlatformSettings = useCallback(async () => {
    if (siteDirty) await saveSite();
    if (authDirty || passkeyDirty) await saveAuthPolicy();
    if (mailDirty) await saveMail();
  }, [
    authDirty,
    mailDirty,
    passkeyDirty,
    saveAuthPolicy,
    saveMail,
    saveSite,
    siteDirty,
  ]);

  const discardPlatformSettings = useCallback(() => {
    setSite(savedSite);
    setAuth(savedAuth);
    setPasskey(savedPasskey);
    setPasskeyTouched(initialPasskeyTouched);
    setPasskeySubmitAttempted(false);
    setMail(savedMail);
    setMailPassword("");
    setClearMailPassword(false);
    setMailFeedback(null);
    setMailDiagnostics(null);
  }, [savedAuth, savedMail, savedPasskey, savedSite]);

  useUnsavedChangesSection({
    id: "system-platform",
    isDirty: hasUnsavedChanges,
    onDiscard: discardPlatformSettings,
    onSave: savePlatformSettings,
  });

  const rpNameInvalid = showPasskeyFieldError("rpName");
  const rpIdInvalid = showPasskeyFieldError("rpId");
  const originInvalid = showPasskeyFieldError("origin");

  return (
    <>
      <nav
        className="drive-platform-section-nav"
        aria-label={t("settings.systemPlatform")}
      >
        <span className="icedr-sr-only" id={unsavedBadgeId}>
          {t("admin.unsavedSectionBadge")}
        </span>
        {platformSettingsSections.map((item) => (
          <button
            aria-current={activeSection === item.id ? "page" : undefined}
            aria-describedby={dirtySections[item.id] ? unsavedBadgeId : undefined}
            data-active={activeSection === item.id ? "true" : undefined}
            data-dirty={dirtySections[item.id] ? "true" : undefined}
            key={item.id}
            onClick={() => setActiveSection(item.id)}
            type="button"
          >
            <LocalIcon name={item.icon} size={16} />
            <span>{t(item.labelKey)}</span>
            {dirtySections[item.id] ? (
              <span aria-hidden="true" className="drive-platform-dirty-badge">
                {t("admin.unsavedSectionBadge")}
              </span>
            ) : null}
          </button>
        ))}
      </nav>
      <UnsavedSettingsBanner
        dirty={hasUnsavedChanges}
        sections={platformSettingsSections}
        dirtySections={dirtySections}
        onDiscard={discardPlatformSettings}
        onSave={savePlatformSettings}
        palette={palette}
        pending={savingKey !== null}
      />
      {activeSection === "general" ? (
        <>
          <SystemConfigBlock
            actions={
              <SystemBlockActions>
                <ToolButton
                  showLabel
                  label={t("admin.chooseLogo")}
                  palette={palette}
                  onClick={pickLogo}
                  visual="surface"
                >
                  <LocalIcon name="upload" size={17} />
                </ToolButton>
                <ToolButton
                  showLabel
                  disabled={!site.authLogoDataUrl}
                  label={t("admin.removeLogo")}
                  palette={palette}
                  onClick={() =>
                    setSite((current) => ({
                      ...current,
                      authLogoDataUrl: null,
                    }))
                  }
                  tone={site.authLogoDataUrl ? "danger" : "neutral"}
                  visual="surface"
                >
                  <LocalIcon name="trash" size={17} />
                </ToolButton>
                <ToolButton
                  showLabel
                  disabled={!siteDirty}
                  isPending={savingKey === "site"}
                  label={t("admin.save")}
                  palette={palette}
                  onClick={() => void saveSite().catch(() => undefined)}
                  tone={siteDirty ? "accent" : "neutral"}
                  visual={siteDirty ? "solid" : "surface"}
                >
                  <LocalIcon name="tick" size={17} />
                </ToolButton>
              </SystemBlockActions>
            }
            description={t("settings.siteSettingsSubtitle")}
            icon="image"
            id="site-brand"
            palette={palette}
            title={t("admin.siteBrand")}
          >
            <form
              className="drive-system-block-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (siteDirty) void saveSite().catch(() => undefined);
              }}
            >
              <div className="drive-system-brand-grid">
                <div className="drive-system-logo-preview">
                  <AppImage
                    alt=""
                    src={site.authLogoDataUrl || "/logo.png"}
                    unoptimized
                    style={{
                      height: "96px",
                      maxHeight: 96,
                      maxWidth: 96,
                      objectFit: "contain",
                      width: "96px",
                    }}
                  />
                </div>
                <div className="drive-system-control-grid">
                  <SettingsField
                    htmlFor={siteNameId}
                    label={t("admin.siteName")}
                  >
                    <AppInput
                      id={siteNameId}
                      maxLength={80}
                      palette={palette}
                      value={site.siteName}
                      onChange={(event) =>
                        setSite((current) => ({
                          ...current,
                          siteName: event.target.value,
                        }))
                      }
                    />
                  </SettingsField>
                  <SettingsFact
                    label={t("settings.siteLogo")}
                    value={
                      site.authLogoDataUrl
                        ? t("settings.configured")
                        : t("settings.notConfigured")
                    }
                  />
                </div>
              </div>
              <input
                ref={logoInputRef}
                accept="image/png,image/jpeg,image/webp"
                onChange={updateLogo}
                style={{ display: "none" }}
                type="file"
              />
            </form>
          </SystemConfigBlock>

          <SystemConfigBlock
            actions={
              <ToolButton
                showLabel
                isPending={savingKey === "translation"}
                label={t("admin.translationUpload")}
                palette={palette}
                onClick={uploadTranslationBundle}
                visual="surface"
              >
                <LocalIcon name="upload" size={17} />
              </ToolButton>
            }
            description={t("settings.translationBundlesSubtitle")}
            icon="earth"
            id="translation-bundles"
            palette={palette}
            title={t("admin.translationBundles")}
          >
            <div className="drive-system-translation-list">
              {translations.length === 0 ? (
                <SettingStatusLine icon="info" palette={palette} tone="neutral">
                  {t("admin.translationEmpty")}
                </SettingStatusLine>
              ) : (
                translations.map((bundle) => (
                  <div
                    className="drive-system-translation-row"
                    key={bundle.code}
                  >
                    <span>{bundle.code}</span>
                    <span className="icedr-truncate">{bundle.language}</span>
                  </div>
                ))
              )}
            </div>
            <input
              ref={translationInputRef}
              accept=".tsln,text/plain"
              onChange={updateTranslationBundle}
              style={{ display: "none" }}
              type="file"
            />
          </SystemConfigBlock>
        </>
      ) : null}

      {activeSection === "access" ? (
        <>
          <SystemConfigBlock
            actions={
              <ToolButton
                showLabel
                disabled={!authDirty}
                isPending={savingKey === "auth"}
                label={t("admin.save")}
                palette={palette}
                onClick={() => void saveAuthPolicy().catch(() => undefined)}
                tone={authDirty ? "accent" : "neutral"}
                visual={authDirty ? "solid" : "surface"}
              >
                <LocalIcon name="tick" size={17} />
              </ToolButton>
            }
            description={t("settings.authSettingsSubtitle")}
            icon="lock"
            id="auth-methods"
            palette={palette}
            title={t("admin.authMethods")}
          >
            <form
              className="drive-system-block-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (authDirty) void saveAuthPolicy().catch(() => undefined);
              }}
            >
              <div className="drive-system-control-grid">
                <PolicyCheck
                  checked={auth.localEnabled}
                  label={t("admin.localAuth")}
                  onToggle={() =>
                    setAuth((current) => ({
                      ...current,
                      localEnabled: !current.localEnabled,
                    }))
                  }
                  palette={palette}
                />
                <PolicyCheck
                  checked={Boolean(auth.localSignupEnabled)}
                  label={t("admin.localSignupEnabled")}
                  onToggle={() =>
                    setAuth((current) => ({
                      ...current,
                      localSignupEnabled: !current.localSignupEnabled,
                    }))
                  }
                  palette={palette}
                />
                <PolicyCheck
                  checked={auth.oauthEnabled}
                  label={
                    auth.oauthConfigured
                      ? t("admin.oauthAuth")
                      : t("admin.oauthAuthRequiresConfig")
                  }
                  onToggle={() =>
                    setAuth((current) => ({
                      ...current,
                      oauthEnabled: !current.oauthEnabled,
                    }))
                  }
                  palette={palette}
                />
                <PolicyCheck
                  checked={auth.passkeyEnabled}
                  label={
                    auth.passkeyConfigured
                      ? t("admin.passkeyAuth")
                      : t("admin.passkeyAuthUnavailable")
                  }
                  onToggle={() =>
                    setAuth((current) => ({
                      ...current,
                      passkeyEnabled: !current.passkeyEnabled,
                    }))
                  }
                  palette={palette}
                />
                <SettingsField
                  htmlFor={minAuthMethodsId}
                  label={t("admin.minimumAuthenticationMethods")}
                >
                  <AppSelect
                    id={minAuthMethodsId}
                    onChange={(event) =>
                      setAuth((current) => ({
                        ...current,
                        minimumAuthenticationMethods: Number(event.target.value),
                      }))
                    }
                    options={[
                      {
                        label: t("admin.minimumAuthenticationMethodsOne"),
                        value: "1",
                      },
                      {
                        label: t("admin.minimumAuthenticationMethodsTwo"),
                        value: "2",
                      },
                    ]}
                    palette={palette}
                    value={String(auth.minimumAuthenticationMethods)}
                  />
                </SettingsField>
              </div>
              <div className="drive-system-fact-grid">
                <SettingsFact
                  label={t("settings.oauthConfiguration")}
                  value={
                    auth.oauthConfigured
                      ? t("settings.configured")
                      : t("settings.notConfigured")
                  }
                />
                <SettingsFact
                  label={t("settings.passkeyConfiguration")}
                  value={
                    auth.passkeyConfigured
                      ? t("settings.configured")
                      : t("settings.notConfigured")
                  }
                />
                <SettingsFact
                  label={t("settings.lastUpdated")}
                  value={formatSystemDate(auth.updatedAt, locale, timeZone)}
                />
              </div>
            </form>
          </SystemConfigBlock>

          <SystemConfigBlock
            actions={
              <ToolButton
                showLabel
                disabled={!passkeyDirty}
                isPending={savingKey === "auth"}
                label={t("admin.save")}
                palette={palette}
                onClick={() => void saveAuthPolicy().catch(() => undefined)}
                tone={passkeyDirty ? "accent" : "neutral"}
                visual={passkeyDirty ? "solid" : "surface"}
              >
                <LocalIcon name="tick" size={17} />
              </ToolButton>
            }
            description={t("settings.passkeySettingsSubtitle")}
            icon="fingerprint"
            id="passkey-settings"
            palette={palette}
            title={t("admin.passkeySettings")}
          >
            <form
              className="drive-system-block-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (passkeyDirty) void saveAuthPolicy().catch(() => undefined);
              }}
            >
              <div className="drive-system-control-grid">
                <AuthField
                  errorText={
                    rpNameInvalid && passkeyValidation?.errors.rpName
                      ? t(passkeyValidation.errors.rpName)
                      : undefined
                  }
                  invalid={rpNameInvalid}
                  label={t("admin.rpName")}
                  palette={palette}
                >
                  <AuthInput
                    invalid={rpNameInvalid}
                    maxLength={80}
                    palette={palette}
                    value={passkey?.rpName ?? ""}
                    onBlur={() => handlePasskeyBlur("rpName")}
                    onChange={(event) =>
                      setPasskey((current) =>
                        current
                          ? { ...current, rpName: event.target.value }
                          : current,
                      )
                    }
                  />
                </AuthField>
                <AuthField
                  errorText={
                    rpIdInvalid && passkeyValidation?.errors.rpId
                      ? t(passkeyValidation.errors.rpId)
                      : undefined
                  }
                  invalid={rpIdInvalid}
                  label={t("admin.rpId")}
                  palette={palette}
                >
                  <AuthInput
                    autoCapitalize="none"
                    autoCorrect="off"
                    invalid={rpIdInvalid}
                    maxLength={253}
                    palette={palette}
                    spellCheck={false}
                    value={passkey?.rpId ?? ""}
                    onBlur={() => handlePasskeyBlur("rpId")}
                    onChange={(event) =>
                      setPasskey((current) =>
                        current
                          ? { ...current, rpId: event.target.value }
                          : current,
                      )
                    }
                  />
                </AuthField>
                <AuthField
                  errorText={
                    originInvalid && passkeyValidation?.errors.origin
                      ? t(passkeyValidation.errors.origin)
                      : undefined
                  }
                  invalid={originInvalid}
                  label={t("admin.origin")}
                  palette={palette}
                >
                  <AuthInput
                    autoCapitalize="none"
                    autoCorrect="off"
                    invalid={originInvalid}
                    maxLength={2048}
                    palette={palette}
                    spellCheck={false}
                    value={passkey?.origin ?? ""}
                    onBlur={() => handlePasskeyBlur("origin")}
                    onChange={(event) =>
                      setPasskey((current) =>
                        current
                          ? { ...current, origin: event.target.value }
                          : current,
                      )
                    }
                  />
                </AuthField>
              </div>
            </form>
          </SystemConfigBlock>
        </>
      ) : null}

      {activeSection === "delivery" ? (
        <PlatformDeliverySection
          clearPassword={clearMailPassword}
          mail={mail}
          mailDiagnostics={mailDiagnostics}
          mailDirty={mailDirty}
          mailFeedback={mailFeedback}
          mailPassword={mailPassword}
          mailTestEmail={mailTestEmail}
          onClearPasswordChange={(value) => {
            setClearMailPassword(value);
            if (value) setMailPassword("");
            setMail((current) => ({ ...current, verifiedAt: null }));
            setMailFeedback(null);
          }}
          onDiagnose={runMailDiagnostics}
          onMailChange={(patch) => {
            setMail((current) => ({ ...current, ...patch, verifiedAt: null }));
            setMailFeedback(null);
          }}
          onPasswordChange={(value) => {
            setMailPassword(value);
            if (value.length > 0) setClearMailPassword(false);
            setMail((current) => ({ ...current, verifiedAt: null }));
            setMailFeedback(null);
          }}
          onSave={() => void saveMail().catch(() => undefined)}
          onTest={runMailTest}
          onTestEmailChange={setMailTestEmail}
          onVerify={runMailVerify}
          palette={palette}
          savingKey={savingKey}
        />
      ) : null}
    </>
  );
}

function formatSystemDate(value: string, locale: Locale, timeZone?: string) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime()) || date.getTime() <= 0)
    return "--";
  return new Intl.DateTimeFormat(getIntlLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}
