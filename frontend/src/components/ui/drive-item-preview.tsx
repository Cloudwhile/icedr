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
};

const maxConcurrentThumbnailRequests = 6;
const maxImageThumbnailBytes = 20 * 1024 * 1024;
const maxVideoThumbnailBytes = 50 * 1024 * 1024;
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
  const [sourceUrl, setSourceUrl] = useState<{ itemKey: string; url: string | null } | null>(null);
  const [previewRef, shouldLoadPreview] = useInViewOnce<HTMLDivElement>();
  const itemRef = useRef(item);
  const itemKey = `${item.id}:${item.workspaceId ?? ""}:${item.modifiedAt ?? ""}:${item.sizeBytes ?? ""}:${item.archivedAt ?? ""}`;
  const isArchived = Boolean(item.archivedAt);
  const exceedsThumbnailLimit =
    typeof item.sizeBytes === "number" &&
    item.sizeBytes > (previewableVideo ? maxVideoThumbnailBytes : maxImageThumbnailBytes);
  const canLoadMediaThumbnail =
    (previewableImage || previewableVideo) &&
    item.hasContent !== false &&
    item.previewCapability?.supported !== false &&
    !isArchived &&
    !exceedsThumbnailLimit;

  useEffect(() => {
    itemRef.current = item;
  }, [item]);

  useEffect(() => {
    if (!shouldLoadPreview || !canLoadMediaThumbnail) {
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
        if (!cancelled) setSourceUrl({ itemKey, url });
      })
      .catch(() => {
        if (!cancelled) setSourceUrl({ itemKey, url: null });
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [canLoadMediaThumbnail, itemKey, shouldLoadPreview]);

  const activeUrl =
    canLoadMediaThumbnail && sourceUrl?.itemKey === itemKey ? sourceUrl.url : null;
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
          onError={() => setSourceUrl({ itemKey, url: null })}
          src={activeUrl}
        />
      ) : null}
      {previewableVideo && activeUrl ? (
        <video
          aria-label={item.name}
          className="drive-item-preview-media"
          muted
          onError={() => setSourceUrl({ itemKey, url: null })}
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
