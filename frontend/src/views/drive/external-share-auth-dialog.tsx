"use client";

import { useId, useState } from "react";
import { AuthCodeInput } from "@/components/auth/auth-code-input";
import {
  AppDialogBody,
  AppDialogHeader,
  AppDialogHeaderBadge,
  AppDialogShell,
  AppDialogTitle,
} from "@/components/ui/app-dialog-shell";
import { MotionPresence } from "@/components/ui/motion";
import { SegmentedToolGroup } from "@/components/ui/segmented-tool-group";
import { isValidEmailAddress } from "@/features/auth/auth-input-validation";
import {
  formatFileSize,
  sumDriveItemSizes,
  type DriveItem,
  type Locale,
  type Palette,
} from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import {
  AuthField,
  AuthInput,
  AuthPrimaryButton,
  AuthStatusNotice,
  type AuthNoticeStatus,
} from "./auth-form-primitives";
import { ItemIcon, LocalIcon, ToolButton } from "./drive-primitives";

type AccessPolicyExperience = {
  bypassPerksAvailable?: boolean;
  hasSpeedLimit: boolean;
  label: string;
  sessionLabel: string;
  speedLabel: string;
  waitSeconds: number;
};

type VisitorAccessAction = "download" | "preview";
type AuthMethod = "account" | "email" | "passcode";
type VisitorStage =
  | "choose"
  | "passcode"
  | "email"
  | "code"
  | "verified"
  | "waiting"
  | "download";

export function ShareAuthDialog({
  accessExperience,
  accessItem,
  accountConfigured,
  action,
  allowEmailAuth = true,
  authMethod,
  busy,
  code,
  email,
  emailStatus,
  locale,
  onAccountAuth,
  onChangeEmail,
  onClose,
  onCodeChange,
  onComplete,
  onContinue,
  onEmailChange,
  onMethodChange,
  onPasscodeChange,
  onResendCode,
  onSendCode,
  onVerifyCode,
  onVerifyPasscode,
  open,
  palette,
  passcode = "",
  passcodeStatus = null,
  remaining,
  requiresPasscode = false,
  sendCooldownSeconds,
  sourceItems,
  stage,
  verifyCooldownSeconds,
}: {
  accessExperience: AccessPolicyExperience;
  accessItem: DriveItem | null;
  accountConfigured: boolean;
  action: VisitorAccessAction;
  allowEmailAuth?: boolean;
  authMethod: AuthMethod;
  busy: boolean;
  code: string;
  email: string;
  emailStatus: AuthNoticeStatus | null;
  locale: Locale;
  onAccountAuth: () => void;
  onChangeEmail: () => void;
  onClose: () => void;
  onCodeChange: (value: string) => void;
  onComplete: () => void;
  onContinue: () => void;
  onEmailChange: (value: string) => void;
  onMethodChange: (method: AuthMethod) => void;
  onPasscodeChange?: (value: string) => void;
  onResendCode: () => void;
  onSendCode: () => void;
  onVerifyCode: (value?: string) => void;
  onVerifyPasscode?: () => void;
  open: boolean;
  palette: Palette;
  passcode?: string;
  passcodeStatus?: AuthNoticeStatus | null;
  remaining: number;
  requiresPasscode?: boolean;
  sendCooldownSeconds: number;
  sourceItems: DriveItem[];
  stage: VisitorStage;
  verifyCooldownSeconds: number;
}) {
  const t = useTranslations();
  const headingId = useId();
  const passcodeInputId = useId();
  const [showPasscode, setShowPasscode] = useState(false);

  const experience: AccessPolicyExperience = {
    ...accessExperience,
    waitSeconds: remaining,
  };
  const canSendCode =
    isValidEmailAddress(email.trim()) && !busy && sendCooldownSeconds <= 0;
  const canVerifyCode = code.length === 6 && !busy && verifyCooldownSeconds <= 0;
  const canVerifyPasscode = passcode.trim().length >= 4 && !busy;

  const effectiveAuthMethod: AuthMethod = requiresPasscode
    ? authMethod === "account" && !accountConfigured && !allowEmailAuth
      ? "account"
      : "passcode"
    : allowEmailAuth
      ? authMethod === "passcode"
        ? "email"
        : authMethod
      : "account";

  const showAuthMethodSelector =
    !requiresPasscode &&
    allowEmailAuth &&
    (stage === "choose" || stage === "email" || stage === "code");
  const actionLabel =
    action === "download" ? t("actions.download") : t("share.openPreview");

  const activeStepIndex =
    stage === "download"
      ? 2
      : stage === "verified" || stage === "waiting"
        ? 1
        : 0;

  return (
    <AppDialogShell
      aria-labelledby={headingId}
      className="icedr-external-share-auth-dialog"
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      onOpenChange={(nextOpen) => !nextOpen && !busy && onClose()}
      open={open}
      palette={palette}
      size="sm"
    >
      <AppDialogHeader>
        <div className="icedr-dialog-heading">
          <AppDialogHeaderBadge tone="accent">
            {accessItem ? (
              <ItemIcon item={accessItem} palette={palette} size={18} />
            ) : (
              <LocalIcon
                name={
                  requiresPasscode
                    ? "key"
                    : action === "download"
                      ? "download"
                      : "visible"
                }
                size={17}
              />
            )}
          </AppDialogHeaderBadge>
          <div className="icedr-dialog-heading-copy">
            <AppDialogTitle className="icedr-truncate" id={headingId}>
              {accessItem?.name ?? actionLabel}
            </AppDialogTitle>
            <span className="icedr-dialog-subtitle icedr-truncate">
              {accessItem
                ? formatFileSize(sumDriveItemSizes([accessItem], sourceItems), locale)
                : actionLabel}
            </span>
          </div>
        </div>
        <ToolButton
          label={t("app.close")}
          onClick={onClose}
          palette={palette}
          size="sm"
          visual="quiet"
        >
          <LocalIcon name="cross" size={16} />
        </ToolButton>
      </AppDialogHeader>

      <AppDialogBody>
        <div className="icedr-dialog-stack">
          <nav
            aria-label={t("share.authProgress")}
            className="external-share-auth-steps"
          >
            <ol className="external-share-auth-step-list">
              {(
                [
                  t("share.authStepVerify"),
                  t("share.authStepPolicy"),
                  t("share.authStepReady"),
                ] as const
              ).map((stepLabel, idx) => (
                <li
                  aria-current={activeStepIndex === idx ? "step" : undefined}
                  className="external-share-auth-step"
                  data-state={
                    idx < activeStepIndex
                      ? "done"
                      : idx === activeStepIndex
                        ? "active"
                        : "todo"
                  }
                  key={stepLabel}
                >
                  <span className="external-share-auth-step-index" aria-hidden="true">
                    {idx < activeStepIndex ? "✓" : idx + 1}
                  </span>
                  <span className="icedr-truncate">{stepLabel}</span>
                </li>
              ))}
            </ol>
          </nav>

          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <span
              style={{
                color: palette.ink,
                fontWeight: "var(--font-weight-semibold)",
              }}
            >
              {t("share.visitorAccessTitle")}
            </span>
            <AuthStatusNotice
              palette={palette}
              status={{
                message: requiresPasscode
                  ? t("share.passcodeAccessHint")
                  : allowEmailAuth
                    ? t("share.visitorAccessHint")
                    : t("share.accountRequired"),
                tone: "info",
              }}
            />
          </div>

          {showAuthMethodSelector ? (
            <SegmentedToolGroup
              ariaLabel={`${t("share.accountLogin")} / ${t("share.temporaryEmail")}`}
              className="external-share-auth-methods"
              onChange={(val) => onMethodChange(val)}
              options={[
                {
                  icon: <LocalIcon name="user_check" size={17} />,
                  label: t("share.accountLogin"),
                  value: "account",
                },
                {
                  icon: <LocalIcon name="mail" size={17} />,
                  label: t("share.temporaryEmail"),
                  value: "email",
                },
              ]}
              palette={palette}
              showLabels
              value={effectiveAuthMethod === "account" ? "account" : "email"}
            />
          ) : null}

          {accessExperience.bypassPerksAvailable &&
          effectiveAuthMethod !== "account" &&
          stage !== "verified" &&
          stage !== "waiting" &&
          stage !== "download" ? (
            <div className="external-share-perk-hint">
              <LocalIcon name="shield" size={14} />
              <span>{t("share.accountBypassPerks")}</span>
            </div>
          ) : null}

          {effectiveAuthMethod === "email" && emailStatus ? (
            <AuthStatusNotice palette={palette} status={emailStatus} />
          ) : null}

          {effectiveAuthMethod === "passcode" && passcodeStatus ? (
            <AuthStatusNotice palette={palette} status={passcodeStatus} />
          ) : null}

          <MotionPresence
            preset="surface"
            show={
              effectiveAuthMethod === "passcode" &&
              (stage === "passcode" || stage === "choose")
            }
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (canVerifyPasscode) onVerifyPasscode?.();
              }}
              style={{ display: "flex", flexDirection: "column", gap: "12px" }}
            >
              <AuthField label={t("share.passcodePrompt")} palette={palette} required>
                <div className="external-share-passcode-input-wrap">
                  <AuthInput
                    autoCapitalize="none"
                    autoComplete="off"
                    autoCorrect="off"
                    enterKeyHint="done"
                    id={passcodeInputId}
                    name="share_passcode"
                    onChange={(event) => onPasscodeChange?.(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.keyCode === 229) {
                        event.stopPropagation();
                      }
                    }}
                    palette={palette}
                    placeholder={t("share.passcodePlaceholder")}
                    required
                    spellCheck={false}
                    type={showPasscode ? "text" : "password"}
                    value={passcode}
                  />
                  <button
                    aria-label={t("auth.showPassword")}
                    aria-pressed={showPasscode}
                    className="external-share-passcode-toggle"
                    onClick={() => setShowPasscode((curr) => !curr)}
                    type="button"
                  >
                    <LocalIcon
                      name={showPasscode ? "eye_off" : "visible"}
                      size={16}
                    />
                  </button>
                </div>
              </AuthField>
              <AuthPrimaryButton
                busy={busy}
                disabled={!canVerifyPasscode}
                icon="key"
                palette={palette}
                type="submit"
              >
                {busy ? t("auth.working") : t("share.unlockWithPasscode")}
              </AuthPrimaryButton>
            </form>
          </MotionPresence>

          <MotionPresence
            preset="surface"
            show={effectiveAuthMethod === "account" && stage === "choose"}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <AuthStatusNotice
                palette={palette}
                status={{
                  message: accountConfigured
                    ? t("share.icaConfigured")
                    : t("share.icaUnavailable"),
                  tone: accountConfigured ? "success" : "info",
                }}
              />
              <div
                style={{
                  display: "grid",
                  gap: "8px",
                  gridTemplateColumns: "1fr",
                }}
              >
                <AuthPrimaryButton
                  busy={busy}
                  disabled={busy}
                  icon="key"
                  onClick={onAccountAuth}
                  palette={palette}
                >
                  {accountConfigured ? t("share.useIcaIdentity") : t("auth.login")}
                </AuthPrimaryButton>
              </div>
            </div>
          </MotionPresence>

          <MotionPresence
            preset="surface"
            show={effectiveAuthMethod === "email" && stage === "email"}
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (canSendCode) onSendCode();
              }}
              style={{ display: "flex", flexDirection: "column", gap: "12px" }}
            >
              <AuthField label={t("share.emailPrompt")} palette={palette} required>
                <AuthInput
                  autoCapitalize="none"
                  autoComplete="email"
                  autoCorrect="off"
                  enterKeyHint="next"
                  name="visitor_email"
                  onChange={(event) => onEmailChange(event.target.value)}
                  palette={palette}
                  placeholder={t("share.emailPlaceholder")}
                  spellCheck={false}
                  type="email"
                  value={email}
                />
              </AuthField>
              <AuthPrimaryButton
                busy={busy}
                disabled={!canSendCode}
                icon="mail"
                palette={palette}
                type="submit"
              >
                {busy ? t("auth.working") : t("share.sendCode")}
              </AuthPrimaryButton>
            </form>
          </MotionPresence>

          <MotionPresence
            preset="surface"
            show={effectiveAuthMethod === "email" && stage === "code"}
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (canVerifyCode) onVerifyCode();
              }}
              style={{ display: "flex", flexDirection: "column", gap: "12px" }}
            >
              <AuthField label={t("share.codePrompt")} palette={palette} required>
                <AuthCodeInput
                  ariaLabel={t("share.codePrompt")}
                  busy={busy || verifyCooldownSeconds > 0}
                  code={code}
                  codeLength={6}
                  digitsOnly
                  invalid={emailStatus?.tone === "error"}
                  onChange={onCodeChange}
                  onComplete={(value) => {
                    if (!busy && verifyCooldownSeconds <= 0) onVerifyCode(value);
                  }}
                  palette={palette}
                />
              </AuthField>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "8px",
                  justifyContent: "flex-end",
                }}
              >
                <ToolButton
                  disabled={busy}
                  label={t("auth.changeResetEmail")}
                  onClick={onChangeEmail}
                  palette={palette}
                  showLabel
                  size="sm"
                  type="button"
                  visual="surface"
                >
                  <LocalIcon name="arrow_left" size={15} />
                </ToolButton>
                <ToolButton
                  disabled={busy || sendCooldownSeconds > 0}
                  label={t("auth.resendCode")}
                  onClick={onResendCode}
                  palette={palette}
                  showLabel
                  size="sm"
                  type="button"
                  visual="surface"
                >
                  <LocalIcon name="send" size={15} />
                </ToolButton>
              </div>
              <AuthPrimaryButton
                busy={busy}
                disabled={!canVerifyCode}
                icon="key"
                palette={palette}
                type="submit"
              >
                {busy ? t("auth.working") : t("share.verifyCode")}
              </AuthPrimaryButton>
            </form>
          </MotionPresence>

          <MotionPresence preset="surface" show={stage === "verified"}>
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <AuthStatusNotice
                palette={palette}
                status={{
                  message: t("share.verificationSucceeded", {
                    identity: experience.label,
                  }),
                  tone: "success",
                }}
              />
              <span
                style={{ color: palette.subtle, fontSize: "var(--text-ui-xs)" }}
              >
                {experience.waitSeconds > 0
                  ? t("share.nextWait", {
                      seconds: experience.waitSeconds,
                    })
                  : t("share.ready")}
              </span>
              <span
                style={{ color: palette.subtle, fontSize: "var(--text-ui-xs)" }}
              >
                {t("share.speedValue", {
                  speed: experience.speedLabel,
                })}{" "}
                / {experience.sessionLabel}
              </span>
              <AuthPrimaryButton
                icon="download"
                onClick={onContinue}
                palette={palette}
              >
                {t("share.continue")}
              </AuthPrimaryButton>
            </div>
          </MotionPresence>

          <MotionPresence preset="surface" show={stage === "waiting"}>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <AuthStatusNotice
                live="off"
                palette={palette}
                role="timer"
                status={{
                  message: t("share.preparing", {
                    seconds: remaining,
                  }),
                  tone: "info",
                }}
              />
              {remaining === 10 || remaining === 5 || remaining === 1 ? (
                <span aria-live="polite" className="icedr-sr-only" role="status">
                  {t("share.preparing", { seconds: remaining })}
                </span>
              ) : null}
            </div>
          </MotionPresence>

          <MotionPresence preset="surface" show={stage === "download"}>
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <AuthStatusNotice
                palette={palette}
                status={{
                  message: !experience.hasSpeedLimit
                    ? t("share.ready")
                    : t("share.speedValue", {
                        speed: experience.speedLabel,
                      }),
                  tone: "success",
                }}
              />
              <AuthPrimaryButton
                busy={busy}
                disabled={busy}
                icon={action === "download" ? "download" : "visible"}
                onClick={onComplete}
                palette={palette}
              >
                {actionLabel}
              </AuthPrimaryButton>
            </div>
          </MotionPresence>
        </div>
      </AppDialogBody>
    </AppDialogShell>
  );
}
