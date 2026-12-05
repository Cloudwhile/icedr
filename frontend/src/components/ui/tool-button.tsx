"use client";

import { Button } from "@heroui/react";
import { forwardRef, useId, type KeyboardEventHandler, type ReactNode } from "react";
import { AppTooltip, type AppTooltipPlacement } from "./app-tooltip";
import { cn } from "./cn";
import type { Palette } from "@/features/file/model";

export type ToolButtonTone = "neutral" | "accent" | "danger" | "warning" | "success";
export type ToolButtonVisual = "quiet" | "surface" | "soft" | "solid";

export type ToolButtonProps = {
  active?: boolean;
  "aria-controls"?: string;
  "aria-expanded"?: boolean;
  "aria-haspopup"?: boolean | "dialog" | "grid" | "listbox" | "menu" | "tree" | "false" | "true";
  "aria-label"?: string;
  autoFocus?: boolean;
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
  tone?: ToolButtonTone;
  tooltipPlacement?: AppTooltipPlacement;
  type?: "button" | "submit" | "reset";
  visual?: ToolButtonVisual;
};

export const ToolButton = forwardRef<HTMLButtonElement, ToolButtonProps>(function ToolButton(
  {
    active,
    "aria-controls": ariaControls,
    "aria-expanded": ariaExpanded,
    "aria-haspopup": ariaHasPopup,
    "aria-label": ariaLabelProp,
    autoFocus,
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
  const descriptionId = useId();
  const unavailableReason = (disabled || isDisabled) ? disabledReason : undefined;
  const handlePress = () => {
    if (onClick) onClick();
    else onPress?.();
  };

  return (
    <>
      <AppTooltip
        content={unavailableReason ? `${label}: ${unavailableReason}` : label}
        isDisabled={showLabel && !unavailableReason}
        palette={palette}
        placement={tooltipPlacement}
      >
        <Button
          aria-controls={ariaControls}
          aria-describedby={unavailableReason ? descriptionId : undefined}
          aria-expanded={ariaExpanded}
          aria-haspopup={ariaHasPopup}
          aria-label={ariaLabelProp ?? label}
          aria-pressed={active}
          autoFocus={autoFocus}
          className={cn(
            "icedr-btn",
            "icedr-tool-button",
            `icedr-tool-button-${size}`,
            `icedr-tool-button-${visual}`,
            showLabel && "icedr-tool-button-labeled",
            active && "is-active",
            className,
          )}
          data-active={active ? "true" : undefined}
          data-labeled={showLabel ? "true" : undefined}
          data-size={size}
          data-tone={tone}
          data-visual={visual}
          isDisabled={disabled || isDisabled}
          isPending={isPending}
          isIconOnly={!showLabel}
          onKeyDown={onKeyDown}
          onPress={handlePress}
          ref={ref}
          type={type}
          variant="ghost"
        >
          {children}
          {showLabel ? (
            <span className="icedr-btn-label icedr-tool-button-label">{label}</span>
          ) : null}
        </Button>
      </AppTooltip>
      {unavailableReason ? (
        <span className="icedr-sr-only" id={descriptionId}>
          {unavailableReason}
        </span>
      ) : null}
    </>
  );
});
