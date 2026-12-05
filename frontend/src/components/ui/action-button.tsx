"use client";

import { Button } from "@heroui/react";
import type { KeyboardEvent, ReactNode } from "react";
import type { Palette } from "@/features/file/model";
import { cn } from "./cn";

export type ActionButtonProps = {
  "aria-expanded"?: boolean;
  "aria-haspopup"?: "menu";
  "aria-label"?: string;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  icon?: ReactNode;
  isPending?: boolean;
  onClick?: (event?: unknown) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  palette?: Palette;
  size?: "sm" | "md" | "lg";
  tone?: "primary" | "surface" | "danger";
  type?: "button" | "submit" | "reset";
};

export function ActionButton({
  "aria-expanded": ariaExpanded,
  "aria-haspopup": ariaHasPopup,
  "aria-label": ariaLabel,
  children,
  className,
  disabled,
  icon,
  isPending,
  onClick,
  onKeyDown,
  size = "md",
  tone = "surface",
  type = "button",
}: ActionButtonProps) {
  const isSolid = tone === "primary" || tone === "danger";

  return (
    <Button
      aria-expanded={ariaExpanded}
      aria-haspopup={ariaHasPopup}
      aria-label={ariaLabel}
      className={cn(
        "icedr-btn",
        "icedr-action-button",
        tone === "primary" && "icedr-action-button-primary",
        className,
      )}
      data-labeled="true"
      data-size={size}
      data-tone={tone}
      data-visual={isSolid ? "solid" : "surface"}
      isDisabled={disabled}
      isPending={isPending}
      onKeyDown={onKeyDown}
      onPress={(event) => onClick?.(event)}
      type={type}
      variant="ghost"
    >
      {icon ? <span className="icedr-btn-icon icedr-action-button-icon">{icon}</span> : null}
      <span className="icedr-btn-label icedr-action-button-label">{children}</span>
    </Button>
  );
}
