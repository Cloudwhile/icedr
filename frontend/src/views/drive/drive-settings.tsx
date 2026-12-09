"use client";

import { AdminUnsavedChangesProvider } from "@/components/admin/unsaved-changes-provider";
import { useUnsavedChangesSection } from "@/components/admin/use-unsaved-changes-section";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "@/compat/navigation";
import { AppInput } from "@/components/ui/app-input";
import { AppSelect } from "@/components/ui/app-select";
import { AvatarCropDialog } from "@/components/ui/avatar-crop-dialog";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { AppUserAvatar } from "@/components/ui/app-user-avatar";
import { showAppToast } from "@/components/ui/app-toast-store";
import { PasskeyManager } from "@/components/security/passkey-manager";
import { useTranslations } from "@/i18n/react";
import { formatFileSize, getIntlLocale, type LanguageOption, type Locale, type Palette, type ThemePreference } from "@/features/file/model";
import {
  confirmEmailVerification,
  fetchAuthenticationMethodStatus,
  fetchAuthSettings,
  fetchStorageUsage,
  getDriveApiErrorMessage,
  requestEmailVerification,
  updateCurrentUserProfile,
  type AuthenticationMethodStatus,
  type AuthUser,
  type StorageUsage,
} from "@/lib/drive-api";
import { LocalIcon, StatusPill, ToolButton } from "./drive-primitives";

type UserSettingsTab = "profile" | "preferences" | "security" | "storage";
type UserSettingsNavigationItem = {
  icon: ReactNode;
  id: UserSettingsTab;
  labelKey: string;
};

export type DriveSettingsWorkspaceProps = {
  currentUser: AuthUser | null;
  languageOptions: LanguageOption[];
  locale: Locale;
  onLogout: () => void;
  onUserUpdated: (user: AuthUser) => void;
  palette: Palette;
  setLocale: Dispatch<SetStateAction<Locale>>;
  setThemePreference: Dispatch<SetStateAction<ThemePreference>>;
  setTimeZonePreference: Dispatch<SetStateAction<string>>;
  storageUsage: StorageUsage | null;
  themePreference: ThemePreference;
  timeZone: string;
  timeZonePreference: string;
  workspaceId?: string | null;
};

const settingsTabs: UserSettingsNavigationItem[] = [
  { icon: <LocalIcon name="user_avatar" size={15} />, id: "profile", labelKey: "settings.accountSettings" },
  { icon: <LocalIcon name="shield" size={15} />, id: "security", labelKey: "settings.securitySettings" },
  { icon: <LocalIcon name="slider" size={15} />, id: "preferences", labelKey: "settings.preferences" },
  { icon: <LocalIcon name="storage" size={15} />, id: "storage", labelKey: "settings.storageSpace" },
];

export function DriveSettingsWorkspace(props: DriveSettingsWorkspaceProps) {
  const t = useTranslations();
  return <AdminUnsavedChangesProvider palette={props.palette} labels={{
    cancel: t("admin.unsavedCancel"), description: t("admin.unsavedDescription"),
    discard: t("admin.unsavedDiscard"), discardFailed: t("admin.unsavedDiscardFailed"),
    save: t("admin.unsavedSave"), saveFailed: t("admin.unsavedSaveFailed"), title: t("settings.unsavedTitle"),
  }}><DriveSettingsContent {...props} /></AdminUnsavedChangesProvider>;
}

function DriveSettingsContent({
  currentUser,
  languageOptions,
  locale,
  onLogout,
  onUserUpdated,
  palette,
  setLocale,
  setThemePreference,
  setTimeZonePreference,
  storageUsage,
  themePreference,
  timeZone,
  timeZonePreference,
  workspaceId = null,
}: DriveSettingsWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations();
  const requestedTab = parseSettingsTab(searchParams.get("tab"));
  const selectedUserTab = requestedTab ?? "profile";
  const oauthError = searchParams.get("oauthError");
  const [methodStatus, setMethodStatus] =
    useState<AuthenticationMethodStatus | null>(null);

  useEffect(() => {
    if (!oauthError) return;
    showAppToast({ title: t("auth.oauthExchangeFailed"), tone: "error" });
    const next = new URLSearchParams(searchParams);
    next.delete("oauthError");
    const suffix = next.toString();
    router.replace(suffix ? `/settings?${suffix}` : "/settings");
  }, [oauthError, router, searchParams, t]);

  useEffect(() => {
    let cancelled = false;
    void fetchAuthenticationMethodStatus()
      .then((status) => {
        if (cancelled) return;
        setMethodStatus(status);
        if (!status.compliant && !requestedTab) {
          router.replace("/settings?tab=security");
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [requestedTab, router]);

  const selectTab = (tab: UserSettingsTab) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", tab);
    next.delete("oauthStepUpCode");
    next.delete("oauthStepUp");
    router.replace(`/settings?${next.toString()}`);
  };

  return (
    <div className="drive-settings-workspace">
      <header className="drive-settings-header">
        <h1>{t("settings.center")}</h1>
      </header>

      <div className="drive-settings-user">
        <div className="drive-settings-tab-list" role="tablist" aria-label={t("settings.userSettings")}>
          {settingsTabs.map((tab) => {
            const active = selectedUserTab === tab.id;
            return (
              <button
                aria-selected={active}
                aria-controls={`settings-panel-${tab.id}`}
                id={`settings-tab-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onKeyDown={(event) => {
                  const offset = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
                  if (!offset && event.key !== "Home" && event.key !== "End") return;
                  event.preventDefault();
                  const index = event.key === "Home" ? 0 : event.key === "End" ? settingsTabs.length - 1 : (settingsTabs.indexOf(tab) + offset + settingsTabs.length) % settingsTabs.length;
                  const nextTab = settingsTabs[index].id;
                  document.getElementById(`settings-tab-${nextTab}`)?.focus();
                  selectTab(nextTab);
                }}
                className="drive-settings-tab"
                data-active={active ? "true" : undefined}
                key={tab.id}
                onClick={() => selectTab(tab.id)}
                role="tab"
                type="button"
              >
                {tab.icon}
                <span>{t(tab.labelKey)}</span>
              </button>
            );
          })}
        </div>

        <div className="drive-settings-tab-panel" role="tabpanel" id={`settings-panel-${selectedUserTab}`} aria-labelledby={`settings-tab-${selectedUserTab}`} tabIndex={0}>
          <header className="drive-settings-panel-heading">
            <h2>{t(getSettingsPanelTitleKey(selectedUserTab))}</h2>
            <p>{t(getSettingsTabDescriptionKey(selectedUserTab))}</p>
          </header>
          {selectedUserTab === "profile" ? (
            <UserProfileSettings
              key={currentUser?.id ?? "guest"}
              currentUser={currentUser}
              locale={locale}
              onLogout={onLogout}
              onUserUpdated={onUserUpdated}
              palette={palette}
              timeZone={timeZone}
            />
          ) : null}
          {selectedUserTab === "preferences" ? (
            <PreferenceSettings
              currentUser={currentUser}
              languageOptions={languageOptions}
              locale={locale}
              onUserUpdated={onUserUpdated}
              palette={palette}
              setLocale={setLocale}
              setThemePreference={setThemePreference}
              setTimeZonePreference={setTimeZonePreference}
              themePreference={themePreference}
              timeZonePreference={timeZonePreference}
            />
          ) : null}
          {selectedUserTab === "security" ? (
            <UserSecuritySettings
              methodStatus={methodStatus}
              onMethodStatusChange={setMethodStatus}
              palette={palette}
            />
          ) : null}
          {selectedUserTab === "storage" ? (
            <StorageSettingsPanel
              locale={locale}
              palette={palette}
              storageUsage={storageUsage}
              workspaceId={workspaceId}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function UserProfileSettings({
  currentUser,
  locale,
  onLogout,
  onUserUpdated,
  palette,
  timeZone,
}: {
  currentUser: AuthUser | null;
  locale: Locale;
  onLogout: () => void;
  onUserUpdated: (user: AuthUser) => void;
  palette: Palette;
  timeZone: string;
}) {
  const t = useTranslations();
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [cropSource, setCropSource] = useState<string | null>(null);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const [confirmClearAvatarOpen, setConfirmClearAvatarOpen] = useState(false);
  const [displayNameDraft, setDisplayNameDraft] = useState(currentUser?.displayName ?? "");
  const [profileSaving, setProfileSaving] = useState(false);
  const [emailVerificationAvailable, setEmailVerificationAvailable] = useState(false);
  const [emailVerifyStep, setEmailVerifyStep] = useState<"idle" | "code">("idle");
  const [emailVerifyCode, setEmailVerifyCode] = useState("");
  const [emailVerifyBusy, setEmailVerifyBusy] = useState(false);
  const displayName = displayNameDraft.trim() || currentUser?.displayName || currentUser?.email || t("app.accountGuest");
  const roleLabel =
    currentUser?.role === "owner"
      ? t("roles.platform.owner")
      : currentUser?.role === "admin"
        ? t("settings.roleAdmin")
        : t("settings.roleMember");
  const registeredAt = formatUserDate(currentUser?.createdAt, locale, timeZone);
  const profileDirty = displayNameDraft.trim() !== (currentUser?.displayName ?? "");
  const emailVerified = Boolean(currentUser?.emailVerified ?? currentUser?.emailVerifiedAt);
  const emailBoundLabel = !currentUser?.email
    ? t("settings.notConfigured")
    : emailVerified
      ? t("settings.emailVerified")
      : t("settings.emailUnverified");

  useEffect(() => {
    if (!currentUser?.email || emailVerified) return;
    let cancelled = false;
    void fetchAuthSettings()
      .then((settings) => {
        if (!cancelled) setEmailVerificationAvailable(Boolean(settings.emailVerificationAvailable));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [currentUser?.email, emailVerified]);

  const sendEmailVerificationCode = () => {
    if (!currentUser || emailVerifyBusy) return;
    setEmailVerifyBusy(true);
    const emailLocale = locale === "zh" || locale.toLowerCase().startsWith("zh") ? "zh" : "en";
    void requestEmailVerification({ locale: emailLocale })
      .then((result) => {
        if (result.alreadyVerified) {
          onUserUpdated({ ...currentUser, emailVerified: true, emailVerifiedAt: new Date().toISOString() });
          setEmailVerifyStep("idle");
          showAppToast({ title: t("settings.emailVerifiedSuccess"), tone: "success" });
          return;
        }
        setEmailVerifyStep("code");
        setEmailVerifyCode("");
        showAppToast({ title: t("settings.emailVerificationCodeSent"), tone: "success" });
      })
      .catch((error) => {
        showAppToast({
          title: getDriveApiErrorMessage(error, t, { fallbackKey: "app.operationFailed", scope: "form" }),
          tone: "error",
        });
      })
      .finally(() => setEmailVerifyBusy(false));
  };

  const submitEmailVerificationCode = () => {
    const normalized = emailVerifyCode.trim().toUpperCase();
    if (!currentUser || emailVerifyBusy || normalized.length !== 6) return;
    setEmailVerifyBusy(true);
    void confirmEmailVerification({ code: normalized })
      .then((updatedUser) => {
        onUserUpdated(updatedUser);
        setEmailVerifyStep("idle");
        setEmailVerifyCode("");
        showAppToast({ title: t("settings.emailVerifiedSuccess"), tone: "success" });
      })
      .catch((error) => {
        showAppToast({
          title: getDriveApiErrorMessage(error, t, { fallbackKey: "errors.emailVerificationCodeInvalid", scope: "form" }),
          tone: "error",
        });
      })
      .finally(() => setEmailVerifyBusy(false));
  };

  const chooseAvatar = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setCropSource(reader.result);
    };
    reader.readAsDataURL(file);
  };
  const saveAvatar = (dataUrl: string) => {
    if (!currentUser || avatarSaving) return;
    setAvatarSaving(true);
    void updateCurrentUserProfile({ avatarUrl: dataUrl })
      .then((user) => {
        onUserUpdated(user);
        setCropSource(null);
        showAppToast({ title: t("settings.avatarUpdated"), tone: "success" });
      })
      .catch(() => showAppToast({ title: t("app.operationFailed"), tone: "error" }))
      .finally(() => setAvatarSaving(false));
  };
  const clearAvatar = () => {
    if (!currentUser || avatarSaving || !currentUser.avatarUrl) return;
    setAvatarSaving(true);
    void updateCurrentUserProfile({ avatarUrl: null })
      .then((user) => {
        onUserUpdated(user);
        showAppToast({ title: t("settings.avatarRemoved"), tone: "success" });
      })
      .catch(() => showAppToast({ title: t("app.operationFailed"), tone: "error" }))
      .finally(() => setAvatarSaving(false));
  };
  const saveProfile = async () => {
    const nextDisplayName = displayNameDraft.trim();
    if (!currentUser || profileSaving || !nextDisplayName) throw new Error(t("admin.saveFailed"));
    setProfileSaving(true);
    try {
      const user = await updateCurrentUserProfile({ displayName: nextDisplayName });
      onUserUpdated(user);
      setDisplayNameDraft(user.displayName ?? "");
      showAppToast({ title: t("settings.profileUpdated"), tone: "success" });
    } finally {
      setProfileSaving(false);
    }
  };
  useUnsavedChangesSection({
    id: "user-profile",
    isDirty: profileDirty,
    onSave: saveProfile,
    onDiscard: () => setDisplayNameDraft(currentUser?.displayName ?? ""),
  });

  return (
    <>
      <div className="drive-settings-profile-grid">
        <div className="drive-settings-main-stack">
          <section className="drive-settings-main-column drive-settings-profile-card" aria-label={t("settings.personalInfo")}>
            <SettingsSectionHeader icon="user_avatar" title={t("settings.personalInfo")} trailing={(
              <ToolButton showLabel disabled={!currentUser || !displayNameDraft.trim() || !profileDirty} isPending={profileSaving} label={t("settings.saveProfile")} palette={palette} onClick={() => { void saveProfile().catch(() => showAppToast({ title: t("admin.saveFailed"), tone: "error" })); }} visual="solid" tone="accent">
                <LocalIcon name="tick" size={16} />
              </ToolButton>
            )} />
            <div className="drive-settings-profile-fields">
              <SettingsField helperText={t("settings.displayNameHint")} label={t("settings.nickname")}>
                {({ helperId, inputId }) => (
                  <AppInput
                    aria-describedby={helperId}
                    autoComplete="name"
                    disabled={!currentUser || profileSaving}
                    id={inputId}
                    maxLength={80}
                    onChange={(event) => setDisplayNameDraft(event.target.value)}
                    palette={palette}
                    value={displayNameDraft}
                  />
                )}
              </SettingsField>

              <SettingsField label={t("auth.email")}>
                {({ inputId }) => (
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    <div className="drive-settings-email-field">
                      <AppInput id={inputId} palette={palette} value={currentUser?.email ?? ""} readOnly aria-readonly />
                      <StatusPill palette={palette} tone={!currentUser?.email ? "neutral" : emailVerified ? "secure" : "risk"}>{emailBoundLabel}</StatusPill>
                    </div>
                    {currentUser?.email && !emailVerified ? (
                      emailVerificationAvailable ? (
                        <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "8px" }}>
                          {emailVerifyStep === "code" ? (
                            <>
                              <AppInput
                                aria-label={t("settings.emailVerificationCode")}
                                autoComplete="one-time-code"
                                disabled={emailVerifyBusy}
                                maxLength={6}
                                onChange={(event) => setEmailVerifyCode(event.target.value.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase())}
                                palette={palette}
                                placeholder={t("settings.emailVerificationCodePlaceholder")}
                                value={emailVerifyCode}
                              />
                              <ToolButton
                                showLabel
                                disabled={emailVerifyBusy || emailVerifyCode.trim().length !== 6}
                                isPending={emailVerifyBusy}
                                label={t("settings.verifyEmail")}
                                onClick={submitEmailVerificationCode}
                                palette={palette}
                                size="sm"
                                tone="accent"
                                visual="solid"
                              >
                                <LocalIcon name="tick" size={15} />
                              </ToolButton>
                              <ToolButton
                                showLabel
                                disabled={emailVerifyBusy}
                                label={t("settings.resendVerificationCode")}
                                onClick={sendEmailVerificationCode}
                                palette={palette}
                                size="sm"
                                visual="surface"
                              >
                                <LocalIcon name="mail" size={15} />
                              </ToolButton>
                            </>
                          ) : (
                            <ToolButton
                              showLabel
                              disabled={emailVerifyBusy}
                              isPending={emailVerifyBusy}
                              label={t("settings.sendVerificationCode")}
                              onClick={sendEmailVerificationCode}
                              palette={palette}
                              size="sm"
                              visual="surface"
                            >
                              <LocalIcon name="mail" size={15} />
                            </ToolButton>
                          )}
                        </div>
                      ) : (
                        <span className="drive-settings-helper">{t("settings.emailVerificationUnavailable")}</span>
                      )
                    ) : null}
                  </div>
                )}
              </SettingsField>

            </div>

            <div className="drive-settings-meta-grid">
              <SettingsFact label={t("settings.uid")} value={currentUser?.id ?? "--"} />
              <SettingsFact label={t("settings.registeredAt")} value={registeredAt} />
              <SettingsFact label={t("settings.userGroup")} value={roleLabel} />
            </div>
          </section>



        </div>

        <aside className="drive-settings-side-stack">
          <section className="drive-settings-avatar-panel" aria-label={t("settings.avatar")}>
            <SettingsPanelHeader icon="user_avatar" title={t("settings.avatar")} />
            <div className="drive-settings-avatar-wrap">
              <div className="drive-settings-avatar-preview">
                <AppUserAvatar
                  className="drive-settings-avatar"
                  fallbackClassName="drive-settings-avatar-fallback"
                  label={displayName}
                  size="lg"
                  src={currentUser?.avatarUrl}
                />
              </div>
              <div className="drive-settings-avatar-actions">
                <ToolButton showLabel disabled={!currentUser} isPending={avatarSaving} label={t("settings.avatarChoose")} palette={palette} onClick={() => avatarInputRef.current?.click()} visual="surface">
                  <LocalIcon name="upload" size={17} />
                </ToolButton>
                <ToolButton showLabel disabled={!currentUser?.avatarUrl || avatarSaving} label={t("settings.avatarRemove")} palette={palette} onClick={() => setConfirmClearAvatarOpen(true)} tone="danger" visual="surface">
                  <LocalIcon name="trash" size={16} />
                </ToolButton>
              </div>
              <span className="drive-settings-avatar-hint">{t("settings.avatarFormatHint")}</span>
            </div>
            <input ref={avatarInputRef} aria-label={t("settings.avatarChoose")} type="file" accept="image/*" onChange={chooseAvatar} hidden />
          </section>
          <section className="drive-settings-side-panel drive-settings-account-panel">
            <SettingsPanelHeader icon="logout" title={t("settings.accountOperations")} />
            <div className="drive-settings-account-actions">
              <ToolButton showLabel label={t("auth.logout")} palette={palette} onClick={onLogout} tone="danger" visual="surface">
                <LocalIcon name="logout" size={17} />
              </ToolButton>
              <span>{t("settings.accountActionHint")}</span>
            </div>
          </section>
        </aside>
      </div>
      <AvatarCropDialog key={cropSource ?? "avatar-crop"} imageSrc={cropSource} onClose={() => setCropSource(null)} onConfirm={saveAvatar} open={Boolean(cropSource)} palette={palette} />
      <ConfirmationDialog
        confirmLabel={t("settings.avatarRemove")}
        description={t("settings.avatarRemoveConfirmDescription")}
        icon="trash"
        isPending={avatarSaving}
        onClose={() => setConfirmClearAvatarOpen(false)}
        onConfirm={() => {
          setConfirmClearAvatarOpen(false);
          clearAvatar();
        }}
        open={confirmClearAvatarOpen}
        palette={palette}
        title={t("settings.avatarRemoveConfirmTitle")}
        tone="danger"
      />
    </>
  );
}

function PreferenceSettings({
  currentUser,
  languageOptions,
  locale,
  onUserUpdated,
  palette,
  setLocale,
  setThemePreference,
  setTimeZonePreference,
  themePreference,
  timeZonePreference,
}: {
  currentUser: AuthUser | null;
  languageOptions: LanguageOption[];
  locale: Locale;
  onUserUpdated: (user: AuthUser) => void;
  palette: Palette;
  setLocale: Dispatch<SetStateAction<Locale>>;
  setThemePreference: Dispatch<SetStateAction<ThemePreference>>;
  setTimeZonePreference: Dispatch<SetStateAction<string>>;
  themePreference: ThemePreference;
  timeZonePreference: string;
}) {
  const t = useTranslations();
  const systemTimeZone = useMemo(() => resolveSystemTimeZoneLabel(), []);
  const [preferencePending, setPreferencePending] = useState(false);
  const persistPreference = (input: Parameters<typeof updateCurrentUserProfile>[0], rollback: () => void) => {
    if (!currentUser) return;
    setPreferencePending(true);
    void updateCurrentUserProfile(input)
      .then(onUserUpdated)
      .catch(() => {
        rollback();
        showAppToast({ title: t("settings.preferenceSaveFailed"), tone: "error" });
      })
      .finally(() => setPreferencePending(false));
  };

  return (
    <section className="drive-settings-section" aria-label={t("settings.languageRegion")}>
      <SettingsSectionHeader icon="slider" title={t("settings.languageRegion")} />
      <div className="drive-settings-preference-grid">
        <SettingsSelectRow
          disabled={preferencePending}
          label={t("settings.languagePreference")}
          onChange={(value) => {
            setLocale(value as Locale);
            persistPreference({ locale: value }, () => setLocale(locale));
          }}
          options={languageOptions}
          palette={palette}
          value={locale}
        />
        <SettingsSelectRow
          disabled={preferencePending}
          label={t("settings.timezonePreference")}
          onChange={(value) => {
            setTimeZonePreference(value);
            persistPreference({ timezone: value }, () => setTimeZonePreference(timeZonePreference));
          }}
          options={getTimeZoneOptions(t, systemTimeZone)}
          palette={palette}
          value={timeZonePreference}
        />
        <SettingsSelectRow
          disabled={preferencePending}
          label={t("settings.themePreference")}
          onChange={(value) => {
            setThemePreference(value as ThemePreference);
            persistPreference({ theme: value }, () => setThemePreference(themePreference));
          }}
          options={[
            { label: t("settings.themeSystem"), value: "system" },
            { label: t("app.accountDarkMode"), value: "dark" },
            { label: t("app.accountLightMode"), value: "light" },
          ]}
          palette={palette}
          value={themePreference}
        />
      </div>
    </section>
  );
}

function UserSecuritySettings({
  methodStatus,
  onMethodStatusChange,
  palette,
}: {
  methodStatus: AuthenticationMethodStatus | null;
  onMethodStatusChange: (status: AuthenticationMethodStatus) => void;
  palette: Palette;
}) {
  return (
    <PasskeyManager
      initialMethodStatus={methodStatus}
      onMethodStatusChange={onMethodStatusChange}
      palette={palette}
    />
  );
}

function getSettingsTabDescriptionKey(tab: UserSettingsTab) {
  if (tab === "preferences") return "settings.preferencesSubtitle";
  if (tab === "security") return "settings.securitySubtitle";
  if (tab === "storage") return "settings.storageSubtitle";
  return "settings.accountSettingsSubtitle";
}

function getSettingsPanelTitleKey(tab: UserSettingsTab) {
  if (tab === "preferences") return "settings.preferences";
  if (tab === "security") return "settings.passwordSecurity";
  if (tab === "storage") return "settings.storageSpace";
  return "settings.accountSettings";
}

function StorageSettingsPanel({
  locale,
  palette,
  storageUsage,
  workspaceId,
}: {
  locale: Locale;
  palette: Palette;
  storageUsage: StorageUsage | null;
  workspaceId?: string | null;
}) {
  const t = useTranslations();
  const [personalUsage, setPersonalUsage] = useState<StorageUsage | null>(
    storageUsage?.spaceScope === "personal" ? storageUsage : null,
  );
  const [workspaceUsage, setWorkspaceUsage] = useState<StorageUsage | null>(
    storageUsage?.spaceScope === "workspace" ? storageUsage : null,
  );

  useEffect(() => {
    const resolvedWorkspaceId = workspaceId || storageUsage?.workspaceId;
    if (!resolvedWorkspaceId) return;
    let cancelled = false;
    void Promise.all([
      fetchStorageUsage(resolvedWorkspaceId, "personal").catch(() => null),
      fetchStorageUsage(resolvedWorkspaceId, "workspace").catch(() => null),
    ]).then(([nextPersonal, nextWorkspace]) => {
      if (cancelled) return;
      if (nextPersonal) setPersonalUsage(nextPersonal);
      if (nextWorkspace) setWorkspaceUsage(nextWorkspace);
    });
    return () => {
      cancelled = true;
    };
  }, [storageUsage?.workspaceId, workspaceId]);

  const effectivePersonal =
    personalUsage ??
    (storageUsage?.spaceScope === "personal" ? storageUsage : null);
  const effectiveWorkspace =
    workspaceUsage ??
    (storageUsage?.spaceScope === "workspace" ? storageUsage : null);

  const personalUsedBytes = effectivePersonal?.usedBytes ?? null;
  const personalQuotaBytes = effectivePersonal?.quotaBytes ?? null;
  const personalLabel =
    personalUsedBytes !== null
      ? personalQuotaBytes
        ? `${formatFileSize(personalUsedBytes, locale)} / ${formatFileSize(personalQuotaBytes, locale)}`
        : `${formatFileSize(personalUsedBytes, locale)} / ${t("settings.unlimitedQuota")}`
      : "--";
  const personalPercent =
    effectivePersonal?.usagePercent ??
    (personalUsedBytes !== null && personalQuotaBytes
      ? Math.round((personalUsedBytes / personalQuotaBytes) * 100)
      : 0);

  const pooledUsedBytes =
    effectiveWorkspace?.workspacePooledUsedBytes ??
    effectivePersonal?.workspacePooledUsedBytes ??
    effectiveWorkspace?.usedBytes ??
    null;
  const pooledQuotaBytes =
    effectiveWorkspace?.workspaceQuotaBytes ??
    effectivePersonal?.workspaceQuotaBytes ??
    effectiveWorkspace?.quotaBytes ??
    null;
  const pooledLabel =
    pooledUsedBytes !== null
      ? pooledQuotaBytes
        ? `${formatFileSize(pooledUsedBytes, locale)} / ${formatFileSize(pooledQuotaBytes, locale)}`
        : `${formatFileSize(pooledUsedBytes, locale)} / ${t("settings.unlimitedQuota")}`
      : "--";
  const pooledPercent =
    pooledUsedBytes !== null && pooledQuotaBytes && pooledQuotaBytes > 0
      ? Math.round((pooledUsedBytes / pooledQuotaBytes) * 100)
      : effectiveWorkspace?.usagePercent ?? 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <section className="drive-settings-section" aria-label={t("settings.personalStorageSpace")}>
        <SettingsSectionHeader
          icon="storage"
          title={t("settings.personalStorageSpace")}
          trailing={
            <span className="drive-settings-value">{personalLabel}</span>
          }
        />
        <div className="drive-settings-storage-row">
          <div className="drive-settings-storage-track" aria-hidden="true">
            <span
              style={{
                "--settings-storage-fill": palette.primary,
                "--settings-storage-value": `${Math.max(0, Math.min(100, personalPercent))}%`,
              } as React.CSSProperties}
            />
          </div>
          <span className="drive-settings-helper">
            {t("settings.personalStorageHint")}
          </span>
        </div>
      </section>

      <section className="drive-settings-section" aria-label={t("settings.workspacePooledStorage")}>
        <SettingsSectionHeader
          icon="user_group"
          title={t("settings.workspacePooledStorage")}
          trailing={
            <span className="drive-settings-value">{pooledLabel}</span>
          }
        />
        <div className="drive-settings-storage-row">
          <div className="drive-settings-storage-track" aria-hidden="true">
            <span
              style={{
                "--settings-storage-fill": palette.primary,
                "--settings-storage-value": `${Math.max(0, Math.min(100, pooledPercent))}%`,
              } as React.CSSProperties}
            />
          </div>
          <span className="drive-settings-helper">
            {t("settings.workspacePooledStorageHint")}
          </span>
        </div>
      </section>
    </div>
  );
}

function SettingsSelectRow({
  disabled,
  label,
  onChange,
  options,
  palette,
  value,
}: {
  disabled?: boolean;
  label: string;
  onChange: (value: string) => void;
  options: Array<{ label: string; value: string }>;
  palette: Palette;
  value: string;
}) {
  return (
    <div className="drive-settings-option-row">
      <span className="drive-settings-label">{label}</span>
      <AppSelect disabled={disabled} aria-label={label} onChange={(event) => onChange(event.target.value)} options={options} palette={palette} value={value} />
    </div>
  );
}

function SettingsField({
  className,
  children,
  helperText,
  label,
}: {
  className?: string;
  children: ReactNode | ((ids: { helperId?: string; inputId: string }) => ReactNode);
  helperText?: string;
  label: string;
}) {
  const inputId = useId();
  const helperId = helperText ? `${inputId}-helper` : undefined;
  return (
    <div className={["drive-settings-field", className].filter(Boolean).join(" ")}>
      <label className="drive-settings-label" htmlFor={inputId}>{label}</label>
      {typeof children === "function" ? children({ helperId, inputId }) : children}
      {helperText ? <span className="drive-settings-helper" id={helperId}>{helperText}</span> : null}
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

function SettingsSectionHeader({
  icon,
  title,
  trailing,
}: {
  icon: "file" | "lock" | "lock_keyhole" | "logout" | "settings" | "slider" | "storage" | "user_avatar" | "user_group";
  title: string;
  trailing?: ReactNode;
}) {
  return (
    <header className="drive-settings-section-header">
      <div>
        <LocalIcon name={icon} size={16} />
        <h3 className="icedr-truncate">{title}</h3>
      </div>
      {trailing ? <div className="drive-settings-section-trailing">{trailing}</div> : null}
    </header>
  );
}

function SettingsPanelHeader({ icon, title }: { icon: "key" | "lock" | "lock_keyhole" | "logout" | "mail" | "storage" | "user_avatar"; title: string }) {
  return (
    <header className="drive-settings-side-header">
      <LocalIcon name={icon} size={16} />
      <h3 className="icedr-truncate">{title}</h3>
    </header>
  );
}

function getTimeZoneOptions(t: ReturnType<typeof useTranslations>, systemTimeZone: string) {
  return [
    { label: `${t("settings.timezoneSystem")} (${systemTimeZone})`, value: "system" },
    { label: "UTC", value: "UTC" },
    { label: "Asia/Shanghai", value: "Asia/Shanghai" },
    { label: "Asia/Hong_Kong", value: "Asia/Hong_Kong" },
    { label: "Asia/Tokyo", value: "Asia/Tokyo" },
    { label: "Europe/London", value: "Europe/London" },
    { label: "America/New_York", value: "America/New_York" },
    { label: "America/Los_Angeles", value: "America/Los_Angeles" },
  ];
}

function parseSettingsTab(value: string | null): UserSettingsTab | null {
  if (
    value === "profile" ||
    value === "preferences" ||
    value === "security" ||
    value === "storage"
  ) {
    return value;
  }
  return null;
}

function resolveSystemTimeZoneLabel() {
  if (typeof Intl === "undefined") return "UTC";
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function formatUserDate(value: string | undefined, locale: Locale, timeZone?: string) {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  return new Intl.DateTimeFormat(getIntlLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}
