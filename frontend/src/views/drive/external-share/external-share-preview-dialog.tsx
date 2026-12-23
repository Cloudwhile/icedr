"use client";

import { useCallback, useEffect, useMemo } from "react";
import {
  AppDialogBody,
  AppDialogHeader,
  AppDialogHeaderBadge,
  AppDialogShell,
  AppDialogTitle,
} from "@/components/ui/app-dialog-shell";
import { PreviewLifecycleBoundary } from "@/components/ui/preview-lifecycle-boundary";
import { ReadOnlyFilePreview } from "@/components/ui/read-only-file-preview";
import {
  createSharedDriveItemBlobUrl,
  createSharedDriveItemSourceUrl,
  createSharedPreviewIntent,
  fetchPreviewIntentStatus,
  type PreviewIntentResponse,
} from "@/features/file/actions";
import {
  formatDriveItemModified,
  formatFileSize,
  sumDriveItemSizes,
  type DriveItem,
  type Locale,
  type Palette,
} from "@/features/file/model";
import { canOpenFilePreview } from "@/features/file/open-with";
import { getPreviewStatusMessageKey } from "@/features/file/preview-status";
import { usePreviewLifecycle } from "@/features/file/use-preview-lifecycle";
import { useTimeZone, useTranslations } from "@/i18n/react";
import { ItemIcon, LocalIcon, ToolButton } from "../drive-primitives";

export function SharePreviewDialog({
  accessSessionId,
  adjacentItems = [],
  allowDownload,
  locale,
  onClose,
  onDownloadItem,
  onNavigate,
  open,
  palette,
  preview,
  shareToken,
}: {
  accessSessionId: string | null;
  adjacentItems?: DriveItem[];
  allowDownload: boolean;
  locale: Locale;
  onClose: () => void;
  onDownloadItem: (item: DriveItem) => void;
  onNavigate: (item: DriveItem) => void;
  open: boolean;
  palette: Palette;
  preview: {
    intent: PreviewIntentResponse | null;
    item: DriveItem;
  } | null;
  shareToken: string;
}) {
  const t = useTranslations();
  const timeZone = useTimeZone();
  const item = preview?.item ?? null;
  const initialIntent = preview?.intent ?? null;
  const size = item
    ? formatFileSize(sumDriveItemSizes([item], [item]), locale)
    : "--";
  const currentIndex = item
    ? adjacentItems.findIndex((candidate) => candidate.id === item.id)
    : -1;
  const previousItem = currentIndex > 0 ? adjacentItems[currentIndex - 1] : null;
  const nextItem =
    currentIndex >= 0 && currentIndex < adjacentItems.length - 1
      ? adjacentItems[currentIndex + 1]
      : null;
  const positionSuffix =
    adjacentItems.length > 1 && currentIndex >= 0
      ? ` · ${currentIndex + 1} / ${adjacentItems.length}`
      : "";
  const supportsServerPreview = Boolean(item && canOpenFilePreview(item));
  const previewIdentity =
    open && item && supportsServerPreview ? `${shareToken}:${item.id}` : null;

  const createPreviewLifecycleIntent = useCallback(
    (signal: AbortSignal) => {
      if (!item) return Promise.reject(new Error("Preview item is unavailable"));
      return createSharedPreviewIntent(
        shareToken,
        item.id,
        accessSessionId ?? undefined,
        { signal },
      );
    },
    [accessSessionId, item, shareToken],
  );
  const pollPreviewLifecycleIntent = useCallback(
    (intent: PreviewIntentResponse, signal: AbortSignal) =>
      fetchPreviewIntentStatus(intent, {
        accessSessionId: accessSessionId ?? undefined,
        shared: true,
        signal,
      }),
    [accessSessionId],
  );
  const previewLifecycle = usePreviewLifecycle({
    createIntent: createPreviewLifecycleIntent,
    enabled: Boolean(previewIdentity),
    identity: previewIdentity,
    initialIntent,
    pollIntent: pollPreviewLifecycleIntent,
  });
  const statusLabel = t(
    getPreviewStatusMessageKey(
      previewLifecycle.intent,
      previewLifecycle.intent?.capability ?? item?.previewCapability,
    ),
  );
  const loadBlobUrl = useCallback(
    (
      targetItem: DriveItem,
      options?: { expectedMode?: "pdf" | "default"; signal?: AbortSignal },
    ) =>
      createSharedDriveItemBlobUrl(
        shareToken,
        targetItem,
        accessSessionId ?? undefined,
        options,
      ),
    [accessSessionId, shareToken],
  );
  const loadSourceUrl = useCallback(
    (targetItem: DriveItem, options?: { signal?: AbortSignal }) =>
      createSharedDriveItemSourceUrl(
        shareToken,
        targetItem,
        accessSessionId ?? undefined,
        options,
      ),
    [accessSessionId, shareToken],
  );
  const handleDownload = useMemo(
    () => (allowDownload && item ? () => onDownloadItem(item) : undefined),
    [allowDownload, item, onDownloadItem],
  );

  useEffect(() => {
    if (!open || (!previousItem && !nextItem)) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable ||
        target?.closest("video, audio")
      ) {
        return;
      }
      if (event.key === "ArrowLeft" && previousItem) {
        event.preventDefault();
        onNavigate(previousItem);
      } else if (event.key === "ArrowRight" && nextItem) {
        event.preventDefault();
        onNavigate(nextItem);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [nextItem, onNavigate, open, previousItem]);

  return (
    <AppDialogShell
      className="icedr-external-share-preview-dialog"
      onOpenChange={(nextOpen) => !nextOpen && onClose()}
      open={open}
      palette={palette}
      size="lg"
    >
      <AppDialogHeader>
        <div className="icedr-dialog-heading">
          <AppDialogHeaderBadge tone="accent">
            {item ? (
              <ItemIcon item={item} palette={palette} size={18} />
            ) : (
              <LocalIcon name="visible" size={17} />
            )}
          </AppDialogHeaderBadge>
          <div className="icedr-dialog-heading-copy">
            <AppDialogTitle className="icedr-truncate">
              {item?.name ?? t("preview.title")}
            </AppDialogTitle>
            <span className="icedr-dialog-subtitle icedr-truncate">
              {item
                ? `${formatDriveItemModified(item, locale, timeZone)} · ${size}${positionSuffix}`
                : statusLabel}
            </span>
          </div>
        </div>
        <div className="icedr-share-preview-header-actions">
          {adjacentItems.length > 1 ? (
            <>
              <ToolButton
                disabled={!previousItem}
                label={t("preview.previous")}
                onClick={() => previousItem && onNavigate(previousItem)}
                palette={palette}
                size="sm"
                visual="quiet"
              >
                <LocalIcon name="arrow_left" size={15} />
              </ToolButton>
              <ToolButton
                disabled={!nextItem}
                label={t("preview.next")}
                onClick={() => nextItem && onNavigate(nextItem)}
                palette={palette}
                size="sm"
                visual="quiet"
              >
                <LocalIcon name="arrow_right" size={15} />
              </ToolButton>
            </>
          ) : null}
          {handleDownload ? (
            <ToolButton
              label={t("actions.download")}
              onClick={handleDownload}
              palette={palette}
              size="sm"
              visual="surface"
            >
              <LocalIcon name="download" size={15} />
            </ToolButton>
          ) : null}
          <ToolButton
            label={t("app.close")}
            onClick={onClose}
            palette={palette}
            size="sm"
            visual="quiet"
          >
            <LocalIcon name="cross" size={16} />
          </ToolButton>
        </div>
      </AppDialogHeader>

      <AppDialogBody>
        {supportsServerPreview ? (
          <PreviewLifecycleBoundary
            error={previewLifecycle.error}
            intent={previewLifecycle.intent}
            loading={previewLifecycle.loading}
            onDownload={handleDownload}
            onRetry={previewLifecycle.retry}
            optimisticReady={Boolean(item?.previewCapability?.supported)}
            palette={palette}
          >
            <ReadOnlyFilePreview
              item={item}
              key={item?.id ?? "empty"}
              loadBlobUrl={loadBlobUrl}
              loadSourceUrl={loadSourceUrl}
              locale={locale}
              onDownload={handleDownload}
              palette={palette}
              statusLabel={statusLabel}
              t={t}
            />
          </PreviewLifecycleBoundary>
        ) : (
          <ReadOnlyFilePreview
            item={item}
            key={item?.id ?? "empty"}
            loadBlobUrl={loadBlobUrl}
            loadSourceUrl={loadSourceUrl}
            locale={locale}
            onDownload={handleDownload}
            palette={palette}
            statusLabel={statusLabel}
            t={t}
          />
        )}
      </AppDialogBody>
    </AppDialogShell>
  );
}
