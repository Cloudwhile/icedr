"use client";

import DOMPurify from "dompurify";
import { marked } from "marked";
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { registerNavigationBlocker } from "@/compat/navigation";
import { LoadingSpinner } from "@/components/common/ui/loading-state";
import { DrivePreviewMetadataPanel, type PreviewMediaMetadata } from "./drive-preview-metadata-panel";
import { AppDialogShell } from "./app-dialog-shell";
import { PreviewLifecycleBoundary } from "./preview-lifecycle-boundary";
import { showAppToast } from "./app-toast-store";
import { createDownloadPreparationKey, prepareDownload } from "./download-preparation-store";
import { cn } from "./cn";
import { ItemIcon, LocalIcon } from "./app-icon";
import { ToolButton } from "./tool-button";
import { useTimeZone, useTranslations } from "@/i18n/react";
import {
  formatFileSize,
  getItemExtension,
  getItemKind,
  sumDriveItemSizes,
  type DriveItem,
  type Locale,
  type Palette,
} from "@/features/file/model";
import {
  canOpenFilePreview,
  getDefaultFileOpenWith,
  isFileOpenWithAvailable,
  isImagePreviewFile,
  isMarkdownFile,
  isOfficePreviewFile,
  isTextEditableFile,
  isVideoPreviewFile,
  type FileOpenWithApp,
} from "@/features/file/open-with";
import {
  createFilePreviewIntent,
  fetchPreviewIntentStatus,
  copyTextToClipboard,
  createPreviewUrl,
  createWorkspaceDriveItemBlobUrl,
  createWorkspaceDriveItemSourceUrl,
  downloadWorkspaceDriveItem,
  type PreviewIntentResponse,
} from "@/features/file/actions";
import { mapFileNodeToDriveItem } from "@/features/file/mappers";
import { usePreviewLifecycle } from "@/features/file/use-preview-lifecycle";
import {
  getPreviewStatusMessageKey,
  getPreviewTitleMessageKey,
} from "@/features/file/preview-status";
import { fetchFileNode } from "@/lib/drive-api";

import { ConfirmationDialog } from "./confirmation-dialog";
import { usePreviewTextEditor, type PreviewEditStatus } from "./use-preview-text-editor";

const mediaDetailsPreferenceKey = "icedr.preview.mediaDetailsOpen";

export type DriveFilePreviewDialogProps = {
  item?: DriveItem | null;
  itemId?: string | null;
  locale: Locale;
  onClose: () => void;
  onSaved?: () => void;
  adjacentItems?: DriveItem[];
  onNavigate?: (item: DriveItem) => void;
  openWith?: FileOpenWithApp | null;
  open: boolean;
  palette: Palette;
  workspaceId?: string | null;
};

export function DriveFilePreviewDialog({
  item,
  itemId,
  locale,
  onClose,
  onSaved,
  adjacentItems = [],
  onNavigate,
  openWith,
  open,
  palette,
  workspaceId,
}: DriveFilePreviewDialogProps) {
  const [editStatus, setEditStatus] = useState<PreviewEditStatus>({ dirty: false, pending: false });
  const [confirmClose, setConfirmClose] = useState(false);
  const pendingLeave = useRef<() => void>(onClose);
  const requestLeave = (action: () => void) => {
    if (editStatus.pending) return;
    pendingLeave.current = action;
    if (editStatus.dirty) setConfirmClose(true);
    else action();
  };
  const requestClose = () => requestLeave(onClose);
  const currentIndex = adjacentItems.findIndex((candidate) => candidate.id === (item?.id ?? itemId));
  const previousItem = currentIndex > 0 ? adjacentItems[currentIndex - 1] : undefined;
  const nextItem = currentIndex >= 0 ? adjacentItems[currentIndex + 1] : undefined;
  const navigate = (target: DriveItem | undefined) => {
    if (target && onNavigate) requestLeave(() => {
      setEditStatus({ dirty: false, pending: false });
      onNavigate(target);
    });
  };
  const t = useTranslations();
  const titleId = useId();
  const timeZone = useTimeZone();
  const targetItemId = item?.id ?? itemId ?? null;
  const [resolvedItem, setResolvedItem] = useState<{ itemId: string; item: DriveItem | null } | null>(null);
  const [mediaDetailsOpen, setMediaDetailsOpen] = useState(() => readMediaDetailsPreference());
  const activeItem = item ?? (resolvedItem?.itemId === targetItemId ? resolvedItem.item : null);
  const itemResolved = Boolean(item) || (Boolean(targetItemId) && resolvedItem?.itemId === targetItemId);
  const previewAvailable = activeItem ? canOpenFilePreview(activeItem) : true;
  const effectiveWorkspaceId = workspaceId ?? activeItem?.workspaceId ?? undefined;
  const effectiveOpenWith = activeItem ? resolveFileOpenWith(activeItem, openWith ?? null) : null;
  const workspacePreview = isWorkspacePreview(activeItem, effectiveOpenWith);
  const isTextEditable = Boolean(activeItem && isTextEditableFile(activeItem));
  const previewItemId = open && activeItem && previewAvailable ? activeItem.id : null;

  useEffect(() => {
    if (!open || !editStatus.dirty) return;
    return registerNavigationBlocker((transition) => {
      pendingLeave.current = () => {
        setEditStatus({ dirty: false, pending: false });
        transition.retry();
      };
      setConfirmClose(true);
      return true;
    });
  }, [editStatus.dirty, open]);
  const createPreviewLifecycleIntent = useCallback((signal: AbortSignal) => {
    if (!previewItemId) return Promise.reject(new Error("Preview item is unavailable"));
    return createFilePreviewIntent(previewItemId, { signal });
  }, [previewItemId]);
  const pollPreviewLifecycleIntent = useCallback(
    (intent: PreviewIntentResponse, signal: AbortSignal) => fetchPreviewIntentStatus(intent, { signal }),
    [],
  );
  const previewLifecycle = usePreviewLifecycle({
    createIntent: createPreviewLifecycleIntent,
    enabled: Boolean(previewItemId),
    identity: previewItemId,
    pollIntent: pollPreviewLifecycleIntent,
  });

  useEffect(() => {
    if (!open || item || !targetItemId) return;
    let cancelled = false;
    void fetchFileNode(targetItemId)
      .then((node) => {
        if (!cancelled) setResolvedItem({ itemId: targetItemId, item: mapFileNodeToDriveItem(node) });
      })
      .catch(() => {
        if (!cancelled) setResolvedItem({ itemId: targetItemId, item: null });
      });
    return () => {
      cancelled = true;
    };
  }, [item, open, targetItemId]);

  useEffect(() => {
    if (!open || !activeItem || previewAvailable) return;
    showAppToast({
      dedupeKey: `preview-no-artifact-${activeItem.id}`,
      title: t("preview.noArtifact"),
      tone: "info",
    });
    onClose();
  }, [activeItem, onClose, open, previewAvailable, t]);

  const updateMediaDetailsOpen = (nextOpen: boolean) => {
    setMediaDetailsOpen(nextOpen);
    writeMediaDetailsPreference(nextOpen);
  };

  const previewIntent = previewLifecycle.intent;
  const sizeLabel = activeItem ? formatFileSize(sumDriveItemSizes([activeItem], [activeItem]), locale) : "--";
  const downloadActiveItem = () => {
    if (!activeItem) return;
    const pending = prepareDownload({
      key: createDownloadPreparationKey("workspace", [activeItem.id]),
      label: t("app.preparingDownload", { name: activeItem.name }),
    }, () => downloadWorkspaceDriveItem(activeItem, effectiveWorkspaceId ?? undefined));
    if (!pending) return;
    void pending
      .then(() => showAppToast({ title: t("app.downloaded"), tone: "success" }))
      .catch(() => showAppToast({ title: t("share.downloadFailed"), tone: "error" }));
  };
  const copyActivePreviewLink = () => {
    if (!activeItem) return;
    void copyTextToClipboard(createPreviewUrl(activeItem.id))
      .then(() => showAppToast({ title: t("app.copied"), tone: "success" }))
      .catch(() => showAppToast({ title: t("share.createFailed"), tone: "error" }));
  };

  if (activeItem && !previewAvailable) return null;

  return (
    <>
    <AppDialogShell
      aria-labelledby={titleId}
      className={cn("icedr-file-preview-dialog", workspacePreview && "icedr-file-preview-dialog-media")}
      containerClassName={workspacePreview ? "icedr-dialog-container-media" : undefined}
      isDismissable={!editStatus.pending}
      isKeyboardDismissDisabled={editStatus.pending}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) requestClose();
      }}
      open={open}
      palette={palette}
      scroll="inside"
      size="full"
      style={{
        "--file-preview-dialog-height": workspacePreview ? "100dvh" : "min(820px, calc(100dvh - 48px))",
        "--file-preview-dialog-width": workspacePreview ? "100vw" : "min(1160px, calc(100vw - 48px))",
      } as CSSProperties}
    >
      <div
        onKeyDown={(event) => {
          if (event.defaultPrevented || event.nativeEvent.isComposing || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || confirmClose) return;
          if ((event.target as HTMLElement).closest("input, textarea, select, [contenteditable=true], video, audio, [role=slider]")) return;
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            navigate(event.key === "ArrowLeft" ? previousItem : nextItem);
          }
        }}
        className="icedr-file-preview-frame"
        style={
          {
            "--preview-bg": palette.canvas,
            "--preview-border": palette.hairline,
            "--preview-border-strong": palette.hairlineStrong,
            "--preview-focus": palette.focusOutline,
            "--preview-muted": palette.subtle,
            "--preview-panel": palette.surface1,
            "--preview-panel-strong": palette.surface2,
            "--preview-selected": palette.selected,
            "--preview-text": palette.ink,
          } as CSSProperties
        }
      >
        <header className="icedr-file-preview-header">
          <div className="icedr-file-preview-identity">
            <span className="icedr-file-preview-icon">
              {activeItem ? (
                <ItemIcon item={activeItem} palette={palette} size={24} />
              ) : (
                <LocalIcon name="visible" size={24} color={palette.primaryHover} />
              )}
            </span>
            <div className="icedr-file-preview-title-block">
              <h2 className="icedr-truncate" id={titleId}>
                {activeItem?.name ?? t(itemResolved ? "preview.missing" : "preview.title")}
              </h2>
              <span className="icedr-truncate">
                {activeItem ? sizeLabel : itemResolved ? t("preview.missingHint") : t("app.loading")}
              </span>
            </div>
          </div>

          <div className="icedr-file-preview-actions">
            {onNavigate && currentIndex >= 0 ? <>
              <ToolButton disabled={!previousItem || editStatus.pending} label={t("preview.previous")} palette={palette} onClick={() => navigate(previousItem)} visual="surface"><LocalIcon name="arrow_left" size={17} /></ToolButton>
              <ToolButton disabled={!nextItem || editStatus.pending} label={t("preview.next")} palette={palette} onClick={() => navigate(nextItem)} visual="surface"><LocalIcon name="arrow_right" size={17} /></ToolButton>
            </> : null}
            <ToolButton disabled={!activeItem} label={t("actions.download")} palette={palette} onClick={downloadActiveItem} showLabel={!workspacePreview} tone={isTextEditable ? "neutral" : "accent"} visual={isTextEditable ? "surface" : "solid"}>
              <LocalIcon name="download" size={17} />
            </ToolButton>
            <ToolButton disabled={!activeItem} label={t("actions.copyLink")} palette={palette} onClick={copyActivePreviewLink} visual="surface">
              <LocalIcon name="link" size={17} />
            </ToolButton>
            <ToolButton label={t("app.close")} palette={palette} onClick={requestClose} visual="surface">
              <LocalIcon name="cross" size={17} />
            </ToolButton>
          </div>
        </header>

        <div className={cn("icedr-file-preview-body", workspacePreview && "icedr-file-preview-body-media")}>
          <div className="icedr-file-preview-stage">
            {activeItem ? (
              <PreviewLifecycleBoundary
                error={previewLifecycle.error}
                intent={previewIntent}
                loading={previewLifecycle.loading}
                onRetry={previewLifecycle.retry}
                palette={palette}
              >
                <DriveFilePreviewContent
                  key={activeItem.id}
                  item={activeItem}
                  locale={locale}
                  onSaved={onSaved}
                  onEditStatusChange={setEditStatus}
                  onMediaDetailsClose={() => updateMediaDetailsOpen(false)}
                  onMediaDetailsOpen={() => updateMediaDetailsOpen(true)}
                  openWith={openWith ?? null}
                  palette={palette}
                  mediaDetailsOpen={mediaDetailsOpen}
                  previewIntent={previewIntent}
                  timeZone={timeZone}
                  workspaceId={effectiveWorkspaceId ?? null}
                />
              </PreviewLifecycleBoundary>
            ) : itemResolved ? (
              <PreviewStatusPane
                icon="info"
                message={t("preview.missingHint")}
                palette={palette}
                title={t("preview.missing")}
              />
            ) : (
              <PreviewLoadingPane message={t("app.loading")} palette={palette} />
            )}
          </div>
        </div>
      </div>
    </AppDialogShell>
    <ConfirmationDialog
      open={open && confirmClose}
      palette={palette}
      title={t("preview.unsavedTitle")}
      description={t("preview.unsavedDescription")}
      confirmLabel={t("admin.unsavedDiscard")}
      icon="undo"
      tone="warning"
      onClose={() => setConfirmClose(false)}
      onConfirm={() => { setConfirmClose(false); pendingLeave.current(); }}
    />
    </>
  );
}

function readMediaDetailsPreference() {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(mediaDetailsPreferenceKey) === "true";
  } catch {
    return false;
  }
}

function writeMediaDetailsPreference(open: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(mediaDetailsPreferenceKey, open ? "true" : "false");
  } catch {
    // Ignore storage quota/private-mode errors.
  }
}

function resolveFileOpenWith(item: DriveItem, requestedOpenWith: FileOpenWithApp | null) {
  if (requestedOpenWith && isFileOpenWithAvailable(item, requestedOpenWith)) return requestedOpenWith;
  return getDefaultFileOpenWith(item);
}

function DriveFilePreviewContent({
  item,
  locale,
  mediaDetailsOpen,
  onMediaDetailsClose,
  onMediaDetailsOpen,
  onSaved,
  onEditStatusChange,
  openWith: requestedOpenWith,
  palette,
  previewIntent,
  timeZone,
  workspaceId,
}: {
  item: DriveItem;
  locale: Locale;
  mediaDetailsOpen: boolean;
  onMediaDetailsClose: () => void;
  onMediaDetailsOpen: () => void;
  onSaved?: () => void;
  adjacentItems?: DriveItem[];
  onNavigate?: (item: DriveItem) => void;
  onEditStatusChange: (status: PreviewEditStatus) => void;
  openWith: FileOpenWithApp | null;
  palette: Palette;
  previewIntent: PreviewIntentResponse | null;
  timeZone?: string;
  workspaceId: string | null;
}) {
  const t = useTranslations();
  const intentCapability = previewIntent?.capability;
  const previewCapability = intentCapability ?? item.previewCapability;
  const previewItem = useMemo(
    () =>
      intentCapability
        ? { ...item, previewCapability: intentCapability }
        : item,
    [item, intentCapability],
  );
  const kind = getItemKind(previewItem);
  const extension = getItemExtension(previewItem);
  const size = formatFileSize(sumDriveItemSizes([previewItem], [previewItem]), locale);
  const statusLabel = t(getPreviewStatusMessageKey(previewIntent, previewCapability));
  const previewTitle = t(getPreviewTitleMessageKey(previewIntent, previewCapability));
  const openWith = resolveFileOpenWith(previewItem, requestedOpenWith);
  const [mediaState, setMediaState] = useState<{ error: boolean; itemId: string | null; openWith: string; url: string | null }>({
    error: false,
    itemId: null,
    openWith: "",
    url: null,
  });
  const [documentState, setDocumentState] = useState<{
    html: string;
    itemId: string | null;
    openWith: string;
    status: "loading" | "ready" | "error";
    url: string | null;
  }>({ html: "", itemId: null, openWith: "", status: "loading", url: null });
  const [mediaMetadataState, setMediaMetadataState] = useState<PreviewMediaMetadataState>({
    itemId: null,
    openWith: "",
  });
  const canEditText = isTextEditableFile(previewItem);
  const canPreviewDocument = isOfficePreviewFile(previewItem);
  const isPdfDocument = previewCapability?.renderMode === "pdf" || (!previewCapability && extension === "pdf");
  const isDocxDocument = previewCapability?.renderMode === "docx" || (!previewCapability && extension === "docx");
  const isMarkdown = openWith === "markdown" && isMarkdownFile(previewItem);
  const editor = usePreviewTextEditor(previewItem.id, canEditText, onEditStatusChange, onSaved);
  const mediaUrl = mediaState.itemId === previewItem.id && mediaState.openWith === openWith ? mediaState.url : null;
  const mediaError = mediaState.itemId === previewItem.id && mediaState.openWith === openWith && mediaState.error;
  const mediaMetadata =
    mediaMetadataState.itemId === previewItem.id && mediaMetadataState.openWith === openWith ? mediaMetadataState : {};
  const documentMatches = documentState.itemId === previewItem.id && documentState.openWith === openWith;
  const documentHtml = documentMatches ? documentState.html : "";
  const documentUrl = documentMatches ? documentState.url : null;
  const documentStatus: "loading" | "ready" | "error" = documentMatches ? documentState.status : "loading";
  const previewItemRef = useRef(previewItem);
  useEffect(() => {
    previewItemRef.current = previewItem;
  }, [previewItem]);
  const previewItemKey = `${previewItem.id}:${previewItem.modifiedAt ?? ""}:${previewItem.sizeBytes ?? ""}`;

  useEffect(() => {
    if (!["image", "video"].includes(openWith)) return;
    let cancelled = false;
    const currentItem = previewItemRef.current;
    void createWorkspaceDriveItemSourceUrl(currentItem, workspaceId ?? undefined)
      .then((url) => {
        if (!cancelled) setMediaState({ error: false, itemId: currentItem.id, openWith, url });
      })
      .catch(() => {
        if (!cancelled) setMediaState({ error: true, itemId: currentItem.id, openWith, url: null });
      });
    return () => {
      cancelled = true;
    };
  }, [openWith, previewItemKey, workspaceId]);

  useEffect(() => {
    if (openWith !== "office" || !canPreviewDocument) return;
    let cancelled = false;
    let createdUrl: string | null = null;
    const currentItem = previewItemRef.current;
    void createWorkspaceDriveItemBlobUrl(
      currentItem,
      workspaceId ?? undefined,
      isPdfDocument ? { expectedMode: "pdf" } : undefined,
    )
      .then(async (url) => {
        createdUrl = url;
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        if (isDocxDocument) {
          const response = await fetch(url);
          if (cancelled) {
            URL.revokeObjectURL(url);
            return;
          }
          if (!response.ok) throw new Error("Document preview failed");
          const arrayBuffer = await response.arrayBuffer();
          if (cancelled) {
            URL.revokeObjectURL(url);
            return;
          }
          const { default: mammoth } = await import("mammoth/mammoth.browser");
          const result = await mammoth.convertToHtml({ arrayBuffer });
          if (cancelled) {
            URL.revokeObjectURL(url);
            return;
          }
          const cleanHtml = DOMPurify.sanitize(result.value);
          URL.revokeObjectURL(url);
          createdUrl = null;
          setDocumentState((current) => {
            if (current.url) URL.revokeObjectURL(current.url);
            return { html: cleanHtml, itemId: currentItem.id, openWith, status: "ready", url: null };
          });
          return;
        }
        setDocumentState((current) => {
          if (current.url && current.url !== url) URL.revokeObjectURL(current.url);
          return { html: "", itemId: currentItem.id, openWith, status: "ready", url };
        });
      })
      .catch(() => {
        if (createdUrl) {
          URL.revokeObjectURL(createdUrl);
          createdUrl = null;
        }
        if (cancelled) return;
        setDocumentState((current) => {
          if (current.url) URL.revokeObjectURL(current.url);
          return { html: "", itemId: currentItem.id, openWith, status: "error", url: null };
        });
      });
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [canPreviewDocument, isDocxDocument, isPdfDocument, openWith, previewItemKey, workspaceId]);

  const previewNode =
    openWith === "image" && isImagePreviewFile(previewItem) ? (
      <ImagePreview error={mediaError} errorLabel={t("preview.notConfiguredHint")} imageUrl={mediaUrl} item={previewItem} loadingLabel={t("app.loading")} onMetadata={(metadata) => setMediaMetadataState({ ...metadata, itemId: previewItem.id, openWith })} palette={palette} />
    ) : openWith === "video" && isVideoPreviewFile(previewItem) ? (
      <VideoPreview error={mediaError} errorLabel={t("preview.notConfiguredHint")} item={previewItem} loadingLabel={t("app.loading")} onMetadata={(metadata) => setMediaMetadataState({ ...metadata, itemId: previewItem.id, openWith })} palette={palette} videoUrl={mediaUrl} />
    ) : canEditText && editor.failed ? (
      <PreviewStatusPane item={previewItem} palette={palette} title={t("preview.contentLoadFailed")} message={t("preview.contentLoadFailed")} />
    ) : canEditText ? (
      <TextPreviewEditor
        conflict={editor.conflict}
        content={editor.content}
        isMarkdown={isMarkdown}
        loading={editor.loading}
        pending={editor.pending}
        dirty={editor.dirty}
        onChange={editor.change}
        onForceSave={() => void editor.forceSave()}
        onReload={() => void editor.reload()}
        onSave={() => void editor.save()}
        palette={palette}
        t={t}
      />
    ) : canPreviewDocument && openWith === "office" ? (
      <OfficePreview
        documentHtml={documentHtml}
        documentStatus={documentStatus}
        documentUrl={documentUrl}
        isDocx={isDocxDocument}
        isPdf={isPdfDocument}
        item={previewItem}
        palette={palette}
        t={t}
      />
    ) : (
      <PreviewStatusPane
        item={previewItem}
        message={statusLabel}
        metrics={[
          { label: t("files.type"), value: t(`files.kind.${kind}`) },
          { label: t("files.size"), value: size },
          { label: t("preview.status"), value: statusLabel },
        ]}
        palette={palette}
        title={previewTitle}
      />
    );

  const showMetadata = !canEditText && (openWith === "image" || openWith === "video");
  const showWorkspaceChrome = showMetadata || (canPreviewDocument && openWith === "office");
  const workspaceMode = showMetadata ? "media" : canEditText ? "text" : canPreviewDocument ? "document" : "status";

  return (
    <div className="icedr-preview-workspace" data-mode={workspaceMode}>
      {showWorkspaceChrome ? (
        <div
          className="icedr-preview-media-layout"
          data-details-open={(showMetadata && mediaDetailsOpen) || (canPreviewDocument && openWith === "office") ? "true" : "false"}
        >
          <div className="icedr-preview-media-stage">
            <PreviewZoomStage
              detailsOpen={showMetadata ? mediaDetailsOpen : undefined}
              key={`${previewItem.id}-${openWith}`}
              onToggleDetails={showMetadata ? () => {
                if (mediaDetailsOpen) onMediaDetailsClose();
                else onMediaDetailsOpen();
              } : undefined}
              palette={palette}
              showZoomControls={!(workspaceMode === "document" && isPdfDocument)}
            >
              {previewNode}
            </PreviewZoomStage>
          </div>
          {showMetadata && mediaDetailsOpen ? (
            <DrivePreviewMetadataPanel
              item={previewItem}
              locale={locale}
              mediaMetadata={mediaMetadata}
              onClose={onMediaDetailsClose}
              onVersionRestored={onSaved}
              openWith={openWith}
              palette={palette}
              timeZone={timeZone}
            />
          ) : canPreviewDocument && openWith === "office" ? (
            <DrivePreviewMetadataPanel
              closeable={false}
              item={previewItem}
              locale={locale}
              mediaMetadata={{}}
              onClose={onMediaDetailsClose}
              onVersionRestored={onSaved}
              openWith={openWith}
              palette={palette}
              timeZone={timeZone}
            />
          ) : null}
        </div>
      ) : (
        <div className="icedr-preview-simple-stage">{previewNode}</div>
      )}
    </div>
  );
}

function isWorkspacePreview(item: DriveItem | null | undefined, openWith: FileOpenWithApp | null) {
  if (!item) return false;
  return (
    (openWith === "image" && isImagePreviewFile(item)) ||
    (openWith === "video" && isVideoPreviewFile(item)) ||
    (openWith === "office" && isOfficePreviewFile(item))
  );
}

function PreviewZoomStage({
  children,
  detailsOpen,
  onToggleDetails,
  palette,
  showZoomControls = true,
}: {
  children: React.ReactNode;
  detailsOpen?: boolean;
  onToggleDetails?: () => void;
  palette: Palette;
  showZoomControls?: boolean;
}) {
  const t = useTranslations();
  const [zoom, setZoom] = useState(100);
  const decreaseZoom = () => setZoom((current) => Math.max(50, current - 10));
  const increaseZoom = () => setZoom((current) => Math.min(160, current + 10));
  const resetZoom = () => setZoom(100);
  const showToolbar = showZoomControls || Boolean(onToggleDetails);

  return (
    <div className="icedr-preview-zoom-stage">
      {showToolbar ? (
        <div className="icedr-preview-media-toolbar" role="toolbar" aria-label={t("preview.title")}>
          {showZoomControls ? (
            <>
              <ToolButton disabled={zoom <= 50} label={t("preview.zoomOut")} palette={palette} size="sm" onClick={decreaseZoom} visual="surface">
                <LocalIcon name="minus" size={15} />
              </ToolButton>
              <button className="icedr-preview-zoom-value" type="button" onClick={resetZoom} aria-label={`${zoom}%, ${t("preview.zoomReset")}`}>
                {zoom}%
              </button>
              <ToolButton disabled={zoom >= 160} label={t("preview.zoomIn")} palette={palette} size="sm" onClick={increaseZoom} visual="surface">
                <LocalIcon name="plus" size={15} />
              </ToolButton>
              <ToolButton label={t("preview.zoomReset")} palette={palette} size="sm" onClick={resetZoom} visual="surface">
                <LocalIcon name="expand" size={15} />
              </ToolButton>
            </>
          ) : null}
          {onToggleDetails ? (
            <ToolButton active={detailsOpen} label={t("app.details")} palette={palette} size="sm" onClick={onToggleDetails} visual="surface">
              <LocalIcon name="info" size={15} />
            </ToolButton>
          ) : null}
        </div>
      ) : null}
      <div className="icedr-preview-canvas">
        <div className="icedr-preview-zoom-surface" style={{ "--preview-zoom": zoom / 100 } as CSSProperties}>
          {children}
        </div>
      </div>
    </div>
  );
}

function PreviewStatusPane({
  icon = "visible",
  item,
  message,
  metrics,
  palette,
  title,
}: {
  icon?: "info" | "visible";
  item?: DriveItem;
  message: string;
  metrics?: Array<{ label: string; value: string }>;
  palette: Palette;
  title: string;
}) {
  return (
    <div
      style={{
        alignItems: "center",
        display: "flex",
        flexDirection: "column",
        gap: "14px",
        justifyContent: "center",
        marginInline: "auto",
        maxWidth: "520px",
        minHeight: "360px",
        textAlign: "center",
      }}
    >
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
        {item ? <ItemIcon item={item} palette={palette} size={24} /> : <LocalIcon name={icon} size={24} color={palette.primaryHover} />}
      </span>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        {/* Preserve the compact preview title's existing line breaks. */}
        <span style={{ color: palette.ink, display: "block", fontSize: "calc(var(--text-ui-lg) - 2px)", fontWeight: "var(--font-weight-semibold)", lineHeight: 1.4 }}>{title}</span>
        <span style={{ color: palette.subtle, display: "block", lineHeight: 1.55 }}>{message}</span>
      </div>
      {metrics?.length ? (
        <div style={{ display: "grid", gap: "10px 16px", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", textAlign: "left", width: "min(420px, 100%)" }}>
          {metrics.map((metric) => (
            <PreviewMetric key={metric.label} label={metric.label} palette={palette} value={metric.value} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function PreviewMetric({ label, palette, value }: { label: string; palette: Palette; value: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
      <span style={{ color: palette.subtle, display: "block", fontSize: "var(--text-ui-xs)" }}>{label}</span>
      <span style={{ color: palette.ink, display: "block", fontWeight: "var(--font-weight-semibold)" }}>{value}</span>
    </div>
  );
}

type PreviewMediaMetadataState = PreviewMediaMetadata & {
  itemId: string | null;
  openWith: string;
};

function PreviewLoadingPane({ message, palette }: { message: string; palette: Palette }) {
  return (
    <div className="icedr-preview-loading">
      <LoadingSpinner palette={palette} size={26} />
      <span>{message}</span>
    </div>
  );
}

function ImagePreview({
  error,
  errorLabel,
  imageUrl,
  item,
  loadingLabel,
  onMetadata,
  palette,
}: {
  error: boolean;
  errorLabel: string;
  imageUrl: string | null;
  item: DriveItem;
  loadingLabel: string;
  onMetadata: (metadata: PreviewMediaMetadata) => void;
  palette: Palette;
}) {
  const [metadata, setMetadata] = useState<PreviewMediaMetadata>({});
  const [loadErrorUrl, setLoadErrorUrl] = useState<string | null>(null);
  const aspectRatio = metadata.width && metadata.height ? `${metadata.width} / ${metadata.height}` : undefined;
  const failed = error || Boolean(imageUrl && loadErrorUrl === imageUrl);

  return (
    <div
      className="icedr-preview-media-viewer"
      style={{
        "--preview-media-border": palette.hairline,
        "--preview-media-aspect-ratio": aspectRatio,
      } as CSSProperties}
    >
      {imageUrl && !failed ? (
        <img
          alt={item.name}
          onError={() => setLoadErrorUrl(imageUrl)}
          onLoad={(event) => {
            const image = event.currentTarget;
            const nextMetadata = {
              aspectRatio: formatAspectRatio(image.naturalWidth, image.naturalHeight),
              height: image.naturalHeight || undefined,
              width: image.naturalWidth || undefined,
            };
            setMetadata(nextMetadata);
            onMetadata(nextMetadata);
          }}
          src={imageUrl}
          className="icedr-preview-media-object"
        />
      ) : failed ? (
        <span className="icedr-preview-media-error">{errorLabel}</span>
      ) : (
        <PreviewLoadingPane message={loadingLabel} palette={palette} />
      )}
    </div>
  );
}

function VideoPreview({
  error,
  errorLabel,
  item,
  loadingLabel,
  onMetadata,
  palette,
  videoUrl,
}: {
  error: boolean;
  errorLabel: string;
  item: DriveItem;
  loadingLabel: string;
  onMetadata: (metadata: PreviewMediaMetadata) => void;
  palette: Palette;
  videoUrl: string | null;
}) {
  const [metadata, setMetadata] = useState<PreviewMediaMetadata>({});
  const [loadErrorUrl, setLoadErrorUrl] = useState<string | null>(null);
  const aspectRatio = metadata.width && metadata.height ? `${metadata.width} / ${metadata.height}` : undefined;
  const failed = error || Boolean(videoUrl && loadErrorUrl === videoUrl);

  return (
    <div
      className="icedr-preview-media-viewer"
      style={{
        "--preview-media-border": palette.hairline,
        "--preview-media-aspect-ratio": aspectRatio,
      } as CSSProperties}
    >
      {videoUrl && !failed ? (
        <video
          className="icedr-preview-media-object"
          controls
          onError={() => setLoadErrorUrl(videoUrl)}
          onLoadedMetadata={(event) => {
            const video = event.currentTarget;
            const nextMetadata = {
              aspectRatio: formatAspectRatio(video.videoWidth, video.videoHeight),
              duration: Number.isFinite(video.duration) ? formatDuration(video.duration) : undefined,
              height: video.videoHeight || undefined,
              width: video.videoWidth || undefined,
            };
            setMetadata(nextMetadata);
            onMetadata(nextMetadata);
          }}
          playsInline
          preload="metadata"
          src={videoUrl}
          title={item.name}
        />
      ) : failed ? (
        <span className="icedr-preview-media-error">{errorLabel}</span>
      ) : (
        <PreviewLoadingPane message={loadingLabel} palette={palette} />
      )}
    </div>
  );
}

function OfficePreview({
  documentHtml,
  documentStatus,
  documentUrl,
  isDocx,
  isPdf,
  item,
  palette,
  t,
}: {
  documentHtml: string;
  documentStatus: "loading" | "ready" | "error";
  documentUrl: string | null;
  isDocx: boolean;
  isPdf: boolean;
  item: DriveItem;
  palette: Palette;
  t: ReturnType<typeof useTranslations>;
}) {
  if (documentStatus === "loading" && (isPdf || isDocx)) {
    return <PreviewLoadingPane message={t("app.loading")} palette={palette} />;
  }

  if (documentStatus === "error") {
    return (
      <PreviewStatusPane
        item={item}
        message={t("preview.notConfiguredHint")}
        palette={palette}
        title={t("preview.contentLoadFailed")}
      />
    );
  }

  if (isPdf && documentUrl) {
    return (
      <iframe
        className="icedr-preview-document-frame"
        src={documentUrl}
        title={item.name}
      />
    );
  }

  if (isDocx && documentStatus === "ready") {
    return (
      <div className="icedr-preview-document-shell">
        <div className="icedr-preview-document" dangerouslySetInnerHTML={{ __html: documentHtml }} />
      </div>
    );
  }

  return (
    <PreviewStatusPane
      item={item}
      message={t("preview.notConfiguredHint")}
      palette={palette}
      title={t("preview.notConfigured")}
    />
  );
}

function TextPreviewEditor({
  conflict,
  content,
  isMarkdown,
  loading,
  pending,
  dirty,
  onChange,
  onForceSave,
  onReload,
  onSave,
  palette,
  t,
}: {
  conflict: boolean;
  content: string;
  isMarkdown: boolean;
  loading: boolean;
  pending: boolean;
  dirty: boolean;
  onChange: (value: string) => void;
  onForceSave: () => void;
  onReload: () => void;
  onSave: () => void;
  palette: Palette;
  t: ReturnType<typeof useTranslations>;
}) {
  const deferredContent = useDeferredValue(content);
  const markdownHtml = useMemo(() => {
    if (!isMarkdown) return "";
    return DOMPurify.sanitize(marked.parse(deferredContent || "", { async: false }) as string);
  }, [deferredContent, isMarkdown]);

  return (
    <div
      className="icedr-preview-editor-grid"
      style={{
        "--preview-editor-bg": palette.surface1,
        "--preview-editor-border": palette.hairline,
        "--preview-editor-columns": isMarkdown ? "minmax(0, 1fr) minmax(0, 1fr)" : "minmax(0, 1fr)",
        "--preview-editor-focus": palette.focusOutline,
        "--preview-editor-muted": palette.subtle,
        "--preview-editor-panel": palette.surface2,
        "--preview-editor-text": palette.ink,
      } as CSSProperties}
    >
      <div className="icedr-preview-editor-pane">
        <div className="icedr-preview-editor-toolbar">
          <span className="icedr-preview-editor-title">
            {isMarkdown ? t("preview.editor") : t("preview.plainText")}
          </span>
          <ToolButton showLabel disabled={loading || !dirty} isPending={pending} label={t("preview.save")} palette={palette} onClick={onSave} tone="accent" visual="solid">
            <LocalIcon name="save" size={17} />
          </ToolButton>
        </div>
        {conflict ? (
          <div
            role="alert"
            style={{
              alignItems: "center",
              background: `color-mix(in srgb, ${palette.warning} 12%, ${palette.surface2})`,
              borderBottom: `1px solid ${palette.hairline}`,
              color: palette.ink,
              display: "flex",
              flexWrap: "wrap",
              gap: "8px",
              justifyContent: "space-between",
              padding: "8px 12px",
              fontSize: "var(--text-ui-xs)",
            }}
          >
            <span>{t("preview.conflictDescription")}</span>
            <div style={{ display: "flex", gap: "8px" }}>
              <ToolButton showLabel disabled={pending} label={t("preview.reloadLatest")} palette={palette} size="sm" visual="surface" onClick={onReload}>
                <LocalIcon name="refresh" size={14} />
              </ToolButton>
              <ToolButton showLabel disabled={pending} label={t("preview.overwriteAnyway")} palette={palette} size="sm" tone="danger" visual="solid" onClick={onForceSave}>
                <LocalIcon name="save" size={14} />
              </ToolButton>
            </div>
          </div>
        ) : null}
        <textarea
          aria-label={t("preview.editor")}
          className="icedr-preview-editor-textarea"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              if (dirty && !loading && !pending) onSave();
            }
          }}
          disabled={loading || pending}
          spellCheck={false}
          value={loading ? "" : content}
        />
      </div>
      {isMarkdown ? <MarkdownPreview html={markdownHtml} palette={palette} /> : null}
    </div>
  );
}

function MarkdownPreview({ html, palette }: { html: string; palette: Palette }) {
  return (
    <div
      className="icedr-preview-markdown-pane"
      style={{
        "--preview-editor-border": palette.hairline,
        "--preview-editor-panel": palette.surface2,
        "--preview-editor-text": palette.ink,
      } as CSSProperties}
    >
      <div className="icedr-preview-markdown" dangerouslySetInnerHTML={{ __html: html || "" }} />
    </div>
  );
}

function formatAspectRatio(width: number, height: number) {
  if (!width || !height) return undefined;
  const divisor = greatestCommonDivisor(width, height);
  return `${Math.round(width / divisor)}:${Math.round(height / divisor)}`;
}

function formatDuration(seconds: number) {
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const rest = totalSeconds % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function greatestCommonDivisor(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const next = x % y;
    x = y;
    y = next;
  }
  return x || 1;
}
