"use client";

import { AuthCodeInput } from "./auth-code-input";
import type { CSSProperties } from "react";
import { useTranslations } from "@/i18n/react";
import type { AuthUser } from "@/lib/drive-api";
import type { Palette } from "@/features/file/model";
import { MotionPresence } from "@/components/ui/motion";
import { AppUserAvatar } from "@/components/ui/app-user-avatar";
import { normalizeAuthCodeValue } from "./auth-code-utils";

export type AuthVisualMode = "login" | "register" | "forgot" | "reset";
export type AuthWorkspaceCopy = {
  description: string;
  submit: string;
  title: string;
};

const defaultAuthCodeLength = 6;

export function AuthFormTitleBlock({
  authCopy,
  mode,
  palette,
}: {
  authCopy: AuthWorkspaceCopy;
  mode: AuthVisualMode;
  palette: Palette;
}) {
  const showDescription = mode === "forgot" || mode === "reset";

  return (
    <div
      className="icedr-auth-form-heading"
      style={{
        "--auth-heading-bg": palette.selected,
        "--auth-heading-border": palette.hairline,
        "--auth-heading-icon": palette.primaryHover,
        "--auth-heading-ink": palette.ink,
        "--auth-heading-muted": palette.muted,
      } as CSSProperties}
    >
      <div>
        <h1>{authCopy.title}</h1>
        {showDescription ? <p>{authCopy.description}</p> : null}
      </div>
    </div>
  );
}

export function AuthCodePanel({
  busy,
  code,
  codeLength = defaultAuthCodeLength,
  email,
  errorText,
  invalid,
  onBack,
  onChange,
  onComplete,
  onResend,
  palette,
  resetCooldown,
}: {
  busy: boolean;
  code: string;
  codeLength?: number;
  email: string;
  errorText?: string;
  invalid?: boolean;
  onBack?: () => void;
  onChange: (value: string) => void;
  onComplete: (value: string) => void;
  onResend: () => void;
  palette: Palette;
  resetCooldown: number;
}) {
  const t = useTranslations();
  const resendDisabled = busy || resetCooldown > 0 || !email.trim();
  const complete = normalizeAuthCodeValue(code, codeLength).length === codeLength;

  return (
    <div
      className="icedr-auth-code-panel"
      data-complete={complete ? "true" : undefined}
      data-invalid={invalid ? "true" : undefined}
      style={{
        "--auth-code-border": palette.hairline,
        "--auth-code-focus": palette.focusOutline ?? palette.primary,
        "--auth-code-ink": palette.ink,
        "--auth-code-muted": palette.subtle,
        "--auth-code-primary": palette.primaryHover,
        "--auth-code-surface": palette.surface2,
        "--auth-code-tertiary": palette.tertiary,
      } as CSSProperties}
    >
      <div className="icedr-auth-code-recipient">
        <span className="icedr-truncate">
          {onBack && email.trim()
            ? maskEmail(email)
            : t("auth.verificationCode")}
        </span>
        {onBack ? (
          <button className="icedr-auth-code-change" type="button" disabled={busy} onClick={onBack}>
            {t("auth.changeResetEmail")}
          </button>
        ) : null}
      </div>

      <AuthCodeInput
        ariaLabel={t("auth.codeDigitLabel")}
        busy={busy}
        code={code}
        codeLength={codeLength}
        invalid={invalid}
        onChange={onChange}
        onComplete={email.trim() ? onComplete : undefined}
        palette={palette}
      />

      {invalid && errorText ? (
        <span className="icedr-auth-code-error" role="alert">
          {errorText}
        </span>
      ) : null}

      <button
        type="button"
        disabled={resendDisabled}
        onClick={onResend}
        className="icedr-auth-resend"
      >
        <span>
          {resetCooldown > 0
            ? t("auth.resendRemaining", {
                seconds: resetCooldown,
              })
            : t("auth.resendCode")}
        </span>
      </button>
    </div>
  );
}


export function AuthPasswordStrengthHint({
  palette,
  password,
}: {
  palette: Palette;
  password: string;
}) {
  const t = useTranslations();
  const strength = getPasswordStrength(password, palette);

  return (
    <MotionPresence show={Boolean(password)} preset="surface">
      <div
        role="meter"
        aria-label={t("auth.passwordStrengthLabel")}
        aria-valuemin={0}
        aria-valuemax={4}
        aria-valuenow={strength.score}
        aria-valuetext={`${t(strength.labelKey)} — ${t(strength.hintKey)}`}
        className="icedr-auth-password-meter"
        style={{
          "--auth-password-bar": strength.barColor,
          "--auth-password-dot": strength.dotColor,
          "--auth-password-muted": palette.subtle,
          "--auth-password-text": strength.textColor,
          "--auth-password-track": strength.trackColor,
          "--auth-password-width": `${strength.score * 25}%`,
        } as CSSProperties}
      >
        <div className="icedr-auth-password-track" aria-hidden="true">
          <span className="icedr-auth-password-fill" />
        </div>
        <div className="icedr-auth-password-copy">
          <span className="icedr-auth-password-label">
            <span aria-hidden="true" />
            {t(strength.labelKey)}
          </span>
          <span>{t(strength.hintKey)}</span>
        </div>
      </div>
    </MotionPresence>
  );
}

export function AuthCurrentUserRow({
  busy,
  currentUser,
  onLogout,
  palette,
}: {
  busy: boolean;
  currentUser: AuthUser;
  onLogout: () => void;
  palette: Palette;
}) {
  const t = useTranslations();
  const displayName = currentUser.displayName?.trim();
  const primary = displayName || currentUser.email;
  const showEmail = Boolean(displayName && displayName !== currentUser.email);

  return (
    <div
      className="icedr-auth-current-user"
      style={{
        "--auth-current-border": palette.hairline,
        "--auth-current-icon": palette.primaryHover,
        "--auth-current-ink": palette.ink,
        "--auth-current-muted": palette.subtle,
        "--auth-current-selected": palette.selected,
      } as CSSProperties}
    >
      <div className="icedr-auth-current-main">
        <AppUserAvatar
          className="icedr-auth-current-avatar"
          fallbackClassName="icedr-auth-current-avatar-fallback"
          label={primary}
          size="sm"
          src={currentUser.avatarUrl}
        />
        <span className="icedr-auth-current-copy">
          <span className="icedr-truncate">{primary}</span>
          {showEmail ? <span className="icedr-truncate">{currentUser.email}</span> : null}
        </span>
      </div>
      <button className="icedr-auth-current-action" type="button" disabled={busy} onClick={onLogout}>
        {t("auth.logout")}
      </button>
    </div>
  );
}

function maskEmail(email: string) {
  const trimmed = email.trim();
  const [local, domain] = trimmed.split("@");
  if (!local || !domain) return email.trim();

  const maskedLocal = local.length === 1 ? "*" : local.length === 2 ? `${local[0]}*` : `${local[0]}${"*".repeat(Math.max(2, local.length - 2))}${local.slice(-1)}`;
  const [domainName, ...suffixParts] = domain.split(".");
  const suffix = suffixParts.join(".");
  const maskedDomain = domainName ? `${domainName[0]}***` : "***";

  return `${maskedLocal}@${maskedDomain}${suffix ? `.${suffix}` : ""}`;
}

function getPasswordStrength(password: string, palette: Palette) {
  const lengthScore = password.length >= 14 ? 2 : password.length >= 10 ? 1 : 0;
  const varietyScore = [/[a-z]/.test(password) || /[A-Z]/.test(password), /[0-9]/.test(password), /[^A-Za-z0-9]/.test(password)].filter(Boolean).length;
  const mixedCaseBonus = /[a-z]/.test(password) && /[A-Z]/.test(password) ? 1 : 0;
  const rawScore = Math.min(4, Math.max(1, lengthScore + varietyScore + mixedCaseBonus));
  const trackColor = `color-mix(in srgb, ${palette.subtle} 16%, transparent)`;

  if (rawScore >= 4) {
    return {
      barColor: `linear-gradient(90deg, ${palette.primary} 0%, ${palette.success} 100%)`,
      dotColor: palette.success,
      hintKey: "auth.passwordStrengthHintStrong",
      labelKey: "auth.passwordStrengthStrong",
      score: 4,
      textColor: palette.successText ?? "var(--ui-success-text)",
      trackColor,
    };
  }

  if (rawScore === 3) {
    return {
      barColor: `linear-gradient(90deg, ${palette.primary} 0%, ${palette.primaryHover} 100%)`,
      dotColor: palette.primaryHover,
      hintKey: "auth.passwordStrengthHintGood",
      labelKey: "auth.passwordStrengthGood",
      score: 3,
      textColor: palette.primaryText ?? "var(--ui-accent-text)",
      trackColor,
    };
  }

  if (rawScore === 2) {
    return {
      barColor: `linear-gradient(90deg, ${palette.secure} 0%, ${palette.warning} 100%)`,
      dotColor: palette.warning,
      hintKey: "auth.passwordStrengthHintFair",
      labelKey: "auth.passwordStrengthFair",
      score: 2,
      textColor: palette.warningText ?? "var(--ui-warning-text)",
      trackColor,
    };
  }

  return {
    barColor: `linear-gradient(90deg, ${palette.danger} 0%, ${palette.warning} 100%)`,
    dotColor: palette.danger,
    hintKey: "auth.passwordStrengthHintWeak",
    labelKey: "auth.passwordStrengthWeak",
    score: 1,
    textColor: palette.dangerText ?? "var(--ui-danger-text)",
    trackColor,
  };
}
