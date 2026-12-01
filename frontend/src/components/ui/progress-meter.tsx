"use client";

import { ProgressBar } from "@heroui/react";
import type { CSSProperties } from "react";
import { cn } from "./cn";
import type { Palette } from "@/features/file/model";

export type ProgressMeterProps = {
  ariaLabel?: string;
  className?: string;
  color?: string;
  decorative?: boolean;
  max?: number;
  palette: Palette;
  style?: CSSProperties;
  value: number;
};

export function ProgressMeter({
  ariaLabel = "Progress",
  className,
  color,
  decorative = false,
  max = 100,
  palette,
  style,
  value,
}: ProgressMeterProps) {
  const safeMax = max > 0 ? max : 100;
  const clampedValue = Math.max(0, Math.min(safeMax, value));
  const mergedStyle = {
    "--progress-fill": color ?? palette.primary,
    "--progress-track": palette.surface2,
    ...style,
  } as CSSProperties;

  if (decorative) {
    const percent = Math.round((clampedValue / safeMax) * 1000) / 10;
    return (
      <span
        aria-hidden="true"
        className={cn("icedr-progress-meter", className)}
        style={mergedStyle}
      >
        <span className="progress-bar__track" data-slot="track" style={{ display: "block" }}>
          <span
            className="progress-bar__fill"
            data-slot="fill"
            style={{ display: "block", height: "100%", width: `${percent}%` }}
          />
        </span>
      </span>
    );
  }

  return (
    <ProgressBar
      aria-label={ariaLabel}
      aria-valuemax={safeMax}
      aria-valuemin={0}
      aria-valuenow={clampedValue}
      className={cn("icedr-progress-meter", className)}
      maxValue={safeMax}
      style={mergedStyle}
      value={clampedValue}
    >
      <ProgressBar.Track>
        <ProgressBar.Fill />
      </ProgressBar.Track>
    </ProgressBar>
  );
}
