"use client";

import { Button } from "@heroui/react";
import { forwardRef, useId, type KeyboardEventHandler, type ReactNode } from "react";
import { AppTooltip, type AppTooltipPlacement } from "./app-tooltip";
import { cn } from "./cn";
import type { Palette } from "@/features/file/model";

export type ToolButtonProps = {
  active?: boolean;
  "aria-controls"?: string;
  "aria-expanded"?: boolean;
  "aria-haspopup"?: boolean | "dialog" | "grid" | "listbox" | "menu" | "tree" | "false" | "true";
  "aria-label"?: string;
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
  disabledReason?: string;
  isDisabled?: boolean;
  isPending?: boolean;
  label: string;
  onClick?: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
  onPress?: () => void;
  palette: Palette;
  size?: "sm" | "md" | "lg";
  showLabel?: boolean;
  tone?: "neutral" | "accent" | "danger" | "success";
  tooltipPlacement?: AppTooltipPlacement;
  type?: "button" | "submit" | "reset";
  visual?: "quiet" | "surface" | "solid";
};

export const ToolButton = forwardRef<HTMLButtonElement, ToolButtonProps>(function ToolButton(
  {
    active,
    "aria-controls": ariaControls,
    "aria-expanded": ariaExpanded,
    "aria-haspopup": ariaHasPopup,
    "aria-label": ariaLabelProp,
    children,
    className,
    disabled,
    disabledReason,
    isDisabled,
    isPending,
    label,
    onClick,
    onKeyDown,
    onPress,
    palette,
    size = "md",
    showLabel = false,
    tone = "neutral",
    tooltipPlacement,
    type = "button",
    visual = "quiet",
  },
  ref,
) {
  const toneColor =
    tone === "danger"
      ? (palette.dangerText ?? palette.danger)
      : tone === "success"
        ? (palette.successText ?? palette.success)
        : (palette.primaryText ?? palette.primaryHover);
  const activeColor = tone === "neutral" ? palette.ink : toneColor;
  const surfaceBg = palette.surface1;
  const descriptionId = useId();
  const unavailableReason = (disabled || isDisabled) ? disabledReason : undefined;
  const solid = visual === "solid";
  const solidColor =
    tone === "danger"
      ? "var(--ui-danger-solid, #dc2626)"
      : tone === "success"
        ? "var(--ui-success-solid, #15803d)"
        : palette.primary;
  const solidInk = tone === "danger" ? "var(--ui-on-danger, #ffffff)" : palette.onPrimary;
  const solidHoverBg =
    tone === "danger"
      ? "var(--ui-danger-solid-hover, #b91c1c)"
      : tone === "success"
        ? "var(--ui-success-solid-hover, #166534)"
        : palette.primaryHover;
  const handlePress = () => {
    if (onClick) onClick();
    else onPress?.();
  };

  return (
    <>
      <AppTooltip content={unavailableReason ? `${label}: ${unavailableReason}` : label} isDisabled={showLabel && !unavailableReason} palette={palette} placement={tooltipPlacement}>
        <Button
          aria-controls={ariaControls}
          aria-describedby={unavailableReason ? descriptionId : undefined}
          aria-expanded={ariaExpanded}
          aria-haspopup={ariaHasPopup}
          aria-label={ariaLabelProp ?? label}
          aria-pressed={active}
          className={cn("icedr-tool-button", `icedr-tool-button-${size}`, `icedr-tool-button-${visual}`, showLabel && "icedr-tool-button-labeled", active && "is-active", className)}
          data-active={active ? "true" : undefined}
          data-tone={tone}
          data-visual={visual}
          isDisabled={disabled || isDisabled}
          isPending={isPending}
          isIconOnly={!showLabel}
          onKeyDown={onKeyDown}
          onPress={handlePress}
          ref={ref}
          style={{
            "--tool-bg": solid ? solidColor : visual === "surface" ? surfaceBg : "transparent",
            "--tool-border": solid ? solidColor : visual === "surface" ? palette.controlBorder : "transparent",
            "--tool-active-bg": tone === "neutral" ? palette.surface3 : `color-mix(in srgb, ${toneColor} 14%, ${palette.surface2})`,
            "--tool-active-border": palette.hairlineStrong,
            "--tool-active-color": activeColor,
            "--tool-active-shadow": `inset 0 0 0 1px ${palette.hairline}`,
            "--tool-color": solid ? solidInk : tone !== "neutral" ? toneColor : active ? palette.ink : (showLabel ? palette.muted : palette.subtle),
            "--tool-focus": palette.focusOutline ?? "var(--ui-focus-outline)",
            "--tool-hover-bg": solid ? solidHoverBg : palette.surface2,
            "--tool-hover-border": solid ? solidColor : visual === "surface" ? palette.controlBorder : palette.hairline,
            "--tool-hover-color": solid ? solidInk : tone !== "neutral" ? toneColor : palette.ink,
          } as React.CSSProperties}
          type={type}
          variant="ghost"
        >
          {children}
          {showLabel ? <span className="icedr-tool-button-label">{label}</span> : null}
        </Button>
      </AppTooltip>
      {unavailableReason ? <span className="icedr-sr-only" id={descriptionId}>{unavailableReason}</span> : null}
    </>
  );
});
