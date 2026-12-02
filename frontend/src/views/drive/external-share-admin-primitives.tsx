"use client";

import { AppInput } from "@/components/ui/app-input";
import { useTranslations } from "@/i18n/react";
import type { Palette, LocalIconName } from "@/features/file/model";
import {
  AnimatedCheckMark,
  LocalIcon,
  Surface,
  ToolButton,
} from "./drive-primitives";
import type { IdentityExperience } from "./external-share-admin-policy";

const buttonTypeAttr: {
  type?: "button";
} = {
  type: "button",
};

export function AdminSection({
  children,
  className,
  description,
  icon,
  palette,
  title,
}: {
  children: React.ReactNode;
  className?: string;
  description?: string;
  icon: React.ReactNode;
  palette: Palette;
  title: string;
}) {
  return (
    <Surface
      className={className}
      palette={palette}
      style={{
        padding: "16px",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "16px",
        }}
      >
        <div
          style={{
            alignItems: "flex-start",
            color: palette.ink,
            display: "flex",
            fontWeight: "var(--font-weight-bold)",
            gap: "8px",
          }}
        >
          <span
            style={{
              color: palette.primaryText ?? "var(--ui-accent-text)",
              display: "inline-flex",
              paddingTop: "2px",
            }}
          >
            {icon}
          </span>
          <span
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "3px",
              minWidth: "0px",
            }}
          >
            <span>{title}</span>
            {description ? (
              <small
                style={{
                  color: palette.muted,
                  fontSize: "var(--text-ui-xs)",
                  fontWeight: "var(--font-weight-semibold)",
                  lineHeight: "1.5",
                }}
              >
                {description}
              </small>
            ) : null}
          </span>
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "12px",
          }}
        >
          {children}
        </div>
      </div>
    </Surface>
  );
}

export function InlineConfigPanel({
  children,
  palette,
}: {
  children: React.ReactNode;
  palette: Palette;
}) {
  return (
    <div
      className="icedr-r-padding-inline-start"
      style={
        {
          "--r-padding-inline-start-base": "20px",
          "--r-padding-inline-start-md": "28px",
          borderColor: palette.hairline,
          borderLeftWidth: "1px",
          display: "flex",
          flexDirection: "column",
          gap: "12px",
        } as React.CSSProperties
      }
    >
      {children}
    </div>
  );
}

export function SettingStatusLine({
  children,
  icon,
  palette,
  tone,
}: {
  children: React.ReactNode;
  icon: LocalIconName;
  palette: Palette;
  tone: "neutral" | "risk" | "secure";
}) {
  const color =
    tone === "risk"
      ? (palette.dangerText ?? "var(--ui-danger-text)")
      : tone === "secure"
        ? (palette.successText ?? "var(--ui-success-text)")
        : palette.muted;
  return (
    <div
      style={{
        alignItems: "center",
        color,
        display: "flex",
        fontSize: "var(--text-ui-xs)",
        gap: "8px",
        lineHeight: "1.5",
      }}
    >
      <LocalIcon name={icon} size={14} />
      <span
        style={{
          color: tone === "neutral" ? palette.muted : color,
        }}
      >
        {children}
      </span>
    </div>
  );
}

export function SettingActionBar({
  canReset,
  canSave,
  onReset,
  onSave,
  palette,
  resetLabel,
  saveLabel,
  saving,
}: {
  canReset: boolean;
  canSave: boolean;
  onReset?: () => void;
  onSave: () => void;
  palette: Palette;
  resetLabel: string;
  saveLabel: string;
  saving: boolean;
}) {
  return (
    <div
      style={{
        alignItems: "center",
        display: "flex",
        gap: "8px",
        justifyContent: "flex-end",
      }}
    >
      <ToolButton
        showLabel
        disabled={saving || !canReset || !onReset}
        label={resetLabel}
        onClick={onReset}
        palette={palette}
        visual="surface"
      >
        <LocalIcon name="undo" size={16} />
      </ToolButton>
      <ToolButton
        showLabel
        disabled={saving || !canSave}
        label={saveLabel}
        onClick={onSave}
        palette={palette}
        tone={canSave ? "accent" : "neutral"}
        visual={canSave ? "solid" : "surface"}
      >
        <LocalIcon name="tick" size={16} />
      </ToolButton>
    </div>
  );
}

export function SettingItem({
  children,
  palette,
  undoAction,
}: {
  children: React.ReactNode;
  palette: Palette;
  undoAction?: () => void;
}) {
  return (
    <div
      style={{
        alignItems: "center",
        display: "flex",
        gap: "8px",
        width: "100%",
      }}
    >
      <div
        style={{
          flex: "1 1 auto",
          minWidth: "0px",
        }}
      >
        {children}
      </div>
      {undoAction ? (
        <UndoSettingButton onClick={undoAction} palette={palette} />
      ) : null}
    </div>
  );
}

export function UndoSettingButton({
  onClick,
  palette,
}: {
  onClick: () => void;
  palette: Palette;
}) {
  const t = useTranslations();
  return (
    <ToolButton
      showLabel
      label={t("admin.undo")}
      onClick={onClick}
      palette={palette}
      size="sm"
      visual="surface"
    >
      <LocalIcon name="undo" size={16} />
    </ToolButton>
  );
}

export function RadioRow({
  active,
  label,
  onClick,
  palette,
  tone,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  palette: Palette;
  tone?: "risk";
}) {
  const riskColor = palette.dangerText ?? "var(--ui-danger-text)";
  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const group = event.currentTarget.closest('[role="radiogroup"]');
    if (!group) return;
    const radios = Array.from(
      group.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'),
    );
    if (radios.length < 2) return;
    const currentIndex = radios.indexOf(event.currentTarget);
    if (currentIndex < 0) return;
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % radios.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + radios.length) % radios.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = radios.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const target = radios[nextIndex];
    target?.focus({ preventScroll: true });
    target?.click();
  };
  return (
    <button
      {...buttonTypeAttr}
      aria-checked={active}
      className="admin-radio-row icedr-has-hover icedr-has-focus-visible"
      onClick={onClick}
      onKeyDown={handleKeyDown}
      role="radio"
      tabIndex={active ? 0 : -1}
      style={
        {
          "--focus-visible-outline": "2px solid",
          "--focus-visible-outline-color":
            palette.focusOutline ?? palette.primary,
          "--focus-visible-outline-offset": "2px",
          "--hover-bg": palette.surface2,
          alignItems: "center",
          borderRadius: "var(--radius-md)",
          color: tone === "risk" ? riskColor : palette.ink,
          display: "flex",
          minHeight: "36px",
          paddingBlock: "6px",
          paddingInline: "8px",
          textAlign: "left",
          width: "100%",
        } as React.CSSProperties
      }
    >
      <span
        style={{
          alignItems: "center",
          display: "flex",
          gap: "8px",
        }}
      >
        <span
          aria-hidden="true"
          style={{
            alignItems: "center",
            borderColor: active ? palette.primary : palette.controlBorder,
            borderRadius: "100%",
            borderStyle: "solid",
            borderWidth: "1px",
            display: "inline-flex",
            flex: "0 0 auto",
            height: "18px",
            justifyContent: "center",
            width: "18px",
          }}
        >
          {active ? (
            <span
              style={{
                background: palette.primaryHover,
                borderRadius: "100%",
                display: "block",
                height: "8px",
                width: "8px",
              }}
            />
          ) : null}
        </span>
        <span>{label}</span>
        {tone === "risk" ? (
          <LocalIcon color={riskColor} name="exclamation" size={16} />
        ) : null}
      </span>
    </button>
  );
}

export function IdentityPolicyRow({
  experience,
  palette,
}: {
  experience: IdentityExperience;
  palette: Palette;
}) {
  const t = useTranslations();
  return (
    <div
      className="icedr-r-grid-template-columns"
      style={
        {
          "--r-grid-template-columns-base": "1fr",
          "--r-grid-template-columns-md": "180px repeat(3, minmax(0, 1fr))",
          alignItems: "center",
          background: "transparent",
          borderColor: palette.hairline,
          borderRadius: "var(--radius-md)",
          borderWidth: "1px",
          display: "grid",
          gap: "8px",
          padding: "12px",
        } as React.CSSProperties
      }
    >
      <span
        style={{
          color: palette.ink,
          fontWeight: "var(--font-weight-semibold)",
        }}
      >
        {experience.label}
      </span>
      <span
        style={{
          color: palette.muted,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {t("admin.waitValue", {
          seconds: experience.waitSeconds,
        })}
      </span>
      <span
        style={{
          color: palette.muted,
        }}
      >
        {experience.speedLabel}
      </span>
      <span
        style={{
          color: palette.muted,
        }}
      >
        {experience.sessionLabel}
      </span>
    </div>
  );
}

export function PolicyCheck({
  checked,
  label,
  onToggle,
  palette,
}: {
  checked: boolean;
  label: string;
  onToggle: () => void;
  palette: Palette;
}) {
  return (
    <button
      {...buttonTypeAttr}
      aria-pressed={checked}
      className="admin-policy-check icedr-has-hover icedr-has-active icedr-has-focus-visible"
      onClick={onToggle}
      style={
        {
          "--active-transform": "scale(0.99)",
          "--focus-visible-outline": "2px solid",
          "--focus-visible-outline-color":
            palette.focusOutline ?? palette.primary,
          "--focus-visible-outline-offset": "2px",
          "--hover-bg": palette.surface2,
          "--hover-transform": "translateX(1px)",
          alignItems: "center",
          borderRadius: "var(--radius-md)",
          color: palette.ink,
          display: "flex",
          minHeight: "36px",
          paddingBlock: "6px",
          paddingInline: "8px",
          textAlign: "left",
          transition:
            "background-color var(--motion-fast) var(--motion-ease), transform var(--motion-fast) var(--motion-ease)",
          width: "100%",
        } as React.CSSProperties
      }
    >
      <span
        style={{
          alignItems: "center",
          display: "flex",
          gap: "8px",
        }}
      >
        <span
          aria-hidden="true"
          style={{
            alignItems: "center",
            background: "transparent",
            borderColor: checked ? palette.primary : palette.controlBorder,
            borderRadius: "var(--radius-sm)",
            borderStyle: "solid",
            borderWidth: "1px",
            display: "inline-flex",
            flex: "0 0 auto",
            height: "20px",
            justifyContent: "center",
            transform: checked ? "scale(1)" : "scale(0.96)",
            transition:
              "background-color var(--motion-fast) var(--motion-ease), border-color var(--motion-fast) var(--motion-ease), transform var(--motion-fast) var(--motion-ease)",
            width: "20px",
          }}
        >
          {checked ? (
            <span
              style={{
                alignItems: "center",
                color: palette.primaryText ?? palette.primaryHover,
                display: "inline-flex",
                justifyContent: "center",
              }}
            >
              <AnimatedCheckMark size={13} />
            </span>
          ) : null}
        </span>
        <span>{label}</span>
      </span>
    </button>
  );
}

export function PolicyInput({
  align = "center",
  palette,
  ...props
}: React.ComponentProps<typeof AppInput> & {
  align?: "center" | "left";
  palette: Palette;
}) {
  return (
    <AppInput
      palette={palette}
      {...props}
      className="icedr-r-width icedr-has-placeholder icedr-has-hover icedr-has-focus"
      style={
        {
          "--focus-border-color": palette.focusOutline ?? palette.primary,
          "--focus-box-shadow": `0 0 0 2px ${palette.focusOutline ?? palette.focusRing}`,
          "--hover-border-color": palette.hairlineStrong,
          "--placeholder-color": palette.subtle,
          "--r-width-base": "100%",
          "--r-width-md": "168px",
          background: palette.controlSurface,
          borderColor: palette.controlBorder,
          borderRadius: "var(--radius-md)",
          borderWidth: "1px",
          color: palette.ink,
          fontVariantNumeric: "tabular-nums",
          fontWeight: "var(--font-weight-semibold)",
          height: "38px",
          paddingInline: "16px",
          textAlign: align,
          transition:
            "background-color var(--motion-base) var(--motion-ease), border-color var(--motion-base) var(--motion-ease), box-shadow var(--motion-base) var(--motion-ease)",
        } as React.CSSProperties
      }
    />
  );
}
