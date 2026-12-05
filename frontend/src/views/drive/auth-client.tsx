"use client";

import { MotionLayoutGroup, MotionPresence, useMotionReveal, useMotionStagger } from "@/components/ui/motion";
import { LdrsLoadingState } from "@/components/common/ui/loading-state";
import Link from "@/compat/link";
import { usePathname, useRouter, useSearchParams } from "@/compat/navigation";
import { useTranslations } from "@/i18n/react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Locale, type Palette, type ThemeMode } from "@/features/file/model";
import { clearStoredAuthToken, confirmPasswordReset, defaultPublicSiteSettings, DriveApiError, exchangeOAuthCode, fetchAuthSettings, fetchCurrentUser, fetchIdentityConfig, fetchPublicSiteSettings, fetchSetupStatus, loginLocalUser, logoutLocalUser, registerLocalUser, requestPasswordReset, resolvePublicSiteName, startOAuthLogin, createPasskeyAuthenticationOptions, verifyPasskeyAuthentication, verifyPasswordReset, setStoredAuthToken, type AuthUser, type AuthSettings, type OAuthPublicProvider, type PublicSiteSettings } from "@/lib/drive-api";
import { browserSupportsWebAuthn, browserSupportsWebAuthnAutofill, startAuthentication, WebAuthnAbortService } from "@simplewebauthn/browser";
import { AuthField, AuthInput, AuthPrimaryButton, AuthStatusNotice, type AuthNoticeStatus } from "./auth-form-primitives";
import { normalizeAuthCodeValue } from "@/components/auth/auth-code-utils";
import { AuthCodePanel, AuthCurrentUserRow, AuthFormTitleBlock, AuthPasswordStrengthHint } from "@/components/auth/auth-page-parts";
import { LocalizedDriveShell, ThemeActions } from "./drive-shell";
import { LegalConsentDialog } from "./legal-consent-dialog";
import { LegalFooter } from "./legal-footer";
import { Surface } from "./drive-primitives";
import { AuthBrand } from "@/components/auth/auth-brand";
import { LocaleToggle } from "@/components/ui/locale-toggle";
import { OAuthProviderMark } from "@/components/ui/oauth-provider-mark";
import {
  type AuthFieldErrors,
  type AuthFieldName,
  isValidEmailAddress,
  isValidPasswordLength,
  validateAuthSubmission,
} from "@/features/auth/auth-input-validation";
import {
  clearAuthPostLoginRedirect,
  readAuthPostLoginRedirect,
  resolveAuthNextTarget,
} from "@/features/auth/auth-navigation";
import { clearOAuthBrowserFlow, getOAuthLoginReturnTo } from '@/features/auth/oauth-browser-flow';
import {
  assertPasskeyRequestContext,
  getPasskeyErrorNotice,
} from "@/features/auth/passkey-client-errors";
import { getDriveApiErrorMessage } from "@/lib/drive-api-errors";
type AuthPageMode = "login" | "register" | "forgot" | "reset";
type PasswordResetStep = "request" | "verify" | "reset";
type AuthStatus = AuthNoticeStatus | null;
type AuthFormValues = Partial<{
  code: string;
  email: string;
  password: string;
  confirmPassword: string;
  displayName: string;
}>;
const passwordResetCodeLength = 6;
const passwordResetResendSeconds = 60;
export function AuthRoute({
  mode
}: {
  mode: AuthPageMode;
}) {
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
        {shellState => <AuthPage {...shellState} mode={mode} />}
      </LocalizedDriveShell>
    </Suspense>;
}
function AuthPage({
  locale,
  mode,
  palette,
  setThemeMode,
  themeMode
}: {
  locale: Locale;
  mode: AuthPageMode;
  palette: Palette;
  setThemeMode: React.Dispatch<React.SetStateAction<ThemeMode>>;
  themeMode: ThemeMode;
}) {
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryNext = searchParams.get("next");
  const next = resolveAuthNextTarget(
    queryNext || readAuthPostLoginRedirect() || "/",
  );
  const [initialOAuthCode] = useState(
    () =>
      searchParams.get("oauthCode") ||
      (searchParams.get("oauthCallback") === "1" ? "__cookie__" : ""),
  );
  const oauthCode =
    searchParams.get("oauthCode") ||
    (searchParams.get("oauthCallback") === "1" ? "__cookie__" : "") ||
    initialOAuthCode;
  const oauthCompleted = useRef(false);
  const queryEmail = searchParams.get("email") || "";
  const queryResetCode = normalizeAuthCodeValue(searchParams.get("code") || searchParams.get("token") || "", passwordResetCodeLength);
  const authRedirectKey = `${mode}:${next}`;
  const pageRef = useMotionReveal<HTMLDivElement>("fade", []);
  const formRef = useMotionReveal<HTMLDivElement>("surface", [mode]);
  const [email, setEmail] = useState(queryEmail);
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState(queryResetCode);
  const [verifiedResetCode, setVerifiedResetCode] = useState<string | null>(null);
  const [passwordResetStep, setPasswordResetStep] = useState<PasswordResetStep>(mode === "reset" ? "verify" : "request");
  const [resetCooldown, setResetCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<AuthStatus>(null);
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});
  const [dirtyFields, setDirtyFields] = useState<Partial<Record<AuthFieldName, boolean>>>({});
  const [statusMode, setStatusMode] = useState<AuthPageMode>(mode);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authRedirectReadyKey, setAuthRedirectReadyKey] = useState<string | null>(null);
  const [authSettings, setAuthSettings] = useState<AuthSettings | null>(null);
  const [oauthProviders, setOauthProviders] = useState<OAuthPublicProvider[]>([]);
  const [siteSettings, setSiteSettings] = useState<PublicSiteSettings>(defaultPublicSiteSettings);
  const [legalDialogOpen, setLegalDialogOpen] = useState(false);
  const [legalAccepted, setLegalAccepted] = useState(false);
  const [pendingRegistrationValues, setPendingRegistrationValues] = useState<AuthFormValues | null>(null);
  const passkeyContextRef = useRef<{
    expectedOrigin?: string;
    rpId?: string;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetchSetupStatus().then(setup => {
      if (!cancelled && setup.needsSetup) router.replace(`/setup?next=${encodeURIComponent(next || pathname || "/")}`);
    }).catch((error) => {
      if (!cancelled) {
        setStatus({
          message: getDriveApiErrorMessage(error, t, {
            fallbackKey: "auth.failed",
          }),
          tone: "error",
        });
        setStatusMode(mode);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mode, next, pathname, router, t]);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      fetchPublicSiteSettings().catch(() => null),
      fetchAuthSettings().catch(() => null),
      fetchIdentityConfig().catch(() => null),
    ]).then(([site, settings, identity]) => {
      if (!cancelled) {
        if (site) setSiteSettings(site);
        if (settings) setAuthSettings(settings);
        setOauthProviders(identity?.providers ?? []);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (oauthCode && mode === "login") return;
    let cancelled = false;
    void fetchCurrentUser({ auth: "optional" }).then(user => {
      if (cancelled) return;
      if (user) {
        router.replace(next);
        return;
      }
      setCurrentUser(null);
      setAuthRedirectReadyKey(authRedirectKey);
    }).catch(() => {
      if (!cancelled) {
        setCurrentUser(null);
        setAuthRedirectReadyKey(authRedirectKey);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authRedirectKey, mode, next, oauthCode, router]);
  const authCopy = useMemo(() => getAuthCopy(mode, t), [mode, t]);
  const visibleStatus = statusMode === mode ? status : null;
  const brandLogo = siteSettings.authLogoDataUrl || "/logo.png";
  const siteName = resolvePublicSiteName(siteSettings.siteName);
  const finishSession = useCallback((session: {
    token: string;
  }, returnTo = next) => {
    setStoredAuthToken(session.token);
    clearAuthPostLoginRedirect();
    router.replace(returnTo);
  }, [next, router]);
  useEffect(() => {
    if (
      mode !== "login" ||
      currentUser ||
      !authSettings?.passkeyEnabled ||
      !authSettings.passkeyConfigured || oauthCode
    ) {
      return;
    }
    let cancelled = false;
    void browserSupportsWebAuthnAutofill()
      .then((supported) => {
        if (!supported || cancelled) return null;
        return createPasskeyAuthenticationOptions();
      })
      .then((ceremony) => {
        if (!ceremony || cancelled) return null;
        passkeyContextRef.current = {
          expectedOrigin: ceremony.expectedOrigin,
          rpId: ceremony.options.rpId,
        };
        assertPasskeyRequestContext(ceremony.options, ceremony.expectedOrigin);
        return startAuthentication({
          optionsJSON: ceremony.options,
          useBrowserAutofill: true,
        }).then((response) =>
          verifyPasskeyAuthentication({
            ceremonyId: ceremony.ceremonyId,
            response,
          }),
        );
      })
      .then((session) => {
        if (session && !cancelled) finishSession(session);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      WebAuthnAbortService.cancelCeremony();
    };
  }, [authSettings, currentUser, finishSession, mode, oauthCode]);
  useEffect(() => {
    let cancelled = false;
    window.queueMicrotask(() => {
      if (cancelled) return;
      setBusy(false);
      setStatusMode(mode);
      setStatus(null);
      setFieldErrors({});
      setDirtyFields({});
      setDisplayName("");
      setPassword("");
      setConfirmPassword("");
      setVerifiedResetCode(null);
      if (queryEmail) setEmail(queryEmail);
      if (mode === "reset") {
        setCode(queryResetCode);
        setPasswordResetStep("verify");
        return;
      }
      setCode("");
      setPasswordResetStep("request");
    });
    return () => {
      cancelled = true;
    };
  }, [mode, queryEmail, queryResetCode]);
  const continueCurrentSession = () => {
    if (busy) return;
    router.replace(next);
  };
  const queryOAuthError = searchParams.get("oauthError");
  useEffect(() => {
    if (!queryOAuthError) return;
    let cancelled = false;
    window.queueMicrotask(() => {
      if (cancelled) return;
      const url = new URL(window.location.href);
      url.searchParams.delete("oauthError");
      window.history.replaceState(
        window.history.state,
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
      setStatusMode(mode);
      setStatus({
        message: t("auth.oauthExchangeFailed"),
        tone: "error",
      });
    });
    return () => {
      cancelled = true;
    };
  }, [mode, queryOAuthError, t]);
  useEffect(() => {
    if (!oauthCode || mode !== "login" || oauthCompleted.current) return;
    const returnTo = getOAuthLoginReturnTo();
    const callbackUrl = new URL(window.location.href);
    callbackUrl.searchParams.delete("oauthCode");
    callbackUrl.searchParams.delete("oauthCallback");
    window.history.replaceState(window.history.state, "", `${callbackUrl.pathname}${callbackUrl.search}${callbackUrl.hash}`);
    let cancelled = false;
    window.queueMicrotask(() => {
      if (cancelled) return;
      setBusy(true);
      setStatusMode(mode);
      void exchangeOAuthCode(
        oauthCode === "__cookie__" ? {} : { code: oauthCode },
      ).then(session => {
        if (!cancelled && !oauthCompleted.current) {
          oauthCompleted.current = true;
          clearOAuthBrowserFlow();
          finishSession(session, returnTo);
        }
      }).catch(() => {
        if (!cancelled && !oauthCompleted.current) {
          oauthCompleted.current = true;
          clearOAuthBrowserFlow();
          setStatus({
            message: t("auth.oauthExchangeFailed"),
            tone: "error"
          });
        }
      }).finally(() => {
        if (!cancelled) setBusy(false);
      });
    });
    return () => {
      cancelled = true;
    };
  }, [finishSession, mode, oauthCode, t]);
  useEffect(() => {
    if (resetCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setResetCooldown(value => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resetCooldown]);
  const loginWithOAuth = (providerId?: string) => {
    if (busy) return;
    setFieldErrors({});
    setBusy(true);
    setStatusMode(mode);
    void startOAuthLogin(providerId, next).then(response => {
      window.location.href = response.authorizationUrl;
    }).catch(() => {
      setStatus({
        message: t("auth.oauthUnavailable"),
        tone: "error"
      });
      setBusy(false);
    });
  };
  const loginWithPasskey = () => {
    if (busy) return;
    setFieldErrors({});
    if (passkeyContextRef.current) {
      try {
        assertPasskeyRequestContext(
          { rpId: passkeyContextRef.current.rpId },
          passkeyContextRef.current.expectedOrigin,
        );
      } catch (error) {
        setStatusMode(mode);
        const notice = getPasskeyErrorNotice(error, t);
        if (notice) setStatus(notice);
        return;
      }
    }
    if (!browserSupportsWebAuthn()) {
      setStatusMode(mode);
      setStatus({ message: t("auth.passkeyUnsupported"), tone: "error" });
      return;
    }
    setBusy(true);
    setStatusMode(mode);
    setStatus(null);
    void createPasskeyAuthenticationOptions()
      .then((ceremony) => {
        passkeyContextRef.current = {
          expectedOrigin: ceremony.expectedOrigin,
          rpId: ceremony.options.rpId,
        };
        assertPasskeyRequestContext(ceremony.options, ceremony.expectedOrigin);
        return startAuthentication({ optionsJSON: ceremony.options }).then(
          (response) =>
            verifyPasskeyAuthentication({
              ceremonyId: ceremony.ceremonyId,
              response,
            }),
        );
      })
      .then(finishSession)
      .catch((error) => {
        const notice = getPasskeyErrorNotice(error, t);
        if (notice) setStatus(notice);
      })
      .finally(() => setBusy(false));
  };
  const runAuthAction = (codeOverride?: string, formValues: AuthFormValues = {}, legalConfirmed = false) => {
    if (busy) return;
    const validation = validateAuthSubmission({
      code: normalizeAuthCodeValue(codeOverride ?? code, passwordResetCodeLength),
      confirmPassword: formValues.confirmPassword ?? confirmPassword,
      displayName: formValues.displayName ?? displayName,
      email: formValues.email ?? email,
      mode,
      password: formValues.password ?? password,
      step: passwordResetStep,
    });
    if (validation.firstInvalidField) {
      setStatusMode(mode);
      setStatus(null);
      setFieldErrors(validation.errors);
      focusAuthField(validation.firstInvalidField);
      return;
    }
    const effectiveCode = validation.values.code;
    const nextEmail = validation.values.email;
    const nextPassword = validation.values.password;
    const nextConfirmPassword = validation.values.confirmPassword;
    const nextDisplayName = validation.values.displayName;
    const resetCodeForConfirm = verifiedResetCode ?? effectiveCode;
    setFieldErrors({});
    if (mode === "register" && !legalAccepted && !legalConfirmed) {
      setPendingRegistrationValues({
        confirmPassword: nextConfirmPassword,
        displayName: nextDisplayName,
        email: nextEmail,
        password: nextPassword
      });
      setLegalDialogOpen(true);
      return;
    }
    setEmail(nextEmail);
    setPassword(nextPassword);
    setConfirmPassword(nextConfirmPassword);
    setDisplayName(nextDisplayName);
    setBusy(true);
    setStatusMode(mode);
    const action = mode === "register" ? registerLocalUser({
      email: nextEmail,
      password: nextPassword,
      displayName: nextDisplayName,
      legalConsentVersion: authSettings?.legalConsentVersion ?? "2026-04-01",
    }).then(finishSession) : mode === "forgot" ? passwordResetStep === "request" ? requestPasswordReset({
      email: nextEmail,
      locale: getAuthEmailLocale(locale)
    }).then(() => {
      setCode("");
      setVerifiedResetCode(null);
      setPasswordResetStep("verify");
      setResetCooldown(passwordResetResendSeconds);
      setStatusMode(mode);
      setStatus({
        message: t("auth.resetRequested"),
        tone: "success"
      });
    }) : passwordResetStep === "verify" ? verifyPasswordReset({
      email: nextEmail,
      code: effectiveCode
    }).then(() => {
      setVerifiedResetCode(effectiveCode);
      setPassword("");
      setConfirmPassword("");
      setPasswordResetStep("reset");
      setResetCooldown(0);
      setStatusMode(mode);
      setStatus({
        message: t("auth.codeVerified"),
        tone: "success"
      });
    }) : confirmPasswordReset({
      email: nextEmail,
      password: nextPassword,
      code: resetCodeForConfirm
    }).then(finishSession) : mode === "reset" ? passwordResetStep === "verify" ? verifyPasswordReset({
      email: nextEmail,
      code: effectiveCode
    }).then(() => {
      setVerifiedResetCode(effectiveCode);
      setPassword("");
      setConfirmPassword("");
      setPasswordResetStep("reset");
      setResetCooldown(0);
      setStatusMode(mode);
      setStatus({
        message: t("auth.codeVerified"),
        tone: "success"
      });
    }) : confirmPasswordReset({
      email: nextEmail,
      password: nextPassword,
      code: resetCodeForConfirm
    }).then(finishSession) : loginLocalUser({
      email: nextEmail,
      password: nextPassword
    }).then(finishSession);
    void action.catch(error => {
      setStatusMode(mode);
      setStatus(getAuthFailureStatus(mode, error, t));
    }).finally(() => setBusy(false));
  };
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const formValues = {
      confirmPassword: getFormString(formData, "confirmPassword"),
      displayName: getFormString(formData, "displayName"),
      email: getFormString(formData, "email"),
      password: getFormString(formData, "password")
    };
    runAuthAction(undefined, formValues);
  };
  const acceptLegalAndRegister = () => {
    const formValues = pendingRegistrationValues ?? {
      confirmPassword,
      displayName,
      email,
      password
    };
    setLegalAccepted(true);
    setLegalDialogOpen(false);
    setPendingRegistrationValues(null);
    window.queueMicrotask(() => runAuthAction(undefined, formValues, true));
  };
  const resendPasswordResetCode = () => {
    if (busy || resetCooldown > 0) return;
    if (!isValidEmailAddress(email)) {
      setStatus(null);
      setFieldErrors({
        email: email.trim() ? "auth.emailInvalid" : "auth.emailRequired",
      });
      focusAuthField("email");
      return;
    }
    setBusy(true);
    setStatusMode(mode);
    void requestPasswordReset({
      email,
      locale: getAuthEmailLocale(locale)
    }).then(() => {
      setCode("");
      setVerifiedResetCode(null);
      setPasswordResetStep("verify");
      setResetCooldown(passwordResetResendSeconds);
      setStatus({
        message: t("auth.resetRequested"),
        tone: "success"
      });
    }).catch(error => {
      setStatus(getAuthFailureStatus(mode, error, t));
    }).finally(() => setBusy(false));
  };
  const backToResetEmail = () => {
    if (busy) return;
    setCode("");
    setVerifiedResetCode(null);
    setPasswordResetStep("request");
    setStatusMode(mode);
    setStatus(null);
  };
  const logout = () => {
    setBusy(true);
    void logoutLocalUser().catch(() => undefined).finally(() => {
      clearStoredAuthToken();
      setCurrentUser(null);
      setBusy(false);
      setStatusMode(mode);
      setStatus({
        message: t("auth.signedOut"),
        tone: "info"
      });
    });
  };
  const validateFieldAfterInteraction = (field: AuthFieldName, overrides: AuthFormValues = {}) => {
    const validation = validateAuthSubmission({
      code: normalizeAuthCodeValue(overrides.code ?? code, passwordResetCodeLength),
      confirmPassword: overrides.confirmPassword ?? confirmPassword,
      displayName: overrides.displayName ?? displayName,
      email: overrides.email ?? email,
      mode,
      password: overrides.password ?? password,
      step: passwordResetStep,
    });
    return validation.errors[field];
  };
  const handleFieldBlur = (field: AuthFieldName) => {
    if (!dirtyFields[field]) return;
    const nextError = validateFieldAfterInteraction(field);
    setFieldErrors(current => {
      if (!nextError) {
        if (!current[field]) return current;
        const nextErrors = { ...current };
        delete nextErrors[field];
        return nextErrors;
      }
      if (current[field] === nextError) return current;
      return { ...current, [field]: nextError };
    });
  };
  const syncExistingFieldError = (field: AuthFieldName, overrides: AuthFormValues) => {
    setDirtyFields(current => current[field] ? current : { ...current, [field]: true });
    setFieldErrors(current => {
      if (!current[field]) return current;
      const nextError = validateFieldAfterInteraction(field, overrides);
      if (!nextError) {
        const nextErrors = { ...current };
        delete nextErrors[field];
        return nextErrors;
      }
      if (current[field] === nextError) return current;
      return { ...current, [field]: nextError };
    });
  };
  if (authRedirectReadyKey !== authRedirectKey && !oauthCode) {
    return <div className="icedr-auth-page" data-auth-mode={mode} data-theme={themeMode} style={{
      "--auth-canvas": palette.canvas,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      minHeight: "100dvh",
      color: palette.ink
    } as React.CSSProperties}>
        <LdrsLoadingState label={t("app.loading")} minHeight="100dvh" palette={palette} />
      </div>;
  }
  return <div ref={pageRef} className="icedr-auth-page" data-auth-mode={mode} data-theme={themeMode} style={{
    "--auth-canvas": palette.canvas,
    "--auth-surface": palette.surface1,
    "--auth-surface-2": palette.surface2,
    "--auth-surface-3": palette.surface3,
    "--auth-border": palette.hairline,
    "--auth-border-strong": palette.hairlineStrong,
    "--auth-ink": palette.ink,
    "--auth-muted": palette.muted,
    "--auth-subtle": palette.subtle,
    "--auth-tertiary": palette.tertiary,
    "--auth-accent": palette.primary,
    "--auth-accent-hover": palette.primaryHover,
    "--auth-on-accent": palette.onPrimary,
    "--auth-accent-soft": palette.selected,
    "--auth-focus": palette.focusOutline ?? palette.primary,
    "--auth-danger": palette.danger,
    "--auth-shadow-card": palette.shadowCard,
    "--auth-shadow-popover": palette.shadowPopover,
    display: "flex",
    flexDirection: "column",
    minHeight: "100dvh",
    overflowX: "clip",
    background: "transparent",
    color: palette.ink,
    fontSize: "var(--text-ui-base)",
    letterSpacing: "0px"
  } as React.CSSProperties}>
      <a className="icedr-skip-link" href="#main-content">
        {t("app.skipToMain")}
      </a>
      <main id="main-content" tabIndex={-1} className="icedr-auth-main">
        <section className="icedr-auth-shell">
          <section className="icedr-auth-panel">
            <div className="icedr-auth-panel-top">
              <AuthBrand brandLogo={brandLogo} siteName={siteName} />
              <div style={{ alignItems: "center", display: "inline-flex", gap: "8px" }}>
                <LocaleToggle palette={palette} />
                <ThemeActions palette={palette} setThemeMode={setThemeMode} themeMode={themeMode} />
              </div>
            </div>
            <div ref={formRef} className="icedr-auth-form-slot">
              <AuthFormCard authCopy={authCopy} authSettings={authSettings} busy={busy} currentUser={currentUser} confirmPassword={confirmPassword} displayName={displayName} email={email} fieldErrors={fieldErrors} mode={mode} next={next} oauthProviders={oauthProviders} onContinue={continueCurrentSession} onFieldBlur={handleFieldBlur} onOAuthLogin={loginWithOAuth} onDisplayNameChange={value => {
        setDisplayName(value);
        syncExistingFieldError("displayName", { displayName: value });
        clearAuthInputError(status, setStatus);
      }} onEmailChange={value => {
        setEmail(value);
        syncExistingFieldError("email", { email: value });
        clearAuthInputError(status, setStatus);
      }} onLogout={logout} onPasskeyLogin={loginWithPasskey} onConfirmPasswordChange={value => {
        setConfirmPassword(value);
        syncExistingFieldError("confirmPassword", { confirmPassword: value });
        clearAuthInputError(status, setStatus);
      }} onPasswordChange={value => {
        setPassword(value);
        syncExistingFieldError("password", { password: value });
        if (fieldErrors.confirmPassword === "auth.passwordMismatch" && value === confirmPassword) {
          clearAuthFieldError("confirmPassword", setFieldErrors);
        }
        clearAuthInputError(status, setStatus);
      }} onBackToResetEmail={backToResetEmail} onCodeComplete={value => runAuthAction(value)} onResendCode={resendPasswordResetCode} onSubmit={submit} onCodeChange={value => {
        const normalized = normalizeAuthCodeValue(value, passwordResetCodeLength);
        setVerifiedResetCode(null);
        setCode(normalized);
        syncExistingFieldError("code", { code: normalized });
        clearAuthInputError(status, setStatus);
      }} palette={palette} password={password} passwordResetStep={passwordResetStep} resetCooldown={resetCooldown} status={visibleStatus} code={code} />
            </div>
            <LegalFooter locale={locale} palette={palette} siteName={siteName} />
          </section>
        </section>
      </main>

      <LegalConsentDialog locale={locale} onAccept={acceptLegalAndRegister} onClose={() => {
      setLegalDialogOpen(false);
      setPendingRegistrationValues(null);
    }} open={legalDialogOpen} palette={palette} />
    </div>;
}
function AuthFormCard({
  authCopy,
  authSettings,
  busy,
  code,
  confirmPassword,
  currentUser,
  displayName,
  email,
  fieldErrors,
  mode,
  next,
  oauthProviders,
  onBackToResetEmail,
  onCodeChange,
  onCodeComplete,
  onConfirmPasswordChange,
  onContinue,
  onDisplayNameChange,
  onEmailChange,
  onFieldBlur,
  onLogout,
  onOAuthLogin,
  onPasskeyLogin,
  onPasswordChange,
  onResendCode,
  onSubmit,
  palette,
  password,
  passwordResetStep,
  resetCooldown,
  status
}: {
  authCopy: ReturnType<typeof getAuthCopy>;
  authSettings: AuthSettings | null;
  busy: boolean;
  code: string;
  confirmPassword: string;
  currentUser: AuthUser | null;
  displayName: string;
  email: string;
  fieldErrors: AuthFieldErrors;
  mode: AuthPageMode;
  next: string;
  oauthProviders: OAuthPublicProvider[];
  onBackToResetEmail: () => void;
  onCodeChange: (value: string) => void;
  onCodeComplete: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  onContinue: () => void;
  onDisplayNameChange: (value: string) => void;
  onEmailChange: (value: string) => void;
  onFieldBlur: (field: AuthFieldName) => void;
  onLogout: () => void;
  onOAuthLogin: (providerId?: string) => void;
  onPasskeyLogin: () => void;
  onPasswordChange: (value: string) => void;
  onResendCode: () => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  palette: Palette;
  password: string;
  passwordResetStep: PasswordResetStep;
  resetCooldown: number;
  status: AuthStatus;
}) {
  const t = useTranslations();
  const formMotionRef = useMotionStagger<HTMLDivElement>([mode, passwordResetStep], "[data-auth-form-row]");
  const inPasswordResetFlow = mode === "forgot" || mode === "reset";
  const continuingCurrentSession = mode === "login" && Boolean(currentUser);
  const showsCodeField = inPasswordResetFlow && passwordResetStep === "verify";
  const showsPasswordFields = !inPasswordResetFlow || passwordResetStep === "reset";
  const needsPasswordConfirmation = mode === "register" || inPasswordResetFlow && passwordResetStep === "reset";
  const confirmPasswordInvalid = needsPasswordConfirmation && Boolean(confirmPassword) && password !== confirmPassword;
  const confirmPasswordError = fieldErrors.confirmPassword;
  const emailLocked = mode === "forgot" && passwordResetStep !== "request" || mode === "reset" && passwordResetStep === "reset";
  const showsEmailField = !showsCodeField || mode === "reset";
  const localAuthDisabled = authSettings?.localEnabled === false;
  const localSignupDisabled = mode === "register" && (localAuthDisabled || authSettings?.localSignupEnabled === false);
  const localFlowUnavailable = localAuthDisabled || localSignupDisabled;
  const submitLabel = inPasswordResetFlow && passwordResetStep === "verify" ? t("auth.verifyCode") : inPasswordResetFlow && passwordResetStep === "reset" ? t("auth.resetPassword") : authCopy.submit;
  const resetPasswordIncomplete = inPasswordResetFlow && passwordResetStep === "reset" && (!isValidPasswordLength(password) || !confirmPassword || confirmPasswordInvalid);
  const submitDisabled = busy || localFlowUnavailable || showsCodeField && (code.length !== passwordResetCodeLength || !email.trim()) || resetPasswordIncomplete;
  const effectiveStatus: AuthStatus = status ?? (
    localSignupDisabled
      ? { message: t("errors.localSignupDisabled"), tone: "info" }
      : localAuthDisabled && mode !== "login"
        ? { message: t("auth.localUnavailable"), tone: "info" }
        : null
  );
  return <Surface palette={palette} data-auth-mode={mode} className="icedr-auth-form-card" style={{
    "--auth-card-highlight": `color-mix(in srgb, ${palette.ink} 6%, transparent)`,
    borderColor: palette.hairline
  } as React.CSSProperties}>
    <MotionLayoutGroup>
      <div ref={formMotionRef} className="icedr-auth-form-stack" style={{
      display: "flex",
      flexDirection: "column"
    }}>
        <div data-auth-form-row>
          <AuthFormTitleBlock authCopy={authCopy} mode={mode} palette={palette} />
        </div>

        {currentUser ? <div data-auth-form-row>
            <AuthCurrentUserRow busy={busy} currentUser={currentUser} onLogout={onLogout} palette={palette} />
          </div> : null}

        {effectiveStatus ? (
          <div className="icedr-auth-status-slot" data-auth-form-row>
            <AuthStatusNotice palette={palette} showIcon={false} status={effectiveStatus} />
          </div>
        ) : null}

        {continuingCurrentSession ? (
          <div data-auth-form-row>
            <AuthPrimaryButton icon={null} palette={palette} disabled={busy} busy={busy} onClick={onContinue}>
              {t("auth.continueSession")}
            </AuthPrimaryButton>
          </div>
        ) : (
          <>
            <MotionPresence key={`${mode}-${passwordResetStep}`} show preset="fade">
              <form noValidate onSubmit={onSubmit}>
                <div className="icedr-auth-fields-stack" style={{
                display: "flex",
                flexDirection: "column"
              }}>
                  {mode === "register" ? <div data-auth-form-row>
                      <AuthField errorText={fieldErrors.displayName ? t(fieldErrors.displayName) : undefined} invalid={Boolean(fieldErrors.displayName)} label={t("auth.displayName")} palette={palette} required>
                        <AuthInput invalid={Boolean(fieldErrors.displayName)} maxLength={80} name="displayName" value={displayName} onBlur={() => onFieldBlur("displayName")} onChange={event => onDisplayNameChange(event.target.value)} palette={palette} autoComplete="name" />
                      </AuthField>
                    </div> : null}

                  {showsEmailField ? <div data-auth-form-row>
                      <AuthField errorText={fieldErrors.email ? t(fieldErrors.email) : undefined} invalid={Boolean(fieldErrors.email)} label={t("auth.email")} palette={palette} required>
                        <AuthInput autoCapitalize="none" autoCorrect="off" invalid={Boolean(fieldErrors.email)} maxLength={254} name="email" spellCheck={false} type="email" value={email} disabled={emailLocked} onBlur={() => onFieldBlur("email")} onChange={event => onEmailChange(event.target.value)} palette={palette} autoComplete={mode === "login" ? "username webauthn" : "email"} />
                      </AuthField>
                    </div> : null}

                  {showsCodeField ? <div data-auth-form-row>
                      <AuthCodePanel busy={busy} code={code} codeLength={passwordResetCodeLength} email={email} errorText={fieldErrors.code ? t(fieldErrors.code) : undefined} invalid={Boolean(fieldErrors.code)} onBack={mode === "forgot" ? onBackToResetEmail : undefined} onChange={onCodeChange} onComplete={onCodeComplete} onResend={onResendCode} palette={palette} resetCooldown={resetCooldown} />
                    </div> : null}

                  {showsPasswordFields ? <div data-auth-form-row>
                      <AuthField errorText={fieldErrors.password ? t(fieldErrors.password) : undefined} helperText={mode !== "login" ? t("auth.passwordLengthInvalid") : undefined} invalid={Boolean(fieldErrors.password)} label={t("auth.password")} palette={palette} required>
                        <AuthInput invalid={Boolean(fieldErrors.password)} maxLength={128} name="password" type="password" value={password} onBlur={() => onFieldBlur("password")} onChange={event => onPasswordChange(event.target.value)} palette={palette} autoComplete={mode === "login" ? "current-password" : "new-password"} />
                        {mode === "register" ? <AuthPasswordStrengthHint palette={palette} password={password} /> : null}
                      </AuthField>
                    </div> : null}

                  {needsPasswordConfirmation ? <div data-auth-form-row>
                      <AuthField errorText={confirmPasswordError ? t(confirmPasswordError) : undefined} invalid={Boolean(confirmPasswordError)} label={t("auth.confirmPassword")} palette={palette} required>
                        <AuthInput invalid={Boolean(confirmPasswordError)} maxLength={128} name="confirmPassword" type="password" value={confirmPassword} onBlur={() => onFieldBlur("confirmPassword")} onChange={event => onConfirmPasswordChange(event.target.value)} palette={palette} autoComplete="new-password" />
                      </AuthField>
                    </div> : null}

                  <div data-auth-form-row className="icedr-auth-submit-row">
                    <AuthPrimaryButton icon={null} type="submit" disabled={submitDisabled} busy={busy} palette={palette}>
                      {busy ? t("auth.working") : localSignupDisabled ? t("errors.localSignupDisabled") : localAuthDisabled ? t("auth.localUnavailable") : submitLabel}
                    </AuthPrimaryButton>
                  </div>
                </div>
              </form>
            </MotionPresence>

            {mode === "login" && ((authSettings?.oauthEnabled && authSettings.oauthConfigured) || (authSettings?.passkeyEnabled && authSettings.passkeyConfigured)) ? <div data-auth-form-row className="icedr-auth-provider-stack">
                {authSettings?.oauthEnabled && authSettings.oauthConfigured ? (
                  oauthProviders.length > 0 ? oauthProviders.map((provider) => (
                    <AuthPrimaryButton icon={null} key={provider.id} palette={palette} disabled={busy} busy={busy} onClick={() => onOAuthLogin(provider.id)} variant="secondary">
                      <span className="icedr-auth-provider-label"><OAuthProviderMark provider={provider.providerKey ?? "oidc"} size="sm" /><span>{t("auth.oauthLoginWith", { provider: provider.provider })}</span></span>
                    </AuthPrimaryButton>
                  )) : (
                    <AuthPrimaryButton icon={null} palette={palette} disabled={busy} busy={busy} onClick={() => onOAuthLogin()} variant="secondary">
                      {t("auth.oauthLogin")}
                    </AuthPrimaryButton>
                  )
                ) : null}
                {authSettings?.passkeyEnabled && authSettings.passkeyConfigured ? <AuthPrimaryButton icon={null} palette={palette} disabled={busy} busy={busy} onClick={onPasskeyLogin} variant="secondary">
                    {t("auth.passkeyLogin")}
                  </AuthPrimaryButton> : null}
              </div> : null}

            <div data-auth-form-row>
              <AuthLinks authSettings={authSettings} mode={mode} next={next} palette={palette} />
            </div>
          </>
        )}
      </div>
    </MotionLayoutGroup>
    </Surface>;
}
function getAuthFailureStatus(mode: AuthPageMode, error: unknown, t: ReturnType<typeof useTranslations>): NonNullable<AuthStatus> {
  if (error instanceof DriveApiError && error.code === "MAIL_NOT_CONFIGURED") {
    return {
      message: t("errors.mailNotConfigured"),
      tone: "error"
    };
  }
  if (mode === "login" && error instanceof DriveApiError && (error.code === "AUTH_INVALID_CREDENTIALS" || error.status === 400)) {
    return {
      message: t("auth.invalidCredentials"),
      tone: "error"
    };
  }
  if ((mode === "forgot" || mode === "reset") && error instanceof DriveApiError && error.status === 401) {
    return {
      message: t("auth.invalidResetCode"),
      tone: "error"
    };
  }
  if ((mode === "forgot" || mode === "reset") && error instanceof DriveApiError && error.status === 400) {
    return {
      message: t("auth.resetInputInvalid"),
      tone: "error"
    };
  }
  return {
    message: getDriveApiErrorMessage(error, t, {
      fallbackKey: "auth.failed",
      scope: "form"
    }),
    tone: "error"
  };
}
function clearAuthInputError(status: AuthStatus, setStatus: React.Dispatch<React.SetStateAction<AuthStatus>>) {
  if (status?.tone === "error") setStatus(null);
}
function clearAuthFieldError(field: AuthFieldName, setFieldErrors: React.Dispatch<React.SetStateAction<AuthFieldErrors>>) {
  setFieldErrors(current => {
    if (!current[field]) return current;
    const next = { ...current };
    delete next[field];
    return next;
  });
}
function focusAuthField(field: AuthFieldName) {
  window.requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(`[name="${field}"]`)?.focus();
  });
}
function getFormString(formData: FormData, name: string) {
  const value = formData.get(name);
  return typeof value === "string" ? value : undefined;
}
function getAuthEmailLocale(locale: Locale): "en" | "zh" {
  return locale === "zh" || locale.toLowerCase().startsWith("zh") ? "zh" : "en";
}
function AuthLinks({
  authSettings,
  mode,
  next,
  palette
}: {
  authSettings: AuthSettings | null;
  mode: AuthPageMode;
  next: string;
  palette: Palette;
}) {
  const t = useTranslations();
  const loginHref = next.startsWith("/share/s/") ? "/login" : `/login?next=${encodeURIComponent(next)}`;
  const registerHref = next.startsWith("/share/s/") ? "/register" : `/register?next=${encodeURIComponent(next)}`;
  const canShowLocalForgot = authSettings?.localEnabled !== false;
  const canShowRegister = authSettings?.localEnabled !== false && authSettings?.localSignupEnabled !== false;
  const linkVars = {
    "--auth-link-color": palette.subtle,
    "--auth-link-hover": palette.primaryText ?? palette.primaryHover
  } as React.CSSProperties;
  return <div className="icedr-auth-links" style={{
    display: "flex",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: "10px"
  }}>
      {mode !== "login" ? <Link href={loginHref} className="icedr-auth-link icedr-has-hover" style={linkVars}>
          {t("auth.backToLogin")}
        </Link> : canShowRegister ? <Link href={registerHref} className="icedr-auth-link icedr-has-hover" style={linkVars}>
          {t("auth.createInstead")}
        </Link> : null}
      {mode !== "forgot" ? (canShowLocalForgot ? <Link href="/forgot-password" className="icedr-auth-link icedr-has-hover" style={linkVars}>
          {t("auth.forgot")}
        </Link> : null) : canShowRegister ? <Link href={registerHref} className="icedr-auth-link icedr-has-hover" style={linkVars}>
          {t("auth.register")}
        </Link> : null}
    </div>;
}
function getAuthCopy(mode: AuthPageMode, t: ReturnType<typeof useTranslations>) {
  if (mode === "register") {
    return {
      description: t("auth.registerDescription"),
      submit: t("auth.register"),
      title: t("auth.registerTitle")
    };
  }
  if (mode === "forgot") {
    return {
      description: t("auth.forgotDescription"),
      submit: t("auth.sendReset"),
      title: t("auth.forgotTitle")
    };
  }
  if (mode === "reset") {
    return {
      description: t("auth.resetDescription"),
      submit: t("auth.resetPassword"),
      title: t("auth.resetTitle")
    };
  }
  return {
    description: t("auth.loginDescription"),
    submit: t("auth.login"),
    title: t("auth.loginTitle")
  };
}

