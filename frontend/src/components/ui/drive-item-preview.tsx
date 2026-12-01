"use client";

import { useEffect, useState } from "react";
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
};

const maxConcurrentThumbnailRequests = 6;
let activeThumbnailRequests = 0;
const pendingThumbnailQueue: Array<() => void> = [];

function scheduleThumbnailRequest<T>(
  task: () => Promise<T>,
  isCancelled: () => boolean,
): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const start = () => {
      if (isCancelled()) {
        resolve(null);
        return;
      }
      activeThumbnailRequests += 1;
      void task()
        .then(resolve, reject)
        .finally(() => {
          activeThumbnailRequests = Math.max(0, activeThumbnailRequests - 1);
          const next = pendingThumbnailQueue.shift();
          if (next) next();
        });
    };

    if (activeThumbnailRequests < maxConcurrentThumbnailRequests) {
      start();
    } else {
      pendingThumbnailQueue.push(start);
    }
  });
}

export function DriveItemPreview({
  className,
  iconSize = 36,
  item,
  palette,
}: DriveItemPreviewProps) {
  const previewableImage = isImagePreviewFile(item);
  const previewableVideo = isVideoPreviewFile(item);
  const kind = getItemKind(item);
  const extension = getItemExtension(item);
  const [sourceUrl, setSourceUrl] = useState<{ itemId: string; url: string | null } | null>(null);
  const [previewRef, shouldLoadPreview] = useInViewOnce<HTMLDivElement>();

  useEffect(() => {
    if (!shouldLoadPreview || (!previewableImage && !previewableVideo)) {
      return;
    }

    let cancelled = false;
    void scheduleThumbnailRequest(
      () => createWorkspaceDriveItemSourceUrl(item, item.workspaceId),
      () => cancelled,
    )
      .then((url) => {
        if (!cancelled) setSourceUrl({ itemId: item.id, url });
      })
      .catch(() => {
        if (!cancelled) setSourceUrl({ itemId: item.id, url: null });
      });

    return () => {
      cancelled = true;
    };
  }, [item, previewableImage, previewableVideo, shouldLoadPreview]);

  const activeUrl = sourceUrl?.itemId === item.id ? sourceUrl.url : null;
  const hasMedia = Boolean(activeUrl && (previewableImage || previewableVideo));

  return (
    <div
      ref={previewRef}
      className={cn("drive-item-preview", className)}
      data-has-media={hasMedia ? "true" : undefined}
      data-kind={kind}
      data-extension={extension || undefined}
    >
      {previewableImage && activeUrl ? (
        <img
          alt=""
          className="drive-item-preview-media"
          decoding="async"
          loading="lazy"
          onError={() => setSourceUrl({ itemId: item.id, url: null })}
          src={activeUrl}
        />
      ) : null}
      {previewableVideo && activeUrl ? (
        <video
          aria-label={item.name}
          className="drive-item-preview-media"
          muted
          onError={() => setSourceUrl({ itemId: item.id, url: null })}
          playsInline
          preload="metadata"
          src={activeUrl}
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
