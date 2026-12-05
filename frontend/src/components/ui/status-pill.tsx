"use client";

import { Children } from "react";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";
import type { Palette } from "@/features/file/model";

export type StatusPillTone = "neutral" | "risk" | "warning" | "secure" | "accent" | "info";

export type StatusPillProps = HTMLAttributes<HTMLSpanElement> & {
  children: ReactNode;
  indicator?: boolean;
  palette?: Palette;
  tone?: StatusPillTone;
};

function renderStatusPillChildren(children: ReactNode) {
  return Children.toArray(children).map((child, index) => {
    if (typeof child === "string") {
      const label = child.trim();
      return label ? (
        <span className="icedr-status-pill-label" key={`label-${index}`}>
          {label}
        </span>
      ) : null;
    }

    if (typeof child === "number") {
      return (
        <span className="icedr-status-pill-label" key={`label-${index}`}>
          {child}
        </span>
      );
    }

    return child;
  });
}

export function StatusPill({
  children,
  className,
  indicator,
  palette: _palette,
  style,
  tone = "neutral",
  ...props
}: StatusPillProps) {
  const showIndicator = indicator ?? tone !== "neutral";

  return (
    <span
      className={cn("icedr-badge", "icedr-status-pill", className)}
      data-indicator={showIndicator ? "true" : undefined}
      data-tone={tone}
      style={style}
      {...props}
    >
      {renderStatusPillChildren(children)}
    </span>
  );
}

export const AppBadge = StatusPill;
