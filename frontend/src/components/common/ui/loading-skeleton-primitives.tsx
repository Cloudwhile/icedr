"use client";

import { Skeleton } from "@heroui/react";
import type { ComponentProps, CSSProperties } from "react";
import { usePrefersReducedMotion } from "@/components/ui/use-prefers-reduced-motion";
import type { Palette } from "@/features/file/model";

function skeletonVars(palette: Palette): CSSProperties {
  return {
    "--skeleton-base": palette.surface2,
    "--skeleton-highlight": palette.surface3,
    "--skeleton-sheen-soft": `color-mix(in srgb, ${palette.ink} 4%, transparent)`,
    "--skeleton-sheen": `color-mix(in srgb, ${palette.ink} 8%, transparent)`,
    "--skeleton-sheen-core": `color-mix(in srgb, ${palette.ink} 12%, transparent)`,
  } as CSSProperties;
}

export function SkeletonBlock({
  animationType = "shimmer",
  className,
  palette,
  style,
  ...rest
}: {
  palette: Palette;
} & ComponentProps<typeof Skeleton>) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <Skeleton
      animationType={reduceMotion ? "none" : animationType}
      aria-hidden="true"
      className={className ? `icedr-skeleton ${className}` : "icedr-skeleton"}
      style={{
        ...skeletonVars(palette),
        borderRadius: "var(--radius-sm)",
        ...style,
      }}
      {...rest}
    />
  );
}
