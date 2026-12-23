"use client";

import { useEffect, useRef, useState } from "react";
import { createWorkspaceDriveItemSourceUrl } from "@/features/file/actions";
import type { DriveItem, Palette } from "@/features/file/model";
import { getItemExtension, getItemKind } from "@/features/file/model";
import { isImagePreviewFile, isVideoPreviewFile } from "@/features/file/open-with";
import { cn } from "./cn";
import { ItemIcon } from "./app-icon";
import { useInViewOnce } from "./use-in-view-once";

export type DriveItemPreviewProps = {
  className?: string;
  iconSize?: number;
  item: DriveItem;
  palette: Palette;
  variant?: "card" | "row";
};

const maxConcurrentThumbnailRequests = 6;
const maxCachedThumbnailUrls = 240;
const cachedThumbnailTtlMs = 90 * 60 * 1000;
const maxImageThumbnailBytes = 20 * 1024 * 1024;
const maxVideoThumbnailBytes = 50 * 1024 * 1024;
let activeThumbnailRequests = 0;
const pendingThumbnailQueue: Array<{ cancel: () => boolean; run: () => void }> = [];
const thumbnailUrlCache = new Map<string, { expiresAt: number; url: string }>();

function readCachedThumbnailUrl(itemKey: string): string | null {
  const hit = thumbnailUrlCache.get(itemKey);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    thumbnailUrlCache.delete(itemKey);
    return null;
  }
  // Refresh LRU order
  thumbnailUrlCache.delete(itemKey);
  thumbnailUrlCache.set(itemKey, hit);
  return hit.url;
}

function writeCachedThumbnailUrl(itemKey: string, url: string) {
  thumbnailUrlCache.delete(itemKey);
  thumbnailUrlCache.set(itemKey, {
    expiresAt: Date.now() + cachedThumbnailTtlMs,
    url,
  });
  while (thumbnailUrlCache.size > maxCachedThumbnailUrls) {
    const oldestKey = thumbnailUrlCache.keys().next().value;
    if (oldestKey === undefined) break;
    thumbnailUrlCache.delete(oldestKey);
  }
}

export function clearDriveItemPreviewCache() {
  thumbnailUrlCache.clear();
}

function pumpThumbnailQueue() {
  while (
    activeThumbnailRequests < maxConcurrentThumbnailRequests &&
    pendingThumbnailQueue.length > 0
  ) {
    const next = pendingThumbnailQueue.shift();
    if (!next) break;
    if (next.cancel()) continue;
    next.run();
  }
}

function scheduleThumbnailRequest<T>(
  task: () => Promise<T>,
  isCancelled: () => boolean,
): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const run = () => {
      if (isCancelled()) {
        resolve(null);
        return;
      }
      activeThumbnailRequests += 1;
      void task()
        .then(resolve, reject)
        .finally(() => {
          activeThumbnailRequests = Math.max(0, activeThumbnailRequests - 1);
          pumpThumbnailQueue();
        });
    };

    if (activeThumbnailRequests < maxConcurrentThumbnailRequests) {
      run();
    } else {
      pendingThumbnailQueue.push({
        cancel: () => {
          if (!isCancelled()) return false;
          resolve(null);
          return true;
        },
        run,
      });
    }
  });
}

function withVideoFirstFrameAnchor(url: string) {
  if (url.includes("#")) return url;
  return `${url}#t=0.1`;
}

export function DriveItemPreview({
  className,
  iconSize = 36,
  item,
  palette,
  variant = "card",
}: DriveItemPreviewProps) {
  const previewableImage = isImagePreviewFile(item);
  const previewableVideo = isVideoPreviewFile(item);
  const kind = getItemKind(item);
  const extension = getItemExtension(item);
  const itemKey = `${item.id}:${item.workspaceId ?? ""}:${item.modifiedAt ?? ""}:${item.sizeBytes ?? ""}:${item.archivedAt ?? ""}`;
  const isArchived = Boolean(item.archivedAt);
  const exceedsThumbnailLimit =
    typeof item.sizeBytes === "number" &&
    item.sizeBytes > (previewableVideo ? maxVideoThumbnailBytes : maxImageThumbnailBytes);
  const canLoadMediaThumbnail =
    variant === "card" &&
    (previewableImage || previewableVideo) &&
    item.hasContent !== false &&
    item.previewCapability?.supported !== false &&
    !isArchived &&
    !exceedsThumbnailLimit;
  const [retryOnErrorKey, setRetryOnErrorKey] = useState<string | null>(null);
  const cachedUrl =
    canLoadMediaThumbnail && retryOnErrorKey !== itemKey
      ? readCachedThumbnailUrl(itemKey)
      : null;
  const [sourceUrl, setSourceUrl] = useState<{ itemKey: string; url: string | null } | null>(
    () => (cachedUrl ? { itemKey, url: cachedUrl } : null),
  );
  const [previewRef, shouldLoadPreview] = useInViewOnce<HTMLDivElement>();
  const itemRef = useRef(item);

  useEffect(() => {
    itemRef.current = item;
  }, [item]);

  useEffect(() => {
    if (!shouldLoadPreview || !canLoadMediaThumbnail) {
      return;
    }
    const cached = retryOnErrorKey === itemKey ? null : readCachedThumbnailUrl(itemKey);
    if (cached) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const targetItem = itemRef.current;
    void scheduleThumbnailRequest(
      () =>
        createWorkspaceDriveItemSourceUrl(targetItem, targetItem.workspaceId, {
          signal: controller.signal,
        }),
      () => cancelled,
    )
      .then((url) => {
        if (!cancelled) {
          if (url) writeCachedThumbnailUrl(itemKey, url);
          setSourceUrl({ itemKey, url });
        }
      })
      .catch(() => {
        if (!cancelled) setSourceUrl({ itemKey, url: null });
      });

    return () => {
      cancelled = true;
      controller.abort();
      for (let index = pendingThumbnailQueue.length - 1; index >= 0; index -= 1) {
        if (pendingThumbnailQueue[index]?.cancel()) {
          pendingThumbnailQueue.splice(index, 1);
        }
      }
    };
  }, [canLoadMediaThumbnail, itemKey, retryOnErrorKey, shouldLoadPreview]);

  const resolvedUrl =
    canLoadMediaThumbnail
      ? sourceUrl?.itemKey === itemKey
        ? sourceUrl.url
        : cachedUrl
      : null;
  const hasMedia = Boolean(resolvedUrl && (previewableImage || previewableVideo));
  const handleMediaError = () => {
    const wasCached = thumbnailUrlCache.delete(itemKey);
    if (wasCached && retryOnErrorKey !== itemKey) {
      setSourceUrl(null);
      setRetryOnErrorKey(itemKey);
      return;
    }
    setSourceUrl({ itemKey, url: null });
  };

  return (
    <div
      ref={previewRef}
      className={cn("drive-item-preview", className)}
      data-has-media={hasMedia ? "true" : undefined}
      data-kind={kind}
      data-extension={extension || undefined}
    >
      {previewableImage && resolvedUrl ? (
        <img
          alt=""
          className="drive-item-preview-media"
          decoding="async"
          loading="lazy"
          onError={handleMediaError}
          src={resolvedUrl}
        />
      ) : null}
      {previewableVideo && resolvedUrl ? (
        <video
          {...({ loading: "lazy" } as Record<string, string>)}
          aria-label={item.name}
          className="drive-item-preview-media"
          height={180}
          muted
          onError={handleMediaError}
          playsInline
          preload="metadata"
          src={withVideoFirstFrameAnchor(resolvedUrl)}
          width={320}
        />
      ) : null}
      {!hasMedia ? (
        <span className="drive-item-preview-icon" aria-hidden="true">
          <ItemIcon item={item} palette={palette} size={iconSize} />
        </span>
      ) : null}
    </div>
  );
}
