"use client";

import type { CSSProperties, ImgHTMLAttributes } from "react";

export type AppImageProps = ImgHTMLAttributes<HTMLImageElement> & {
  height?: number | string;
  priority?: boolean;
  unoptimized?: boolean;
  width?: number | string;
};

export function AppImage({
  alt = "",
  decoding = "async",
  height,
  loading: requestedLoading,
  priority,
  src,
  style,
  unoptimized: _unoptimized = true,
  width,
  ...props
}: AppImageProps) {
  if (typeof src !== "string" || !src) return null;
  const numericWidth = typeof width === "number" ? width : undefined;
  const numericHeight = typeof height === "number" ? height : undefined;
  const imageStyle: CSSProperties = {
    height: typeof height === "string" ? height : style?.height,
    width: typeof width === "string" ? width : style?.width,
    ...style,
  };
  const loading = priority ? "eager" : requestedLoading;

  return (
    <img
      alt={alt}
      decoding={decoding}
      height={numericHeight}
      loading={loading}
      src={src}
      style={imageStyle}
      width={numericWidth}
      {...props}
    />
  );
}
