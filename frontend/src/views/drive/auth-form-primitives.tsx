"use client";

import { tailChase } from "ldrs";
import type { LocalIconName, Palette } from "@/features/file/model";
import { AnimatedCheckMark, LocalIcon } from "./drive-primitives";
import { Input } from "@heroui/react";
import { AppField } from "@/components/ui/app-field";
import { AppInput } from "@/components/ui/app-input";
if (typeof window !== "undefined") {
  tailChase.register();
}
export type AuthNoticeTone = "error" | "info" | "success";
export type AuthNoticeStatus = {
  message: string;
  tone: AuthNoticeTone;
};
export function AuthField({
  children,
  errorText,
  helperText,
  invalid,
  label,
  palette,
  required
}: {
  children: React.ReactNode;
  errorText?: string;
  helperText?: string;
  invalid?: boolean;
  label: string;
  palette: Palette;
  required?: boolean;
}) {
  return <AppField errorText={errorText} helperText={helperText} invalid={invalid} label={label} palette={palette} required={required}>{children}</AppField>;
}
export function AuthInput({
  className,
  invalid,
  palette,
  style: inputStyle,
  ...props
}: {
  invalid?: boolean;
  palette: Palette;
} & React.ComponentProps<typeof Input>) {
  const style = {
    "--r-height-base": "42px",
    "--r-height-md": "42px",
    ...(inputStyle as React.CSSProperties | undefined)
  } as React.CSSProperties & Record<string, string>;

  return <AppInput {...props} invalid={invalid} palette={palette} className={["icedr-r-height", className].filter(Boolean).join(" ")} style={style} />;
}
export function AuthPrimaryButton({
  busy,
  children,
  disabled,
  icon = "arrow_right",
  isDisabled,
  onClick,
  onPress,
  palette,
  type = "button",
  variant = "primary"
}: {
  busy?: boolean;
  children: React.ReactNode;
  disabled?: boolean;
  icon?: LocalIconName | null;
  isDisabled?: boolean;
  onClick?: () => void;
  onPress?: () => void;
  palette: Palette;
  type?: "button" | "submit" | "reset";
  variant?: "primary" | "secondary";
}) {
  const buttonDisabled = disabled || isDisabled || busy;
  const secondary = variant === "secondary";
  return <button type={type} disabled={buttonDisabled} aria-busy={busy} data-busy={busy ? "true" : undefined} data-disabled={buttonDisabled ? "true" : undefined} data-variant={variant} className="icedr-auth-primary-button" onClick={onClick ?? onPress} style={{
    "--auth-primary-bg": secondary ? palette.surface1 : `linear-gradient(180deg, ${palette.primary} 0%, ${palette.primaryHover} 100%)`,
    "--auth-primary-border": secondary ? palette.hairlineStrong : palette.primaryHover,
    "--auth-primary-focus": palette.focusOutline ?? palette.primary,
    "--auth-primary-hover": secondary ? palette.surface2 : palette.primaryHover,
    "--auth-primary-text": secondary ? palette.ink : palette.onPrimary
  } as React.CSSProperties}>
      <div className="icedr-auth-button-content">
        {busy ? <AuthButtonLoader /> : null}
        <span className="icedr-auth-button-label">{children}</span>
        {!busy && icon ? <LocalIcon name={icon} size={16} /> : null}
      </div>
    </button>;
}
export function AuthStatusNotice({
  live,
  palette,
  role,
  showIcon = true,
  status,
}: {
  live?: "assertive" | "off" | "polite";
  palette: Palette;
  role?: "alert" | "status" | "timer";
  showIcon?: boolean;
  status: AuthNoticeStatus;
}) {
  const tone = getAuthStatusTone(status.tone, palette);
  const resolvedRole = role ?? (status.tone === "error" ? "alert" : "status");
  const resolvedLive =
    live ?? (resolvedRole === "alert" ? "assertive" : "polite");
  return (
    <div
      role={resolvedRole}
      aria-live={resolvedLive}
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: "var(--space-2)",
        padding: "12px",
        borderRadius: "var(--radius-md)",
        background: tone.bg,
        borderWidth: "1px",
        borderColor: tone.borderColor,
        color: palette.ink,
        fontSize: "var(--text-ui-xs)",
        lineHeight: 1.5,
        boxShadow: tone.shadow,
      }}
    >
      {showIcon ? (
        status.tone === "success" ? (
          <div
            aria-hidden="true"
            style={{
              display: "flex",
              flexShrink: 0,
              alignItems: "center",
              justifyContent: "center",
              marginTop: "1px",
              color: tone.iconColor,
            }}
          >
            <AnimatedCheckMark size={16} />
          </div>
        ) : (
          <span
            aria-hidden="true"
            style={{ display: "inline-flex", flexShrink: 0, marginTop: "1px" }}
          >
            <LocalIcon name={tone.icon} size={16} color={tone.iconColor} />
          </span>
        )
      ) : null}
      <span>{status.message}</span>
    </div>
  );
}
function AuthButtonLoader() {
  return (
    <div
      aria-hidden="true"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: "20px",
        height: "20px",
        color: "currentColor",
      }}
    >
      <l-tail-chase size="18" speed="1.75" color="currentColor" />
    </div>
  );
}
function getAuthStatusTone(tone: AuthNoticeTone, palette: Palette) {
  if (tone === "error") {
    return {
      bg: `color-mix(in srgb, ${palette.danger} 12%, ${palette.surface2})`,
      borderColor: `color-mix(in srgb, ${palette.danger} 42%, ${palette.hairline})`,
      icon: "exclamation" as const,
      iconColor: palette.dangerText ?? palette.danger,
      shadow: `inset 3px 0 0 color-mix(in srgb, ${palette.danger} 72%, transparent)`,
    };
  }
  if (tone === "success") {
    return {
      bg: `color-mix(in srgb, ${palette.success} 12%, ${palette.surface2})`,
      borderColor: `color-mix(in srgb, ${palette.success} 40%, ${palette.hairline})`,
      icon: "tick" as const,
      iconColor: palette.successText ?? palette.success,
      shadow: `inset 3px 0 0 color-mix(in srgb, ${palette.success} 68%, transparent)`,
    };
  }
  return {
    bg: `color-mix(in srgb, ${palette.info} 10%, ${palette.surface2})`,
    borderColor: `color-mix(in srgb, ${palette.info} 34%, ${palette.hairline})`,
    icon: "info" as const,
    iconColor: palette.infoText ?? palette.info,
    shadow: `inset 3px 0 0 color-mix(in srgb, ${palette.info} 62%, transparent)`,
  };
}
