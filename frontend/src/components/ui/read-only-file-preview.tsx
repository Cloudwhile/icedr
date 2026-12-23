"use client";

import { marked } from "marked";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoadingSpinner } from "@/components/common/ui/loading-state";
import { copyTextToClipboard } from "@/features/file/actions";
import { getPreviewRenderMode, isCsvTableFile } from "@/features/file/open-with";
import { sanitizePreviewHtml } from "@/features/file/preview-sanitize";
import {
  formatDriveItemModified,
  formatFileSize,
  getItemKind,
  sumDriveItemSizes,
  type DriveItem,
  type Locale,
  type Palette,
} from "@/features/file/model";
import { showAppToast } from "@/components/ui/app-toast-store";
import { ItemIcon, LocalIcon } from "@/components/ui/app-icon";
import { PreviewCsvTable } from "@/components/ui/preview-csv-table";
import { ToolButton } from "@/components/ui/tool-button";
import { useTimeZone } from "@/i18n/react";

export type ReadOnlyFilePreviewProps = {
  item: DriveItem | null;
  loadBlobUrl: (
    item: DriveItem,
    options?: { expectedMode?: "pdf" | "default"; signal?: AbortSignal },
  ) => Promise<string>;
  loadSourceUrl?: (
    item: DriveItem,
    options?: { signal?: AbortSignal },
  ) => Promise<string>;
  locale: Locale;
  onDownload?: () => void;
  palette: Palette;
  statusLabel: string;
  t: (key: string, values?: Record<string, string | number>) => string;
};

type PreviewState = {
  content: string;
  error: boolean;
  html: string;
  itemId: string | null;
  loading: boolean;
  url: string | null;
};

function revokeIfBlobUrl(url: string | null) {
  if (url && url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}

export function ReadOnlyFilePreview({
  item,
  loadBlobUrl,
  loadSourceUrl,
  locale,
  onDownload,
  palette,
  statusLabel,
  t,
}: ReadOnlyFilePreviewProps) {
  const timeZone = useTimeZone();
  const kind = item ? getItemKind(item) : "doc";
  const renderMode = item ? getPreviewRenderMode(item) : "download-only";
  const canRenderText = renderMode === "markdown" || renderMode === "text";
  const canRenderDocument = renderMode === "docx" || renderMode === "pdf";
  const canRenderMedia =
    renderMode === "image" || renderMode === "video" || renderMode === "audio";
  const canRenderBlob = Boolean(
    item &&
      item.previewCapability?.supported !== false &&
      (canRenderMedia || canRenderText || canRenderDocument),
  );
  const [retryRevision, setRetryRevision] = useState(0);
  const [state, setState] = useState<PreviewState>(() => ({
    content: "",
    error: false,
    html: "",
    itemId: item?.id ?? null,
    loading: canRenderBlob,
    url: null,
  }));
  const activeUrl = state.itemId === item?.id ? state.url : null;
  const activeContent = state.itemId === item?.id ? state.content : "";
  const activeHtml = state.itemId === item?.id ? state.html : "";
  const loading = Boolean(
    item && canRenderBlob && (state.itemId !== item.id || state.loading),
  );
  const [mediaLoadErrorUrl, setMediaLoadErrorUrl] = useState<string | null>(
    null,
  );
  const [zoomedItemId, setZoomedItemId] = useState<string | null>(null);
  const [csvModeState, setCsvModeState] = useState<{
    itemId: string | null;
    mode: "table" | "source";
  }>({ itemId: null, mode: "table" });
  const imageZoomed = Boolean(item?.id && zoomedItemId === item.id);
  const csvMode =
    csvModeState.itemId === (item?.id ?? null) ? csvModeState.mode : "table";
  const mediaResumeRef = useRef<{
    attempts: number;
    currentTime: number;
    hadMetadata: boolean;
    itemId: string | null;
    playing: boolean;
  }>({ attempts: 0, currentTime: 0, hadMetadata: false, itemId: null, playing: false });
  const mediaFailed = Boolean(activeUrl && mediaLoadErrorUrl === activeUrl);
  const error = (state.itemId === item?.id && state.error) || mediaFailed;
  const isCsv = Boolean(item && isCsvTableFile(item));
  const markdownHtml = useMemo(() => {
    if (renderMode !== "markdown") return "";
    return sanitizePreviewHtml(
      marked.parse(activeContent || "", { async: false }) as string,
    );
  }, [activeContent, renderMode]);

  useEffect(() => {
    mediaResumeRef.current = {
      attempts: 0,
      currentTime: 0,
      hadMetadata: false,
      itemId: item?.id ?? null,
      playing: false,
    };
  }, [item?.id]);

  const handleMediaRuntimeError = useCallback(
    (failedUrl: string) => {
      if (
        mediaResumeRef.current.hadMetadata &&
        mediaResumeRef.current.attempts < 3 &&
        loadSourceUrl
      ) {
        mediaResumeRef.current.attempts += 1;
        setRetryRevision((revision) => revision + 1);
        return;
      }
      setMediaLoadErrorUrl(failedUrl);
    },
    [loadSourceUrl],
  );

  const handleRetry = useCallback(() => {
    setMediaLoadErrorUrl(null);
    setState((current) => ({
      ...current,
      error: false,
      loading: true,
    }));
    setRetryRevision((revision) => revision + 1);
  }, []);

  const itemRef = useRef(item);
  useEffect(() => {
    itemRef.current = item;
  }, [item]);
  const itemKey = item
    ? `${item.id}:${item.modifiedAt ?? ""}:${item.sizeBytes ?? ""}`
    : "";

  useEffect(() => {
    const currentItem = itemRef.current;
    if (!currentItem || !canRenderBlob) return;
    let cancelled = false;
    const controller = new AbortController();
    let createdUrl: string | null = null;

    const loadPreview = async () => {
      if (canRenderMedia && loadSourceUrl) {
        const streamUrl = await loadSourceUrl(currentItem, {
          signal: controller.signal,
        });
        createdUrl = streamUrl;
        if (cancelled) {
          revokeIfBlobUrl(streamUrl);
          return;
        }
        setState({
          content: "",
          error: false,
          html: "",
          itemId: currentItem.id,
          loading: false,
          url: streamUrl,
        });
        return;
      }

      const url = await loadBlobUrl(currentItem, {
        expectedMode: renderMode === "pdf" ? "pdf" : "default",
        signal: controller.signal,
      });
      createdUrl = url;
      if (cancelled) {
        revokeIfBlobUrl(url);
        return;
      }

      if (canRenderText) {
        const response = await fetch(url, { signal: controller.signal });
        if (cancelled) {
          revokeIfBlobUrl(url);
          return;
        }
        if (!response.ok) throw new Error("Preview failed");
        const content = await response.text();
        if (cancelled) {
          revokeIfBlobUrl(url);
          return;
        }
        revokeIfBlobUrl(url);
        createdUrl = null;
        setState({
          content,
          error: false,
          html: "",
          itemId: currentItem.id,
          loading: false,
          url: null,
        });
        return;
      }

      if (renderMode === "docx") {
        const response = await fetch(url, { signal: controller.signal });
        if (cancelled) {
          revokeIfBlobUrl(url);
          return;
        }
        if (!response.ok) throw new Error("Preview failed");
        const arrayBuffer = await response.arrayBuffer();
        if (cancelled) {
          revokeIfBlobUrl(url);
          return;
        }
        const { default: mammoth } = await import("mammoth/mammoth.browser");
        const result = await mammoth.convertToHtml({ arrayBuffer });
        if (cancelled) {
          revokeIfBlobUrl(url);
          return;
        }
        revokeIfBlobUrl(url);
        createdUrl = null;
        setState({
          content: "",
          error: false,
          html: sanitizePreviewHtml(result.value),
          itemId: currentItem.id,
          loading: false,
          url: null,
        });
        return;
      }

      setState({
        content: "",
        error: false,
        html: "",
        itemId: currentItem.id,
        loading: false,
        url,
      });
    };

    void loadPreview().catch((loadError) => {
      if (createdUrl) {
        revokeIfBlobUrl(createdUrl);
        createdUrl = null;
      }
      if (
        cancelled ||
        (loadError instanceof DOMException && loadError.name === "AbortError")
      ) {
        return;
      }
      setState({
        content: "",
        error: true,
        html: "",
        itemId: currentItem.id,
        loading: false,
        url: null,
      });
    });

    return () => {
      cancelled = true;
      controller.abort();
      if (createdUrl) revokeIfBlobUrl(createdUrl);
    };
  }, [
    canRenderBlob,
    canRenderMedia,
    canRenderText,
    itemKey,
    loadBlobUrl,
    loadSourceUrl,
    renderMode,
    retryRevision,
  ]);

  useEffect(() => {
    return () => {
      revokeIfBlobUrl(state.url);
    };
  }, [state.url]);

  if (!item) {
    return (
      <PreviewFallback
        icon="visible"
        message={t("preview.notConfigured")}
        palette={palette}
        title={t("preview.title")}
      />
    );
  }

  if (!canRenderBlob || error) {
    return (
      <PreviewMetadataFallback
        failed={error}
        item={item}
        locale={locale}
        onDownload={onDownload}
        onRetry={error ? handleRetry : undefined}
        palette={palette}
        statusLabel={statusLabel}
        t={t}
        timeZone={timeZone}
      />
    );
  }

  if (loading) {
    return (
      <PreviewFallback
        item={item}
        loading
        message={t("app.loading")}
        palette={palette}
        title={t(`preview.kindTitle.${kind}`)}
      />
    );
  }

  if (renderMode === "image" && activeUrl) {
    return (
      <div
        className="icedr-readonly-preview-frame"
        data-zoomed={imageZoomed ? "true" : undefined}
      >
        <img
          alt={item.name}
          className="icedr-readonly-preview-image"
          decoding="async"
          onClick={() =>
            setZoomedItemId((current) =>
              current === item.id ? null : item.id,
            )
          }
          onError={() => setMediaLoadErrorUrl(activeUrl)}
          src={activeUrl}
          style={
            imageZoomed
              ? { cursor: "zoom-out", maxHeight: "none", maxWidth: "none", width: "180%" }
              : { cursor: "zoom-in" }
          }
        />
      </div>
    );
  }

  if (renderMode === "video" && activeUrl) {
    return (
      <div className="icedr-readonly-preview-frame">
        <video
          className="icedr-readonly-preview-image"
          controls
          height={720}
          onError={() => handleMediaRuntimeError(activeUrl)}
          onLoadedMetadata={(event) => {
            const el = event.currentTarget;
            if (mediaResumeRef.current.currentTime > 0) {
              try {
                el.currentTime = mediaResumeRef.current.currentTime;
                if (mediaResumeRef.current.playing) void el.play().catch(() => undefined);
              } catch {
                // Ignore seek bounds errors.
              }
            }
            mediaResumeRef.current.hadMetadata = true;
          }}
          onPause={() => {
            mediaResumeRef.current.playing = false;
          }}
          onPlay={() => {
            mediaResumeRef.current.playing = true;
          }}
          onTimeUpdate={(event) => {
            mediaResumeRef.current.currentTime = event.currentTarget.currentTime;
          }}
          playsInline
          preload="metadata"
          src={activeUrl}
          title={item.name}
          width={1280}
        />
      </div>
    );
  }

  if (renderMode === "audio" && activeUrl) {
    return (
      <div className="icedr-readonly-preview-frame icedr-readonly-preview-audio">
        <div className="icedr-preview-audio-card">
          <span className="icedr-preview-audio-icon" aria-hidden="true">
            <LocalIcon color={palette.primaryHover} name="audio" size={28} />
          </span>
          <strong className="icedr-preview-audio-title">{item.name}</strong>
          <audio
            className="icedr-preview-audio-player"
            controls
            onError={() => handleMediaRuntimeError(activeUrl)}
            onLoadedMetadata={(event) => {
              const el = event.currentTarget;
              if (mediaResumeRef.current.currentTime > 0) {
                try {
                  el.currentTime = mediaResumeRef.current.currentTime;
                  if (mediaResumeRef.current.playing) void el.play().catch(() => undefined);
                } catch {
                  // Ignore seek bounds errors.
                }
              }
              mediaResumeRef.current.hadMetadata = true;
            }}
            onPause={() => {
              mediaResumeRef.current.playing = false;
            }}
            onPlay={() => {
              mediaResumeRef.current.playing = true;
            }}
            onTimeUpdate={(event) => {
              mediaResumeRef.current.currentTime = event.currentTarget.currentTime;
            }}
            preload="metadata"
            src={activeUrl}
          />
        </div>
      </div>
    );
  }

  if (renderMode === "pdf" && activeUrl) {
    return (
      <iframe
        className="icedr-readonly-preview-frame icedr-readonly-preview-iframe"
        src={activeUrl}
        title={item.name}
      />
    );
  }

  if (renderMode === "docx") {
    return (
      <div className="icedr-readonly-preview-document">
        <div
          className="icedr-preview-document"
          dangerouslySetInnerHTML={{ __html: activeHtml }}
        />
      </div>
    );
  }

  if (canRenderText) {
    if (renderMode === "markdown") {
      return (
        <div className="icedr-readonly-preview-document">
          <div
            className="icedr-preview-markdown"
            dangerouslySetInnerHTML={{ __html: markdownHtml }}
          />
        </div>
      );
    }

    if (isCsv) {
      return (
        <div className="icedr-readonly-preview-text-shell">
          <div className="icedr-readonly-preview-text-toolbar">
            <div className="icedr-segmented-tool-group icedr-preview-mode-switch" role="group" aria-label={t("preview.openWith")}>
              {(["table", "source"] as const).map((mode) => (
                <button
                  aria-pressed={csvMode === mode}
                  className="icedr-btn icedr-segmented-tool icedr-preview-mode-btn"
                  data-selected={csvMode === mode ? "true" : undefined}
                  key={mode}
                  onClick={() => setCsvModeState({ itemId: item.id, mode })}
                  type="button"
                >
                  {t(`preview.mode.${mode}`)}
                </button>
              ))}
            </div>
            <ToolButton
              label={t("preview.copyContent")}
              onClick={() => {
                void copyTextToClipboard(activeContent)
                  .then(() => showAppToast({ title: t("app.copied"), tone: "success" }))
                  .catch(() => showAppToast({ title: t("app.copyFailed"), tone: "error" }));
              }}
              palette={palette}
              size="sm"
              visual="surface"
            >
              <LocalIcon name="copy" size={15} />
            </ToolButton>
          </div>
          {csvMode === "table" ? (
            <PreviewCsvTable
              content={activeContent}
              emptyLabel={t("preview.csvEmpty")}
              fileName={item.name}
              summaryFormatter={(rows, cols) => t("preview.csvRowSummary", { cols, rows })}
              truncatedFormatter={(limit, total) => t("preview.csvTruncatedRows", { limit, total })}
            />
          ) : (
            <pre className="icedr-readonly-preview-text">
              <code>{activeContent}</code>
            </pre>
          )}
        </div>
      );
    }

    return (
      <div className="icedr-readonly-preview-text-shell">
        <div className="icedr-readonly-preview-text-toolbar">
          <span className="icedr-preview-read-only-pill">{t("preview.readOnlyBadge")}</span>
          <ToolButton
            label={t("preview.copyContent")}
            onClick={() => {
              void copyTextToClipboard(activeContent)
                .then(() => showAppToast({ title: t("app.copied"), tone: "success" }))
                .catch(() => showAppToast({ title: t("app.copyFailed"), tone: "error" }));
            }}
            palette={palette}
            size="sm"
            visual="surface"
          >
            <LocalIcon name="copy" size={15} />
          </ToolButton>
        </div>
        <pre className="icedr-readonly-preview-text">
          <code>{activeContent}</code>
        </pre>
      </div>
    );
  }

  return (
    <PreviewMetadataFallback
      failed={false}
      item={item}
      locale={locale}
      onDownload={onDownload}
      palette={palette}
      statusLabel={statusLabel}
      t={t}
      timeZone={timeZone}
    />
  );
}

function PreviewMetadataFallback({
  failed,
  item,
  locale,
  onDownload,
  onRetry,
  palette,
  statusLabel,
  t,
  timeZone,
}: {
  failed: boolean;
  item: DriveItem;
  locale: Locale;
  onDownload?: () => void;
  onRetry?: () => void;
  palette: Palette;
  statusLabel: string;
  t: ReadOnlyFilePreviewProps["t"];
  timeZone?: string;
}) {
  const kind = getItemKind(item);
  const size = formatFileSize(sumDriveItemSizes([item], [item]), locale);

  return (
    <div className="icedr-readonly-preview-empty">
      <ItemIcon item={item} palette={palette} size={42} />
      <div>
        <span className="icedr-readonly-preview-title">
          {failed ? t("preview.loadFailedTitle") : t(`preview.kindTitle.${kind}`)}
        </span>
        <span className="icedr-readonly-preview-description">
          {getPreviewFallbackHint(item, failed, t)}
        </span>
      </div>
      {onRetry || onDownload ? (
        <div className="icedr-preview-lifecycle-actions">
          {onRetry ? (
            <ToolButton
              label={t("transfers.retry")}
              onClick={onRetry}
              palette={palette}
              showLabel
              tone={onDownload ? "neutral" : "accent"}
              visual={onDownload ? "surface" : "solid"}
            >
              <LocalIcon name="refresh" size={16} />
            </ToolButton>
          ) : null}
          {onDownload ? (
            <ToolButton
              label={t("actions.download")}
              onClick={onDownload}
              palette={palette}
              showLabel
              tone="accent"
              visual="solid"
            >
              <LocalIcon name="download" size={16} />
            </ToolButton>
          ) : null}
        </div>
      ) : null}
      <div className="icedr-readonly-preview-metrics">
        <PreviewMetric
          label={t("files.type")}
          value={t(`files.kind.${kind}`)}
          palette={palette}
        />
        <PreviewMetric label={t("files.size")} value={size} palette={palette} />
        <PreviewMetric
          label={t("files.modified")}
          value={formatDriveItemModified(item, locale, timeZone)}
          palette={palette}
        />
        <PreviewMetric
          label={t("preview.status")}
          value={statusLabel}
          palette={palette}
        />
      </div>
    </div>
  );
}

function PreviewFallback({
  icon,
  item,
  loading = false,
  message,
  palette,
  title,
}: {
  icon?: "visible";
  item?: DriveItem;
  loading?: boolean;
  message: string;
  palette: Palette;
  title: string;
}) {
  return (
    <div className="icedr-readonly-preview-empty" role={loading ? "status" : undefined}>
      <span
        aria-hidden="true"
        style={{
          alignItems: "center",
          background: palette.surface2,
          border: `1px solid ${palette.hairline}`,
          borderRadius: "var(--radius-lg)",
          display: "inline-flex",
          height: 48,
          justifyContent: "center",
          width: 48,
        }}
      >
        {loading ? (
          <LoadingSpinner palette={palette} size={24} />
        ) : item ? (
          <ItemIcon item={item} palette={palette} size={24} />
        ) : (
          <LocalIcon
            name={icon ?? "visible"}
            size={24}
            color={palette.primaryHover}
          />
        )}
      </span>
      <div>
        <span className="icedr-readonly-preview-title">{title}</span>
        <span className="icedr-readonly-preview-description">{message}</span>
      </div>
    </div>
  );
}

function PreviewMetric({
  label,
  palette,
  value,
}: {
  label: string;
  palette: Palette;
  value: string;
}) {
  return (
    <div>
      <span
        className="icedr-readonly-preview-metric-label"
        style={{ color: palette.subtle }}
      >
        {label}
      </span>
      <span
        className="icedr-readonly-preview-metric-value"
        style={{ color: palette.ink }}
      >
        {value}
      </span>
    </div>
  );
}

function getPreviewFallbackHint(
  item: DriveItem,
  failed: boolean,
  t: ReadOnlyFilePreviewProps["t"],
) {
  if (failed) {
    return t("preview.contentLoadFailed");
  }
  const reason = item.previewCapability?.reason;
  if (reason === "archive" || getItemKind(item) === "archive") {
    return t("preview.reason.archive");
  }
  if (reason === "html-disabled") {
    return t("preview.reason.htmlDisabled");
  }
  if (reason === "too-large") {
    return t("preview.reason.tooLargeGeneric");
  }
  if (item.previewCapability?.downloadOnly) {
    return t("preview.downloadOnlyHint");
  }
  return t("preview.unsupportedHint");
}
