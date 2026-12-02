"use client";

import { useId } from "react";
import { AuthCodeInput } from "@/components/auth/auth-code-input";
import { Modal } from "@heroui/react";
import { AppDialogShell } from "@/components/ui/app-dialog-shell";
import { MotionPresence } from "@/components/ui/motion";
import { SegmentedToolGroup } from "@/components/ui/segmented-tool-group";
import { isValidEmailAddress } from "@/features/auth/auth-input-validation";
import { formatFileSize, sumDriveItemSizes, type DriveItem, type Locale, type Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import { AuthField, AuthInput, AuthPrimaryButton, AuthStatusNotice, type AuthNoticeStatus } from "./auth-form-primitives";
import { ItemIcon, LocalIcon, ToolButton } from "./drive-primitives";

type AccessPolicyExperience = {
  hasSpeedLimit: boolean;
  label: string;
  waitSeconds: number;
  speedLabel: string;
  sessionLabel: string;
};

type VisitorAccessAction = "download" | "preview";
type AuthMethod = "account" | "email";
type VisitorStage = "choose" | "email" | "code" | "verified" | "waiting" | "download";

export function ShareAuthDialog({
  accessExperience,
  accessItem,
  action,
  accountConfigured,
  allowEmailAuth = true,
  authMethod,
  busy,
  code,
  email,
  emailStatus,
  locale,
  onAccountAuth,
  onChangeEmail,
  onCodeChange,
  onClose,
  onComplete,
  onContinue,
  onEmailChange,
  onMethodChange,
  onResendCode,
  onSendCode,
  onVerifyCode,
  open,
  palette,
  remaining,
  sendCooldownSeconds,
  sourceItems,
  stage,
  verifyCooldownSeconds,
}: {
  accessExperience: AccessPolicyExperience;
  accessItem: DriveItem | null;
  action: VisitorAccessAction;
  accountConfigured: boolean;
  allowEmailAuth?: boolean;
  authMethod: AuthMethod;
  busy: boolean;
  code: string;
  email: string;
  emailStatus: AuthNoticeStatus | null;
  locale: Locale;
  onAccountAuth: () => void;
  onChangeEmail: () => void;
  onCodeChange: (value: string) => void;
  onClose: () => void;
  onComplete: () => void;
  onContinue: () => void;
  onEmailChange: (value: string) => void;
  onMethodChange: (method: AuthMethod) => void;
  onResendCode: () => void;
  onSendCode: () => void;
  onVerifyCode: (value?: string) => void;
  open: boolean;
  palette: Palette;
  remaining: number;
  sendCooldownSeconds: number;
  sourceItems: DriveItem[];
  stage: VisitorStage;
  verifyCooldownSeconds: number;
}) {
  const t = useTranslations();
  const headingId = useId();
  const experience: AccessPolicyExperience = {
    ...accessExperience,
    waitSeconds: remaining,
  };
  const canSendCode = isValidEmailAddress(email.trim()) && !busy && sendCooldownSeconds <= 0;
  const canVerifyCode = code.length === 6 && !busy && verifyCooldownSeconds <= 0;
  const effectiveAuthMethod: AuthMethod = allowEmailAuth ? authMethod : "account";
  const showAuthMethodSelector =
    allowEmailAuth && (stage === "choose" || stage === "email" || stage === "code");
  const actionLabel = action === "download" ? t("actions.download") : t("share.openPreview");

  return (
    <AppDialogShell
      aria-labelledby={headingId}
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      open={open}
      onOpenChange={(nextOpen) => !nextOpen && !busy && onClose()}
      palette={palette}
      size="sm"
      style={{ maxWidth: "420px", overflow: "hidden" }}
    >
          <Modal.Header
            style={{
              borderBottomWidth: "1px",
              borderColor: palette.hairline,
              paddingInline: "16px",
              paddingBlock: "12px",
            }}
          >
            <div
              style={{
                alignItems: "center",
                display: "flex",
                justifyContent: "space-between",
                gap: "12px",
                width: "100%",
              }}
            >
              <div
                style={{
                  alignItems: "center",
                  display: "flex",
                  gap: "12px",
                  minWidth: "0px",
                }}
              >
                {accessItem ? (
                  <ItemIcon item={accessItem} palette={palette} size={18} />
                ) : (
                  <LocalIcon name={action === "download" ? "download" : "visible"} size={18} color={palette.primaryText ?? palette.primaryHover} />
                )}
                <div style={{ minWidth: "0px" }}>
                  <Modal.Heading id={headingId} className="icedr-truncate" style={{ fontWeight: "var(--font-weight-semibold)" }}>
                    {accessItem?.name ?? actionLabel}
                  </Modal.Heading>
                  <span style={{ color: palette.subtle, fontSize: "var(--text-ui-xs)", marginTop: "4px" }}>
                    {accessItem ? formatFileSize(sumDriveItemSizes([accessItem], sourceItems), locale) : actionLabel}
                  </span>
                </div>
              </div>
              <ToolButton label={t("app.close")} palette={palette} onClick={onClose}>
                <LocalIcon name="cross" size={17} />
              </ToolButton>
            </div>
          </Modal.Header>

          <Modal.Body style={{ padding: "16px" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                <span style={{ color: palette.ink, fontWeight: "var(--font-weight-semibold)" }}>{t("share.visitorAccessTitle")}</span>
                <AuthStatusNotice
                  palette={palette}
                  status={{
                    message: allowEmailAuth ? t("share.visitorAccessHint") : t("share.accountRequired"),
                    tone: "info",
                  }}
                />
              </div>

              {showAuthMethodSelector ? (
                <SegmentedToolGroup
                  showLabels
                  className="external-share-auth-methods"
                  ariaLabel={`${t("share.accountLogin")} / ${t("share.temporaryEmail")}`}
                  onChange={onMethodChange}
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
                  value={effectiveAuthMethod}
                />
              ) : null}

              {effectiveAuthMethod === "email" && emailStatus ? (
                <AuthStatusNotice palette={palette} status={emailStatus} />
              ) : null}

              <MotionPresence show={effectiveAuthMethod === "account" && stage === "choose"} preset="surface">
                <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                  <AuthStatusNotice
                    palette={palette}
                    status={{
                      message: accountConfigured ? t("share.icaConfigured") : t("share.icaUnavailable"),
                      tone: accountConfigured ? "success" : "info",
                    }}
                  />
                  <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: "8px" }}>
                    <AuthPrimaryButton
                      icon="key"
                      palette={palette}
                      disabled={busy}
                      busy={busy}
                      onClick={onAccountAuth}
                    >
                      {accountConfigured ? t("share.useIcaIdentity") : t("auth.login")}
                    </AuthPrimaryButton>
                  </div>
                </div>
              </MotionPresence>

              <MotionPresence show={effectiveAuthMethod === "email" && stage === "email"} preset="surface">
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
                      palette={palette}
                      placeholder={t("share.emailPlaceholder")}
                      spellCheck={false}
                      type="email"
                      value={email}
                      onChange={(event) => onEmailChange(event.target.value)}
                    />
                  </AuthField>
                  <AuthPrimaryButton
                    icon="mail"
                    palette={palette}
                    disabled={!canSendCode}
                    busy={busy}
                    type="submit"
                  >
                    {busy ? t("auth.working") : t("share.sendCode")}
                  </AuthPrimaryButton>
                </form>
              </MotionPresence>

              <MotionPresence show={effectiveAuthMethod === "email" && stage === "code"} preset="surface">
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
                      palette={palette}
                      onChange={onCodeChange}
                      onComplete={(value) => { if (!busy && verifyCooldownSeconds <= 0) onVerifyCode(value); }}
                    />
                  </AuthField>
                  <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: "8px" }}>
                    <ToolButton showLabel
                      label={t("auth.changeResetEmail")}
                      palette={palette}
                      disabled={busy}
                      onClick={onChangeEmail}
                      size="sm"
                      type="button"
                      visual="surface"
                    >
                      <LocalIcon name="arrow_left" size={15} />
                    </ToolButton>
                    <ToolButton showLabel
                      label={t("auth.resendCode")}
                      palette={palette}
                      disabled={busy || sendCooldownSeconds > 0}
                      onClick={onResendCode}
                      size="sm"
                      type="button"
                      visual="surface"
                    >
                      <LocalIcon name="send" size={15} />
                    </ToolButton>
                  </div>
                  <AuthPrimaryButton
                    icon="key"
                    palette={palette}
                    disabled={!canVerifyCode}
                    busy={busy}
                    type="submit"
                  >
                    {busy ? t("auth.working") : t("share.verifyCode")}
                  </AuthPrimaryButton>
                </form>
              </MotionPresence>

              <MotionPresence show={stage === "verified"} preset="surface">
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
                  <span style={{ color: palette.subtle, fontSize: "var(--text-ui-xs)" }}>
                    {experience.waitSeconds > 0
                      ? t("share.nextWait", {
                          seconds: experience.waitSeconds,
                        })
                      : t("share.ready")}
                  </span>
                  <span style={{ color: palette.subtle, fontSize: "var(--text-ui-xs)" }}>
                    {t("share.speedValue", {
                      speed: experience.speedLabel,
                    })}{" "}
                    / {experience.sessionLabel}
                  </span>
                  <AuthPrimaryButton icon="download" palette={palette} onClick={onContinue}>
                    {t("share.continue")}
                  </AuthPrimaryButton>
                </div>
              </MotionPresence>

              <MotionPresence show={stage === "waiting"} preset="surface">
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
                    <span className="icedr-sr-only" aria-live="polite" role="status">
                      {t("share.preparing", { seconds: remaining })}
                    </span>
                  ) : null}
                </div>
              </MotionPresence>

              <MotionPresence show={stage === "download"} preset="surface">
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
                    palette={palette}
                    onClick={onComplete}
                  >
                    {actionLabel}
                  </AuthPrimaryButton>
                </div>
              </MotionPresence>
            </div>
          </Modal.Body>
        </AppDialogShell>
  );
}
