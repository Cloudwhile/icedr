"use client";

import { marked } from "marked";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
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
  isAudioPreviewFile,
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
import { sanitizePreviewHtml } from "@/features/file/preview-sanitize";
import { usePreviewLifecycle } from "@/features/file/use-preview-lifecycle";
import {
  getPreviewStatusMessageKey,
  getPreviewTitleMessageKey,
} from "@/features/file/preview-status";
import { fetchFileNode } from "@/lib/drive-api";
import { ConfirmationDialog } from "./confirmation-dialog";
import { usePreviewTextEditor, type PreviewEditStatus } from "./use-preview-text-editor";

const mediaDetailsPreferenceKey = "icedr.preview.mediaDetailsOpen";
const desktopDetailsBreakpointPx = 1180;
const compactEditorBreakpointPx = 720;
const zoomSteps = [25, 50, 75, 100, 125, 150, 200, 250, 300] as const;

type MarkdownViewMode = "split" | "preview" | "source";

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
  const [contentRevision, setContentRevision] = useState(0);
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
    if (target && onNavigate) {
      requestLeave(() => {
        setEditStatus({ dirty: false, pending: false });
        onNavigate(target);
      });
    }
  };
  const t = useTranslations();
  const titleId = useId();
  const timeZone = useTimeZone();
  const targetItemId = item?.id ?? itemId ?? null;
  const [resolvedItem, setResolvedItem] = useState<{ itemId: string; item: DriveItem | null; revision: number } | null>(null);
  const [mediaDetailsOpen, setMediaDetailsOpen] = useState(() => readMediaDetailsPreference());
  const [documentDetailsOpen, setDocumentDetailsOpen] = useState(() => isWideDesktopViewport());
  const activeItem = item ?? (resolvedItem?.itemId === targetItemId ? resolvedItem.item : null);
  const itemResolved = Boolean(item) || (Boolean(targetItemId) && resolvedItem?.itemId === targetItemId);
  const previewAvailable = activeItem ? canOpenFilePreview(activeItem) : true;
  const effectiveWorkspaceId = workspaceId ?? activeItem?.workspaceId ?? undefined;
  const effectiveOpenWith = activeItem ? resolveFileOpenWith(activeItem, openWith ?? null) : null;
  const workspacePreview = isWorkspacePreview(activeItem, effectiveOpenWith);
  const isTextEditable = Boolean(activeItem && isTextEditableFile(activeItem));
  const previewItemId = open && activeItem && previewAvailable ? activeItem.id : null;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia(`(max-width: ${desktopDetailsBreakpointPx}px)`);
    const handleChange = () => {
      if (mediaQuery.matches) {
        setDocumentDetailsOpen(false);
      }
    };
    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, []);

  useEffect(() => {
    if (!open || !activeItem?.name || typeof document === "undefined") return;
    const previousTitle = document.title;
    const nextTitle = `${activeItem.name} · ${t("preview.title")} · ICEDR`;
    document.title = nextTitle;
    return () => {
      if (document.title === nextTitle) {
        document.title = previousTitle;
      }
    };
  }, [activeItem?.name, open, t]);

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
        if (!cancelled) {
          setResolvedItem({
            item: mapFileNodeToDriveItem(node),
            itemId: targetItemId,
            revision: contentRevision,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedItem({ item: null, itemId: targetItemId, revision: contentRevision });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [contentRevision, item, open, targetItemId]);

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

  const handleContentMutated = useCallback(() => {
    setContentRevision((current) => current + 1);
    onSaved?.();
  }, [onSaved]);

  const previewIntent = previewLifecycle.intent;
  const sizeLabel = activeItem ? formatFileSize(sumDriveItemSizes([activeItem], [activeItem]), locale) : "--";
  const downloadActiveItem = useCallback(() => {
    if (!activeItem) return;
    const pending = prepareDownload({
      key: createDownloadPreparationKey("workspace", [activeItem.id]),
      label: t("app.preparingDownload", { name: activeItem.name }),
    }, () => downloadWorkspaceDriveItem(activeItem, effectiveWorkspaceId ?? undefined));
    if (!pending) return;
    void pending
      .then(() => showAppToast({ title: t("app.downloaded"), tone: "success" }))
      .catch(() => showAppToast({ title: t("share.downloadFailed"), tone: "error" }));
  }, [activeItem, effectiveWorkspaceId, t]);

  const copyActivePreviewLink = () => {
    if (!activeItem) return;
    void copyTextToClipboard(createPreviewUrl(activeItem.id))
      .then(() => showAppToast({ title: t("app.copied"), tone: "success" }))
      .catch(() => showAppToast({ title: t("app.copyFailed"), tone: "error" }));
  };

  if (activeItem && !previewAvailable) return null;

  const secondaryHeaderVisual = workspacePreview ? "surface" : "quiet";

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
            if (
              event.defaultPrevented ||
              event.nativeEvent.isComposing ||
              event.repeat ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              confirmClose
            ) {
              return;
            }
            if ((event.target as HTMLElement).closest("input, textarea, select, [contenteditable=true], video, audio, [role=slider]")) {
              return;
            }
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
              {onNavigate && currentIndex >= 0 ? (
                <>
                  <ToolButton
                    disabled={!previousItem || editStatus.pending}
                    label={t("preview.previous")}
                    palette={palette}
                    onClick={() => navigate(previousItem)}
                    visual={secondaryHeaderVisual}
                  >
                    <LocalIcon name="arrow_left" size={17} />
                  </ToolButton>
                  <ToolButton
                    disabled={!nextItem || editStatus.pending}
                    label={t("preview.next")}
                    palette={palette}
                    onClick={() => navigate(nextItem)}
                    visual={secondaryHeaderVisual}
                  >
                    <LocalIcon name="arrow_right" size={17} />
                  </ToolButton>
                </>
              ) : null}
              <ToolButton
                disabled={!activeItem}
                label={t("actions.download")}
                palette={palette}
                onClick={downloadActiveItem}
                showLabel={!workspacePreview}
                tone={isTextEditable ? "neutral" : "accent"}
                visual={isTextEditable ? "surface" : "solid"}
              >
                <LocalIcon name="download" size={17} />
              </ToolButton>
              <ToolButton
                className="icedr-file-preview-copy-link"
                disabled={!activeItem}
                label={t("actions.copyLink")}
                palette={palette}
                onClick={copyActivePreviewLink}
                visual={secondaryHeaderVisual}
              >
                <LocalIcon name="link" size={17} />
              </ToolButton>
              <ToolButton label={t("app.close")} palette={palette} onClick={requestClose} visual={secondaryHeaderVisual}>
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
                  onDownload={downloadActiveItem}
                  onRetry={previewLifecycle.retry}
                  palette={palette}
                >
                  <DriveFilePreviewContent
                    key={activeItem.id}
                    contentRevision={contentRevision}
                    documentDetailsOpen={documentDetailsOpen}
                    item={activeItem}
                    locale={locale}
                    mediaDetailsOpen={mediaDetailsOpen}
                    onDocumentDetailsChange={setDocumentDetailsOpen}
                    onDownload={downloadActiveItem}
                    onEditStatusChange={setEditStatus}
                    onMediaDetailsClose={() => updateMediaDetailsOpen(false)}
                    onMediaDetailsOpen={() => updateMediaDetailsOpen(true)}
                    onSaved={onSaved}
                    onVersionRestored={handleContentMutated}
                    openWith={openWith ?? null}
                    palette={palette}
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
        onConfirm={() => {
          setConfirmClose(false);
          pendingLeave.current();
        }}
      />
    </>
  );
}

function isWideDesktopViewport() {
  if (typeof window === "undefined") return true;
  return window.innerWidth > desktopDetailsBreakpointPx;
}

function isCompactEditorViewport() {
  if (typeof window === "undefined") return false;
  return window.innerWidth <= compactEditorBreakpointPx;
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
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
  contentRevision,
  documentDetailsOpen,
  item,
  locale,
  mediaDetailsOpen,
  onDocumentDetailsChange,
  onDownload,
  onEditStatusChange,
  onMediaDetailsClose,
  onMediaDetailsOpen,
  onSaved,
  onVersionRestored,
  openWith: requestedOpenWith,
  palette,
  previewIntent,
  timeZone,
  workspaceId,
}: {
  contentRevision: number;
  documentDetailsOpen: boolean;
  item: DriveItem;
  locale: Locale;
  mediaDetailsOpen: boolean;
  onDocumentDetailsChange: (open: boolean) => void;
  onDownload: () => void;
  onEditStatusChange: (status: PreviewEditStatus) => void;
  onMediaDetailsClose: () => void;
  onMediaDetailsOpen: () => void;
  onSaved?: () => void;
  onVersionRestored?: () => void;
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
    () => (intentCapability ? { ...item, previewCapability: intentCapability } : item),
    [item, intentCapability],
  );
  const kind = getItemKind(previewItem);
  const extension = getItemExtension(previewItem);
  const size = formatFileSize(sumDriveItemSizes([previewItem], [previewItem]), locale);
  const statusLabel = t(getPreviewStatusMessageKey(previewIntent, previewCapability));
  const previewTitle = t(getPreviewTitleMessageKey(previewIntent, previewCapability));
  const openWith = resolveFileOpenWith(previewItem, requestedOpenWith);
  const [mediaRetryNonce, setMediaRetryNonce] = useState(0);
  const [documentRetryNonce, setDocumentRetryNonce] = useState(0);
  const [mediaState, setMediaState] = useState<{
    error: boolean;
    itemId: string | null;
    openWith: string;
    revisionKey: string;
    url: string | null;
  }>({
    error: false,
    itemId: null,
    openWith: "",
    revisionKey: "",
    url: null,
  });
  const [documentState, setDocumentState] = useState<{
    html: string;
    itemId: string | null;
    openWith: string;
    revisionKey: string;
    status: "loading" | "ready" | "error";
    url: string | null;
  }>({ html: "", itemId: null, openWith: "", revisionKey: "", status: "loading", url: null });
  const [mediaMetadataState, setMediaMetadataState] = useState<PreviewMediaMetadataState>({
    itemId: null,
    openWith: "",
  });

  const canEditText = isTextEditableFile(previewItem);
  const canPreviewDocument = isOfficePreviewFile(previewItem);
  const isPdfDocument = previewCapability?.renderMode === "pdf" || (!previewCapability && extension === "pdf");
  const isDocxDocument = previewCapability?.renderMode === "docx" || (!previewCapability && extension === "docx");
  const hasMarkdownSupport = isMarkdownFile(previewItem);
  const initialMarkdownMode: MarkdownViewMode =
    openWith === "text" ? "source" : isCompactEditorViewport() ? "preview" : "split";
  const editor = usePreviewTextEditor(
    previewItem.id,
    canEditText,
    onEditStatusChange,
    onSaved,
    contentRevision,
  );

  const previewItemRef = useRef(previewItem);
  useEffect(() => {
    previewItemRef.current = previewItem;
  }, [previewItem]);

  const previewItemKey = `${previewItem.id}:${previewItem.modifiedAt ?? ""}:${previewItem.sizeBytes ?? ""}:${contentRevision}`;
  const mediaRevisionKey = `${previewItemKey}:${mediaRetryNonce}`;
  const documentRevisionKey = `${previewItemKey}:${documentRetryNonce}`;

  const mediaMatches =
    mediaState.itemId === previewItem.id &&
    mediaState.openWith === openWith &&
    mediaState.revisionKey === mediaRevisionKey;
  const mediaUrl = mediaMatches ? mediaState.url : null;
  const mediaError = mediaMatches && mediaState.error;

  const mediaMetadata =
    mediaMetadataState.itemId === previewItem.id && mediaMetadataState.openWith === openWith
      ? mediaMetadataState
      : {};

  const documentMatches =
    documentState.itemId === previewItem.id &&
    documentState.openWith === openWith &&
    documentState.revisionKey === documentRevisionKey;
  const documentHtml = documentMatches ? documentState.html : "";
  const documentUrl = documentMatches ? documentState.url : null;
  const documentStatus: "loading" | "ready" | "error" = documentMatches ? documentState.status : "loading";

  useEffect(() => {
    if (!["image", "video", "audio"].includes(openWith)) return;
    let cancelled = false;
    const controller = new AbortController();
    const currentItem = previewItemRef.current;
    void createWorkspaceDriveItemSourceUrl(currentItem, workspaceId ?? undefined, {
      signal: controller.signal,
    })
      .then((url) => {
        if (!cancelled) {
          setMediaState({
            error: false,
            itemId: currentItem.id,
            openWith,
            revisionKey: mediaRevisionKey,
            url,
          });
        }
      })
      .catch((error) => {
        if (!cancelled && !isAbortError(error)) {
          setMediaState({
            error: true,
            itemId: currentItem.id,
            openWith,
            revisionKey: mediaRevisionKey,
            url: null,
          });
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [mediaRevisionKey, openWith, workspaceId]);

  useEffect(() => {
    if (openWith !== "office" || !canPreviewDocument) return;
    let cancelled = false;
    const controller = new AbortController();
    let createdUrl: string | null = null;
    const currentItem = previewItemRef.current;
    void createWorkspaceDriveItemBlobUrl(
      currentItem,
      workspaceId ?? undefined,
      isPdfDocument ? { expectedMode: "pdf", signal: controller.signal } : { signal: controller.signal },
    )
      .then(async (url) => {
        createdUrl = url;
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        if (isDocxDocument) {
          const response = await fetch(url, { signal: controller.signal });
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
          const cleanHtml = sanitizePreviewHtml(result.value);
          URL.revokeObjectURL(url);
          createdUrl = null;
          setDocumentState((current) => {
            if (current.url) URL.revokeObjectURL(current.url);
            return {
              html: cleanHtml,
              itemId: currentItem.id,
              openWith,
              revisionKey: documentRevisionKey,
              status: "ready",
              url: null,
            };
          });
          return;
        }
        setDocumentState((current) => {
          if (current.url && current.url !== url) URL.revokeObjectURL(current.url);
          return {
            html: "",
            itemId: currentItem.id,
            openWith,
            revisionKey: documentRevisionKey,
            status: "ready",
            url,
          };
        });
      })
      .catch((error) => {
        if (createdUrl) {
          URL.revokeObjectURL(createdUrl);
          createdUrl = null;
        }
        if (cancelled || isAbortError(error)) return;
        setDocumentState((current) => {
          if (current.url) URL.revokeObjectURL(current.url);
          return {
            html: "",
            itemId: currentItem.id,
            openWith,
            revisionKey: documentRevisionKey,
            status: "error",
            url: null,
          };
        });
      });
    return () => {
      cancelled = true;
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [canPreviewDocument, documentRevisionKey, isDocxDocument, isPdfDocument, openWith, workspaceId]);

  useEffect(() => {
    return () => {
      if (documentState.url) URL.revokeObjectURL(documentState.url);
    };
  }, [documentState.url]);

  const showMetadata =
    !canEditText && (openWith === "image" || openWith === "video" || openWith === "audio");
  const isOfficeWorkspace = !canEditText && canPreviewDocument && openWith === "office";
  const showWorkspaceChrome = showMetadata || isOfficeWorkspace;
  const workspaceMode = showMetadata ? "media" : canEditText ? "text" : canPreviewDocument ? "document" : "status";
  const detailsOpen = showMetadata ? mediaDetailsOpen : isOfficeWorkspace ? documentDetailsOpen : false;
  const showZoomControls = openWith === "image" || (isOfficeWorkspace && isDocxDocument);

  const renderPreviewNode = (zoomContext?: ZoomRenderContext) => {
    if (openWith === "image" && isImagePreviewFile(previewItem)) {
      return (
        <ImagePreview
          error={mediaError}
          errorLabel={t("preview.mediaLoadFailed")}
          imageUrl={mediaUrl}
          item={previewItem}
          loadingLabel={t("app.loading")}
          onDownload={onDownload}
          onMetadata={(metadata) => setMediaMetadataState({ ...metadata, itemId: previewItem.id, openWith })}
          onRetry={() => setMediaRetryNonce((n) => n + 1)}
          palette={palette}
          t={t}
          zoomContext={zoomContext}
        />
      );
    }
    if (openWith === "video" && isVideoPreviewFile(previewItem)) {
      return (
        <VideoPreview
          error={mediaError}
          errorLabel={t("preview.mediaLoadFailed")}
          item={previewItem}
          loadingLabel={t("app.loading")}
          onDownload={onDownload}
          onMetadata={(metadata) => setMediaMetadataState({ ...metadata, itemId: previewItem.id, openWith })}
          onRetry={() => setMediaRetryNonce((n) => n + 1)}
          palette={palette}
          t={t}
          videoUrl={mediaUrl}
        />
      );
    }
    if (openWith === "audio" && isAudioPreviewFile(previewItem)) {
      return (
        <AudioPreview
          audioUrl={mediaUrl}
          error={mediaError}
          errorLabel={t("preview.mediaLoadFailed")}
          item={previewItem}
          loadingLabel={t("app.loading")}
          onDownload={onDownload}
          onMetadata={(metadata) => setMediaMetadataState({ ...metadata, itemId: previewItem.id, openWith })}
          onRetry={() => setMediaRetryNonce((n) => n + 1)}
          palette={palette}
          t={t}
        />
      );
    }
    if (canEditText && editor.failed) {
      return (
        <PreviewStatusPane
          item={previewItem}
          message={t("preview.contentLoadFailed")}
          onDownload={onDownload}
          onRetry={() => void editor.reload()}
          palette={palette}
          t={t}
          title={t("preview.loadFailedTitle")}
        />
      );
    }
    if (canEditText) {
      return (
        <TextPreviewEditor
          conflict={editor.conflict}
          content={editor.content}
          dirty={editor.dirty}
          hasMarkdownSupport={hasMarkdownSupport}
          initialViewMode={initialMarkdownMode}
          loading={editor.loading}
          onChange={editor.change}
          onForceSave={() => void editor.forceSave()}
          onReload={() => void editor.reload()}
          onSave={() => void editor.save()}
          palette={palette}
          pending={editor.pending}
          t={t}
        />
      );
    }
    if (isOfficeWorkspace) {
      return (
        <OfficePreview
          documentHtml={documentHtml}
          documentStatus={documentStatus}
          documentUrl={documentUrl}
          isDocx={isDocxDocument}
          isPdf={isPdfDocument}
          item={previewItem}
          onDownload={onDownload}
          onRetry={() => setDocumentRetryNonce((n) => n + 1)}
          palette={palette}
          t={t}
          zoom={zoomContext?.zoom ?? 100}
        />
      );
    }
    return (
      <PreviewStatusPane
        item={previewItem}
        message={statusLabel}
        metrics={[
          { label: t("files.type"), value: t(`files.kind.${kind}`) },
          { label: t("files.size"), value: size },
          { label: t("preview.status"), value: statusLabel },
        ]}
        onDownload={onDownload}
        palette={palette}
        t={t}
        title={previewTitle}
      />
    );
  };

  return (
    <div className="icedr-preview-workspace" data-mode={workspaceMode}>
      {showWorkspaceChrome ? (
        <div
          className="icedr-preview-media-layout"
          data-details-open={detailsOpen ? "true" : "false"}
        >
          <div className="icedr-preview-media-stage">
            <PreviewZoomStage
              detailsOpen={detailsOpen}
              key={`${previewItem.id}-${openWith}`}
              onToggleDetails={() => {
                if (showMetadata) {
                  if (mediaDetailsOpen) onMediaDetailsClose();
                  else onMediaDetailsOpen();
                } else {
                  onDocumentDetailsChange(!documentDetailsOpen);
                }
              }}
              palette={palette}
              showZoomControls={showZoomControls}
            >
              {(zoomContext) => renderPreviewNode(zoomContext)}
            </PreviewZoomStage>
          </div>
          {detailsOpen ? (
            <DrivePreviewMetadataPanel
              closeable
              item={previewItem}
              locale={locale}
              mediaMetadata={showMetadata ? mediaMetadata : {}}
              onClose={showMetadata ? onMediaDetailsClose : () => onDocumentDetailsChange(false)}
              onVersionRestored={onVersionRestored}
              openWith={openWith}
              palette={palette}
              timeZone={timeZone}
            />
          ) : null}
        </div>
      ) : (
        <div className="icedr-preview-simple-stage">{renderPreviewNode()}</div>
      )}
    </div>
  );
}

function isWorkspacePreview(item: DriveItem | null | undefined, openWith: FileOpenWithApp | null) {
  if (!item) return false;
  return (
    (openWith === "image" && isImagePreviewFile(item)) ||
    (openWith === "video" && isVideoPreviewFile(item)) ||
    (openWith === "audio" && isAudioPreviewFile(item)) ||
    (openWith === "office" && isOfficePreviewFile(item))
  );
}

type ZoomRenderContext = {
  stageHeight: number;
  stageWidth: number;
  toggleZoom: () => void;
  zoom: number;
};

function PreviewZoomStage({
  children,
  detailsOpen,
  onToggleDetails,
  palette,
  showZoomControls = true,
}: {
  children: (context: ZoomRenderContext) => React.ReactNode;
  detailsOpen?: boolean;
  onToggleDetails?: () => void;
  palette: Palette;
  showZoomControls?: boolean;
}) {
  const t = useTranslations();
  const [zoom, setZoom] = useState<number>(100);
  const [stageSize, setStageSize] = useState({ height: 0, width: 0 });
  const [panning, setPanning] = useState(false);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    scrollLeft: number;
    scrollTop: number;
    startX: number;
    startY: number;
  } | null>(null);

  const minZoom = zoomSteps[0];
  const maxZoom = zoomSteps[zoomSteps.length - 1];

  const decreaseZoom = useCallback(() => {
    setZoom((current) => {
      for (let i = zoomSteps.length - 1; i >= 0; i -= 1) {
        if (zoomSteps[i] < current) return zoomSteps[i];
      }
      return minZoom;
    });
  }, [minZoom]);

  const increaseZoom = useCallback(() => {
    setZoom((current) => {
      for (let i = 0; i < zoomSteps.length; i += 1) {
        if (zoomSteps[i] > current) return zoomSteps[i];
      }
      return maxZoom;
    });
  }, [maxZoom]);

  const resetZoom = useCallback(() => setZoom(100), []);
  const toggleZoom = useCallback(() => setZoom((current) => (current === 100 ? 200 : 100)), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === "undefined") return;
    const syncSize = () => {
      setStageSize({
        height: canvas.clientHeight,
        width: canvas.clientWidth,
      });
    };
    syncSize();
    const observer = new ResizeObserver(syncSize);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!showZoomControls) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        increaseZoom();
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        decreaseZoom();
      } else if (event.key === "0") {
        event.preventDefault();
        resetZoom();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [decreaseZoom, increaseZoom, resetZoom, showZoomControls]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!showZoomControls || zoom <= 100 || event.button !== 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.scrollWidth <= canvas.clientWidth && canvas.scrollHeight <= canvas.clientHeight) return;
    dragRef.current = {
      pointerId: event.pointerId,
      scrollLeft: canvas.scrollLeft,
      scrollTop: canvas.scrollTop,
      startX: event.clientX,
      startY: event.clientY,
    };
    setPanning(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const canvas = canvasRef.current;
    if (!drag || !canvas || drag.pointerId !== event.pointerId) return;
    canvas.scrollLeft = drag.scrollLeft - (event.clientX - drag.startX);
    canvas.scrollTop = drag.scrollTop - (event.clientY - drag.startY);
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setPanning(false);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const showToolbar = showZoomControls || Boolean(onToggleDetails);

  return (
    <div className="icedr-preview-zoom-stage" data-has-toolbar={showToolbar ? "true" : "false"}>
      {showToolbar ? (
        <div className="icedr-preview-media-toolbar" role="toolbar" aria-label={t("preview.title")}>
          {showZoomControls ? (
            <>
              <ToolButton
                disabled={zoom <= minZoom}
                label={t("preview.zoomOut")}
                palette={palette}
                size="sm"
                onClick={decreaseZoom}
                visual="surface"
              >
                <LocalIcon name="minus" size={15} />
              </ToolButton>
              <button
                className="icedr-preview-zoom-value"
                type="button"
                onClick={resetZoom}
                aria-label={`${zoom}%, ${t("preview.zoomReset")}`}
              >
                {zoom}%
              </button>
              <ToolButton
                disabled={zoom >= maxZoom}
                label={t("preview.zoomIn")}
                palette={palette}
                size="sm"
                onClick={increaseZoom}
                visual="surface"
              >
                <LocalIcon name="plus" size={15} />
              </ToolButton>
              <ToolButton
                disabled={zoom === 100}
                label={t("preview.zoomReset")}
                palette={palette}
                size="sm"
                onClick={resetZoom}
                visual="surface"
              >
                <LocalIcon name="expand" size={15} />
              </ToolButton>
            </>
          ) : null}
          {onToggleDetails ? (
            <ToolButton
              active={detailsOpen}
              label={t("app.details")}
              palette={palette}
              size="sm"
              onClick={onToggleDetails}
              visual="surface"
            >
              <LocalIcon name="info" size={15} />
            </ToolButton>
          ) : null}
        </div>
      ) : null}
      <div
        ref={canvasRef}
        className="icedr-preview-canvas"
        data-panning={panning ? "true" : undefined}
        data-zoomable={showZoomControls && zoom > 100 ? "true" : undefined}
        onPointerCancel={handlePointerEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
      >
        <div className="icedr-preview-zoom-surface">
          {children({
            stageHeight: stageSize.height,
            stageWidth: stageSize.width,
            toggleZoom,
            zoom,
          })}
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
  onDownload,
  onRetry,
  palette,
  t,
  title,
}: {
  icon?: "info" | "visible";
  item?: DriveItem;
  message: string;
  metrics?: Array<{ label: string; value: string }>;
  onDownload?: () => void;
  onRetry?: () => void;
  palette: Palette;
  t?: ReturnType<typeof useTranslations>;
  title: string;
}) {
  return (
    <div className="icedr-preview-status-pane">
      <span className="icedr-preview-status-icon" aria-hidden="true">
        {item ? <ItemIcon item={item} palette={palette} size={24} /> : <LocalIcon name={icon} size={24} color={palette.primaryHover} />}
      </span>
      <div className="icedr-preview-status-copy">
        <strong className="icedr-preview-status-title">{title}</strong>
        <span className="icedr-preview-status-message">{message}</span>
      </div>
      {metrics?.length ? (
        <div className="icedr-preview-status-metrics">
          {metrics.map((metric) => (
            <PreviewMetric key={metric.label} label={metric.label} value={metric.value} />
          ))}
        </div>
      ) : null}
      {t && (onRetry || onDownload) ? (
        <div className="icedr-preview-status-actions">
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
    </div>
  );
}

function PreviewMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="icedr-preview-status-metric">
      <span className="icedr-preview-status-metric-label">{label}</span>
      <strong className="icedr-preview-status-metric-value">{value}</strong>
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
  onDownload,
  onMetadata,
  onRetry,
  palette,
  t,
  zoomContext,
}: {
  error: boolean;
  errorLabel: string;
  imageUrl: string | null;
  item: DriveItem;
  loadingLabel: string;
  onDownload: () => void;
  onMetadata: (metadata: PreviewMediaMetadata) => void;
  onRetry: () => void;
  palette: Palette;
  t: ReturnType<typeof useTranslations>;
  zoomContext?: ZoomRenderContext;
}) {
  const [metadata, setMetadata] = useState<PreviewMediaMetadata>({});
  const [loadErrorUrl, setLoadErrorUrl] = useState<string | null>(null);
  const aspectRatio = metadata.width && metadata.height ? `${metadata.width} / ${metadata.height}` : undefined;
  const failed = error || Boolean(imageUrl && loadErrorUrl === imageUrl);
  const zoom = zoomContext?.zoom ?? 100;
  const zoomedDimensions = useMemo(() => {
    if (zoom === 100 || !metadata.width || !metadata.height) return null;
    const availW = zoomContext && zoomContext.stageWidth > 40 ? zoomContext.stageWidth : 1080;
    const availH = zoomContext && zoomContext.stageHeight > 40 ? zoomContext.stageHeight : 640;
    const fitScale = Math.min(1, availW / metadata.width, availH / metadata.height);
    return {
      height: Math.max(48, Math.round(metadata.height * fitScale * (zoom / 100))),
      width: Math.max(48, Math.round(metadata.width * fitScale * (zoom / 100))),
    };
  }, [metadata.height, metadata.width, zoom, zoomContext]);

  if (failed) {
    return (
      <PreviewStatusPane
        item={item}
        message={errorLabel}
        onDownload={onDownload}
        onRetry={() => {
          setLoadErrorUrl(null);
          onRetry();
        }}
        palette={palette}
        t={t}
        title={t("preview.loadFailedTitle")}
      />
    );
  }

  const viewerStyle: CSSProperties & Record<`--${string}`, string | undefined> = {
    "--preview-media-border": palette.hairline,
    "--preview-media-aspect-ratio": zoom === 100 ? aspectRatio : undefined,
  };
  if (zoomedDimensions) {
    viewerStyle.height = `${zoomedDimensions.height}px`;
    viewerStyle.maxHeight = "none";
    viewerStyle.maxWidth = "none";
    viewerStyle.width = `${zoomedDimensions.width}px`;
  } else if (zoom !== 100) {
    viewerStyle.maxHeight = "none";
    viewerStyle.maxWidth = "none";
    viewerStyle.width = `${zoom}%`;
  }

  return (
    <div
      className="icedr-preview-media-viewer"
      data-zoomed={zoom !== 100 ? "true" : undefined}
      style={viewerStyle}
    >
      {imageUrl ? (
        <img
          alt={item.name}
          className="icedr-preview-media-object"
          draggable={false}
          onDoubleClick={zoomContext?.toggleZoom}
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
          style={
            zoomedDimensions
              ? {
                  height: "100%",
                  maxHeight: "none",
                  maxWidth: "none",
                  width: "100%",
                }
              : undefined
          }
        />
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
  onDownload,
  onMetadata,
  onRetry,
  palette,
  t,
  videoUrl,
}: {
  error: boolean;
  errorLabel: string;
  item: DriveItem;
  loadingLabel: string;
  onDownload: () => void;
  onMetadata: (metadata: PreviewMediaMetadata) => void;
  onRetry: () => void;
  palette: Palette;
  t: ReturnType<typeof useTranslations>;
  videoUrl: string | null;
}) {
  const [metadata, setMetadata] = useState<PreviewMediaMetadata>({});
  const [loadErrorUrl, setLoadErrorUrl] = useState<string | null>(null);
  const aspectRatio = metadata.width && metadata.height ? `${metadata.width} / ${metadata.height}` : undefined;
  const failed = error || Boolean(videoUrl && loadErrorUrl === videoUrl);

  if (failed) {
    return (
      <PreviewStatusPane
        item={item}
        message={errorLabel}
        onDownload={onDownload}
        onRetry={() => {
          setLoadErrorUrl(null);
          onRetry();
        }}
        palette={palette}
        t={t}
        title={t("preview.loadFailedTitle")}
      />
    );
  }

  return (
    <div
      className="icedr-preview-media-viewer"
      style={{
        "--preview-media-border": palette.hairline,
        "--preview-media-aspect-ratio": aspectRatio,
      } as CSSProperties}
    >
      {videoUrl ? (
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
      ) : (
        <PreviewLoadingPane message={loadingLabel} palette={palette} />
      )}
    </div>
  );
}

function AudioPreview({
  audioUrl,
  error,
  errorLabel,
  item,
  loadingLabel,
  onDownload,
  onMetadata,
  onRetry,
  palette,
  t,
}: {
  audioUrl: string | null;
  error: boolean;
  errorLabel: string;
  item: DriveItem;
  loadingLabel: string;
  onDownload: () => void;
  onMetadata: (metadata: PreviewMediaMetadata) => void;
  onRetry: () => void;
  palette: Palette;
  t: ReturnType<typeof useTranslations>;
}) {
  const [loadErrorUrl, setLoadErrorUrl] = useState<string | null>(null);
  const failed = error || Boolean(audioUrl && loadErrorUrl === audioUrl);

  if (failed) {
    return (
      <PreviewStatusPane
        item={item}
        message={errorLabel}
        onDownload={onDownload}
        onRetry={() => {
          setLoadErrorUrl(null);
          onRetry();
        }}
        palette={palette}
        t={t}
        title={t("preview.loadFailedTitle")}
      />
    );
  }

  if (!audioUrl) {
    return <PreviewLoadingPane message={loadingLabel} palette={palette} />;
  }

  return (
    <div className="icedr-preview-audio-card">
      <span className="icedr-preview-audio-badge" aria-hidden="true">
        <LocalIcon name="audio" size={28} />
      </span>
      <strong className="icedr-preview-audio-title icedr-truncate">{item.name}</strong>
      <audio
        className="icedr-preview-audio-player"
        controls
        onError={() => setLoadErrorUrl(audioUrl)}
        onLoadedMetadata={(event) => {
          const audio = event.currentTarget;
          onMetadata({
            duration: Number.isFinite(audio.duration) ? formatDuration(audio.duration) : undefined,
          });
        }}
        preload="metadata"
        src={audioUrl}
      />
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
  onDownload,
  onRetry,
  palette,
  t,
  zoom = 100,
}: {
  documentHtml: string;
  documentStatus: "loading" | "ready" | "error";
  documentUrl: string | null;
  isDocx: boolean;
  isPdf: boolean;
  item: DriveItem;
  onDownload: () => void;
  onRetry: () => void;
  palette: Palette;
  t: ReturnType<typeof useTranslations>;
  zoom?: number;
}) {
  if (documentStatus === "loading" && (isPdf || isDocx)) {
    return <PreviewLoadingPane message={t("app.loading")} palette={palette} />;
  }

  if (documentStatus === "error") {
    return (
      <PreviewStatusPane
        item={item}
        message={t("preview.documentLoadFailed")}
        onDownload={onDownload}
        onRetry={onRetry}
        palette={palette}
        t={t}
        title={t("preview.loadFailedTitle")}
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
    const scale = zoom / 100;
    return (
      <div
        className="icedr-preview-document-shell"
        style={
          zoom > 100
            ? {
                maxWidth: "none",
                width: `${Math.round(980 * scale)}px`,
              }
            : undefined
        }
      >
        <div
          className="icedr-preview-document"
          dangerouslySetInnerHTML={{ __html: documentHtml }}
          style={
            zoom !== 100
              ? {
                  fontSize: `${zoom}%`,
                  maxWidth: `${Math.round(920 * scale)}px`,
                }
              : undefined
          }
        />
      </div>
    );
  }

  return (
    <PreviewStatusPane
      item={item}
      message={t("preview.unsupportedHint")}
      onDownload={onDownload}
      palette={palette}
      t={t}
      title={t("preview.loadFailedTitle")}
    />
  );
}

function TextPreviewEditor({
  conflict,
  content,
  dirty,
  hasMarkdownSupport,
  initialViewMode,
  loading,
  onChange,
  onForceSave,
  onReload,
  onSave,
  palette,
  pending,
  t,
}: {
  conflict: boolean;
  content: string;
  dirty: boolean;
  hasMarkdownSupport: boolean;
  initialViewMode: MarkdownViewMode;
  loading: boolean;
  onChange: (value: string) => void;
  onForceSave: () => void;
  onReload: () => void;
  onSave: () => void;
  palette: Palette;
  pending: boolean;
  t: ReturnType<typeof useTranslations>;
}) {
  const [viewMode, setViewMode] = useState<MarkdownViewMode>(
    hasMarkdownSupport ? initialViewMode : "source",
  );
  const effectiveMode: MarkdownViewMode = hasMarkdownSupport ? viewMode : "source";
  const showSourcePane = effectiveMode === "split" || effectiveMode === "source";
  const showPreviewPane = hasMarkdownSupport && (effectiveMode === "split" || effectiveMode === "preview");
  const deferredContent = useDeferredValue(content);
  const markdownHtml = useMemo(() => {
    if (!showPreviewPane) return "";
    return sanitizePreviewHtml(marked.parse(deferredContent || "", { async: false }) as string);
  }, [deferredContent, showPreviewPane]);

  const columns =
    showSourcePane && showPreviewPane ? "minmax(0, 1fr) minmax(0, 1fr)" : "minmax(0, 1fr)";

  return (
    <div
      className="icedr-preview-editor-shell"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          if (dirty && !loading && !pending) onSave();
        }
      }}
      style={{
        "--preview-editor-bg": palette.surface1,
        "--preview-editor-border": palette.hairline,
        "--preview-editor-columns": columns,
        "--preview-editor-focus": palette.focusOutline,
        "--preview-editor-muted": palette.subtle,
        "--preview-editor-panel": palette.surface2,
        "--preview-editor-text": palette.ink,
      } as CSSProperties}
    >
      <div className="icedr-preview-editor-toolbar">
        <div className="icedr-preview-editor-toolbar-start">
          <span className="icedr-preview-editor-title">
            {hasMarkdownSupport ? t("preview.markdown") : t("preview.plainText")}
          </span>
          {dirty ? (
            <span className="icedr-preview-unsaved-badge">
              {t("admin.unsavedSectionBadge")}
            </span>
          ) : null}
        </div>
        <div className="icedr-preview-editor-toolbar-end">
          {hasMarkdownSupport ? (
            <div className="icedr-segmented-tool-group icedr-preview-mode-switch" role="group" aria-label={t("preview.openWith")}>
              {(["split", "preview", "source"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={effectiveMode === mode}
                  className="icedr-btn icedr-segmented-tool icedr-preview-mode-btn"
                  data-selected={effectiveMode === mode ? "true" : undefined}
                  onClick={() => setViewMode(mode)}
                >
                  {t(`preview.mode.${mode}`)}
                </button>
              ))}
            </div>
          ) : null}
          <ToolButton
            showLabel
            disabled={loading || !dirty || conflict}
            isPending={pending}
            label={t("preview.save")}
            palette={palette}
            onClick={onSave}
            tone="accent"
            visual="solid"
          >
            <LocalIcon name="save" size={17} />
          </ToolButton>
        </div>
      </div>

      {conflict ? (
        <div className="icedr-preview-conflict-banner" role="alert">
          <span>{t("preview.conflictDescription")}</span>
          <div className="icedr-preview-conflict-actions">
            <ToolButton
              showLabel
              disabled={pending}
              label={t("preview.reloadLatest")}
              palette={palette}
              size="sm"
              tone="accent"
              visual="solid"
              onClick={onReload}
            >
              <LocalIcon name="refresh" size={14} />
            </ToolButton>
            <ToolButton
              showLabel
              disabled={pending}
              label={t("preview.overwriteAnyway")}
              palette={palette}
              size="sm"
              tone="danger"
              visual="surface"
              onClick={onForceSave}
            >
              <LocalIcon name="save" size={14} />
            </ToolButton>
          </div>
        </div>
      ) : null}

      <div className="icedr-preview-editor-grid" data-view-mode={effectiveMode}>
        {showSourcePane ? (
          <div className="icedr-preview-editor-pane">
            <textarea
              aria-label={t("preview.editor")}
              className="icedr-preview-editor-textarea"
              disabled={loading || pending}
              onChange={(event) => onChange(event.target.value)}
              spellCheck={false}
              value={loading ? "" : content}
            />
          </div>
        ) : null}
        {showPreviewPane ? (
          <MarkdownPreview html={markdownHtml} singlePane={!showSourcePane} palette={palette} />
        ) : null}
      </div>
    </div>
  );
}

function MarkdownPreview({
  html,
  palette,
  singlePane = false,
}: {
  html: string;
  palette: Palette;
  singlePane?: boolean;
}) {
  return (
    <div
      className="icedr-preview-markdown-pane"
      data-single={singlePane ? "true" : undefined}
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
