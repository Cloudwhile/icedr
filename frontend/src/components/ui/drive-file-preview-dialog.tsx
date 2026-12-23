"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { registerNavigationBlocker } from "@/compat/navigation";
import { LoadingSpinner } from "@/components/common/ui/loading-state";
import {
  CodeTextEditor,
  type TextEditorViewMode,
} from "@/components/editor/code-text-editor";
import { WordDocumentEditor } from "@/components/editor/word-document-editor";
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
  formatDriveItemModified,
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
  isCsvTableFile,
  isFileOpenWithAvailable,
  isImagePreviewFile,
  isMarkdownFile,
  isOfficePreviewFile,
  isOversizedTextPreviewFile,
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
import { fetchFileNode, fetchFileNodeContent } from "@/lib/drive-api";
import { ConfirmationDialog } from "./confirmation-dialog";
import { usePreviewTextEditor, type PreviewEditStatus } from "./use-preview-text-editor";

const mediaDetailsPreferenceKey = "icedr.preview.mediaDetailsOpen";
const desktopDetailsBreakpointPx = 1180;
const compactEditorBreakpointPx = 720;
const maxAdjacentPreloadBytes = 10 * 1024 * 1024;
const zoomSteps = [25, 50, 75, 100, 125, 150, 200, 250, 300] as const;

export type DriveFilePreviewDialogProps = {
  adjacentItems?: DriveItem[];
  canEditContent?: boolean;
  canRestoreVersion?: boolean;
  item?: DriveItem | null;
  itemId?: string | null;
  locale: Locale;
  onClose: () => void;
  onNavigate?: (item: DriveItem) => void;
  onSaved?: () => void;
  open: boolean;
  openWith?: FileOpenWithApp | null;
  palette: Palette;
  workspaceId?: string | null;
};

export function DriveFilePreviewDialog({
  adjacentItems = [],
  canEditContent = true,
  canRestoreVersion,
  item,
  itemId,
  locale,
  onClose,
  onNavigate,
  onSaved,
  open,
  openWith,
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
  const [textDetailsOpen, setTextDetailsOpen] = useState(false);
  const activeItem = item ?? (resolvedItem?.itemId === targetItemId ? resolvedItem.item : null);
  const itemResolved = Boolean(item) || (Boolean(targetItemId) && resolvedItem?.itemId === targetItemId);
  const standardPreviewAvailable = activeItem ? canOpenFilePreview(activeItem) : false;
  const oversizedTextAvailable = activeItem ? isOversizedTextPreviewFile(activeItem) : false;
  const effectiveCanRestoreVersion = canRestoreVersion ?? canEditContent;
  const effectiveWorkspaceId = workspaceId ?? activeItem?.workspaceId ?? undefined;
  const effectiveOpenWith = activeItem ? resolveFileOpenWith(activeItem, openWith ?? null) : null;
  const workspacePreview = isWorkspacePreview(activeItem, effectiveOpenWith);
  const isTextEditable = Boolean(
    activeItem && canEditContent && isTextEditableFile(activeItem),
  );
  const previewItemId = open && activeItem && standardPreviewAvailable ? activeItem.id : null;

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
    if (!open || !activeItem || !isImagePreviewFile(activeItem)) return;
    const candidates = [nextItem, previousItem].filter(
      (candidate): candidate is DriveItem =>
        Boolean(
          candidate &&
            isImagePreviewFile(candidate) &&
            canOpenFilePreview(candidate) &&
            (typeof candidate.sizeBytes !== "number" ||
              candidate.sizeBytes <= maxAdjacentPreloadBytes),
        ),
    );
    if (candidates.length === 0) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      for (const candidate of candidates) {
        void createWorkspaceDriveItemSourceUrl(
          candidate,
          candidate.workspaceId ?? effectiveWorkspaceId,
          { signal: controller.signal },
        )
          .then((url) => {
            if (controller.signal.aborted || !url || typeof Image === "undefined") return;
            const preloadImg = new Image();
            preloadImg.decoding = "async";
            (preloadImg as HTMLImageElement & { fetchPriority?: string }).fetchPriority = "low";
            preloadImg.src = url;
          })
          .catch(() => undefined);
      }
    }, 260);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeItem, effectiveWorkspaceId, nextItem, open, previousItem]);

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
  const positionSuffix =
    adjacentItems.length > 1 && currentIndex >= 0
      ? ` · ${currentIndex + 1} / ${adjacentItems.length}`
      : "";
  const headerSubtitle = activeItem
    ? `${sizeLabel}${positionSuffix}`
    : itemResolved
      ? t("preview.missingHint")
      : t("app.loading");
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
                  {headerSubtitle}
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
                standardPreviewAvailable ? (
                  <PreviewLifecycleBoundary
                    error={previewLifecycle.error}
                    intent={previewIntent}
                    loading={previewLifecycle.loading}
                    onDownload={downloadActiveItem}
                    onRetry={previewLifecycle.retry}
                    optimisticReady={Boolean(activeItem.previewCapability?.supported)}
                    palette={palette}
                  >
                    <DriveFilePreviewContent
                      key={activeItem.id}
                      canEditContent={canEditContent}
                      canRestoreVersion={effectiveCanRestoreVersion}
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
                      onTextDetailsChange={setTextDetailsOpen}
                      onVersionRestored={handleContentMutated}
                      openWith={openWith ?? null}
                      oversizedTextHead={false}
                      palette={palette}
                      previewIntent={previewIntent}
                      textDetailsOpen={textDetailsOpen}
                      timeZone={timeZone}
                      workspaceId={effectiveWorkspaceId ?? null}
                    />
                  </PreviewLifecycleBoundary>
                ) : (
                  <DriveFilePreviewContent
                    key={activeItem.id}
                    canEditContent={false}
                    canRestoreVersion={effectiveCanRestoreVersion}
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
                    onTextDetailsChange={setTextDetailsOpen}
                    onVersionRestored={handleContentMutated}
                    openWith={openWith ?? null}
                    oversizedTextHead={oversizedTextAvailable}
                    palette={palette}
                    previewIntent={null}
                    textDetailsOpen={textDetailsOpen}
                    timeZone={timeZone}
                    workspaceId={effectiveWorkspaceId ?? null}
                  />
                )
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

function usePreviewReadOnlyText(
  itemId: string,
  enabled: boolean,
  headOnly: boolean,
  externalRevision = 0,
) {
  const [reloadNonce, setReloadNonce] = useState(0);
  const [state, setState] = useState<{
    content: string;
    failed: boolean;
    itemKey: string;
    previewBytes: number | null;
    totalBytes: number | null;
    truncated: boolean;
  }>({
    content: "",
    failed: false,
    itemKey: "",
    previewBytes: null,
    totalBytes: null,
    truncated: false,
  });

  const targetKey = `${itemId}:${headOnly ? "head" : "full"}:${externalRevision}:${reloadNonce}`;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let active = true;
    void fetchFileNodeContent(itemId, {
      headOnly,
      signal: controller.signal,
    })
      .then((result) => {
        if (!active) return;
        setState({
          content: result.content,
          failed: false,
          itemKey: targetKey,
          previewBytes: result.previewBytes ?? null,
          totalBytes: result.totalBytes ?? null,
          truncated: Boolean(result.truncated),
        });
      })
      .catch((error) => {
        if (!active || isAbortError(error)) return;
        setState({
          content: "",
          failed: true,
          itemKey: targetKey,
          previewBytes: null,
          totalBytes: null,
          truncated: false,
        });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [enabled, headOnly, itemId, targetKey]);

  const loaded = state.itemKey === targetKey;
  return {
    content: loaded ? state.content : "",
    failed: loaded && state.failed,
    loading: enabled && !loaded,
    previewBytes: loaded ? state.previewBytes : null,
    reload: () => setReloadNonce((n) => n + 1),
    totalBytes: loaded ? state.totalBytes : null,
    truncated: loaded && state.truncated,
  };
}

function DriveFilePreviewContent({
  canEditContent,
  canRestoreVersion,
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
  onTextDetailsChange,
  onVersionRestored,
  openWith: requestedOpenWith,
  oversizedTextHead,
  palette,
  previewIntent,
  textDetailsOpen,
  timeZone,
  workspaceId,
}: {
  canEditContent: boolean;
  canRestoreVersion: boolean;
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
  onTextDetailsChange: (open: boolean) => void;
  onVersionRestored?: () => void;
  openWith: FileOpenWithApp | null;
  oversizedTextHead: boolean;
  palette: Palette;
  previewIntent: PreviewIntentResponse | null;
  textDetailsOpen: boolean;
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

  const canReadText = isTextEditableFile(previewItem) || oversizedTextHead;
  const canEditText = isTextEditableFile(previewItem) && canEditContent && !oversizedTextHead;
  const readOnlyTextMode = canReadText && !canEditText;
  const canPreviewDocument = isOfficePreviewFile(previewItem);
  const isPdfDocument = previewCapability?.renderMode === "pdf" || (!previewCapability && extension === "pdf");
  const isDocxDocument = previewCapability?.renderMode === "docx" || (!previewCapability && extension === "docx");
  const hasMarkdownSupport =
    isMarkdownFile(previewItem) ||
    (oversizedTextHead && ["md", "markdown", "mkd"].includes(extension));
  const hasCsvTableSupport = isCsvTableFile(previewItem);
  const initialEditorMode: TextEditorViewMode = hasCsvTableSupport
    ? openWith === "text" && !readOnlyTextMode
      ? "table"
      : "table"
    : hasMarkdownSupport
      ? openWith === "text"
        ? "source"
        : isCompactEditorViewport() || readOnlyTextMode
          ? "preview"
          : "split"
      : "source";
  const editor = usePreviewTextEditor(
    previewItem.id,
    canEditText,
    onEditStatusChange,
    onSaved,
    contentRevision,
  );
  const readOnlyText = usePreviewReadOnlyText(
    previewItem.id,
    readOnlyTextMode,
    oversizedTextHead,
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

  const mediaMetadata: PreviewMediaMetadata =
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
    !canReadText &&
    canOpenFilePreview(previewItem) &&
    (openWith === "image" || openWith === "video" || openWith === "audio");
  const isOfficeWorkspace = !canReadText && canPreviewDocument && openWith === "office";
  const isUnsupportedStatus = !canReadText && !showMetadata && !isOfficeWorkspace;
  const showWorkspaceChrome = showMetadata || isOfficeWorkspace || isUnsupportedStatus;
  const workspaceMode = showMetadata
    ? "media"
    : canReadText
      ? "text"
      : canPreviewDocument
        ? "document"
        : "status";
  const detailsOpen = showMetadata
    ? mediaDetailsOpen
    : isOfficeWorkspace || isUnsupportedStatus
      ? documentDetailsOpen
      : textDetailsOpen;
  const showZoomControls =
    (openWith === "image" && isImagePreviewFile(previewItem)) ||
    (isOfficeWorkspace && isDocxDocument);
  const isImageZoomSurface = openWith === "image" && isImagePreviewFile(previewItem);
  const imageFitScale = useMemo(() => {
    if (!isImageZoomSurface || !mediaMetadata.width || !mediaMetadata.height) return null;
    return { height: mediaMetadata.height, width: mediaMetadata.width };
  }, [isImageZoomSurface, mediaMetadata.height, mediaMetadata.width]);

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
          onRefreshSource={() => setMediaRetryNonce((n) => n + 1)}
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
          onRefreshSource={() => setMediaRetryNonce((n) => n + 1)}
          onRetry={() => setMediaRetryNonce((n) => n + 1)}
          palette={palette}
          t={t}
        />
      );
    }
    const textFailed = readOnlyTextMode ? readOnlyText.failed : editor.failed;
    if (canReadText && textFailed) {
      return (
        <PreviewStatusPane
          item={previewItem}
          message={t("preview.contentLoadFailed")}
          onDownload={onDownload}
          onRetry={() => {
            if (readOnlyTextMode) readOnlyText.reload();
            else void editor.reload();
          }}
          palette={palette}
          t={t}
          title={t("preview.loadFailedTitle")}
        />
      );
    }
    if (canReadText) {
      const truncatedBannerText =
        (readOnlyTextMode && (readOnlyText.truncated || oversizedTextHead))
          ? t("preview.truncatedBanner", {
              shown: formatFileSize(readOnlyText.previewBytes ?? 256 * 1024, locale),
              total: formatFileSize(
                readOnlyText.totalBytes ?? previewItem.sizeBytes ?? null,
                locale,
              ),
            })
          : null;
      return (
        <CodeTextEditor
          conflict={readOnlyTextMode ? false : editor.conflict}
          content={readOnlyTextMode ? readOnlyText.content : editor.content}
          detailsOpen={textDetailsOpen}
          dirty={readOnlyTextMode ? false : editor.dirty}
          fileName={previewItem.name}
          hasCsvTableSupport={hasCsvTableSupport}
          hasMarkdownSupport={hasMarkdownSupport}
          initialViewMode={initialEditorMode}
          loading={readOnlyTextMode ? readOnlyText.loading : editor.loading}
          locale={locale}
          mimeType={previewItem.mimeType}
          onChange={editor.change}
          onDownload={onDownload}
          onForceSave={() => void editor.forceSave()}
          onReload={() => {
            if (readOnlyTextMode) readOnlyText.reload();
            else void editor.reload();
          }}
          onSave={() => void editor.save()}
          onToggleDetails={() => onTextDetailsChange(!textDetailsOpen)}
          palette={palette}
          pending={readOnlyTextMode ? false : editor.pending}
          readOnly={readOnlyTextMode}
          t={t}
          truncatedBanner={truncatedBannerText}
        />
      );
    }
    if (isOfficeWorkspace) {
      return (
        <OfficePreview
          canEditDocx={Boolean(
            isDocxDocument &&
              canEditContent &&
              (typeof previewItem.sizeBytes !== "number" ||
                previewItem.sizeBytes <= 10 * 1024 * 1024),
          )}
          documentHtml={documentHtml}
          documentStatus={documentStatus}
          documentUrl={documentUrl}
          isDocx={isDocxDocument}
          isPdf={isPdfDocument}
          item={previewItem}
          onDownload={onDownload}
          onEditStatusChange={onEditStatusChange}
          onRetry={() => setDocumentRetryNonce((n) => n + 1)}
          onSaved={onVersionRestored}
          palette={palette}
          t={t}
          zoom={zoomContext?.zoom ?? 100}
        />
      );
    }
    const reasonMessage = resolveSpecificUnsupportedReason(
      previewItem,
      previewCapability,
      statusLabel,
      locale,
      t,
    );
    const reasonTitle =
      !previewCapability?.supported && kind !== "folder"
        ? t(`preview.kindTitle.${kind === "other" ? "doc" : kind}`)
        : previewTitle;
    return (
      <PreviewStatusPane
        item={previewItem}
        message={reasonMessage}
        metrics={[
          { label: t("files.type"), value: t(`files.kind.${kind}`) },
          { label: t("files.size"), value: size },
          {
            label: t("files.modified"),
            value: formatDriveItemModified(previewItem, locale, timeZone),
          },
        ]}
        onDownload={onDownload}
        palette={palette}
        t={t}
        title={reasonTitle}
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
              imageNaturalSize={imageFitScale}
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
              showImageTools={isImageZoomSurface}
              showZoomControls={showZoomControls}
            >
              {(zoomContext) => renderPreviewNode(zoomContext)}
            </PreviewZoomStage>
          </div>
          {detailsOpen ? (
            <DrivePreviewMetadataPanel
              canRestoreVersion={canRestoreVersion}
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
        <div
          className="icedr-preview-text-layout"
          data-details-open={textDetailsOpen ? "true" : "false"}
        >
          <div className="icedr-preview-simple-stage">{renderPreviewNode()}</div>
          {textDetailsOpen ? (
            <DrivePreviewMetadataPanel
              canRestoreVersion={canRestoreVersion}
              closeable
              item={previewItem}
              locale={locale}
              mediaMetadata={{}}
              onClose={() => onTextDetailsChange(false)}
              onVersionRestored={onVersionRestored}
              openWith={openWith}
              palette={palette}
              timeZone={timeZone}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

function resolveSpecificUnsupportedReason(
  item: DriveItem,
  capability: DriveItem["previewCapability"],
  fallbackStatusLabel: string,
  locale: Locale,
  t: ReturnType<typeof useTranslations>,
) {
  const reason = capability?.reason;
  if (reason === "archive" || getItemKind(item) === "archive") {
    return t("preview.reason.archive");
  }
  if (reason === "html-disabled") {
    return t("preview.reason.htmlDisabled");
  }
  if (reason === "too-large") {
    if (typeof capability?.maxPreviewBytes === "number" && capability.maxPreviewBytes > 0) {
      return t("preview.reason.tooLarge", {
        limit: formatFileSize(capability.maxPreviewBytes, locale),
      });
    }
    return t("preview.reason.tooLargeGeneric");
  }
  return fallbackStatusLabel;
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

type ImageRotation = 0 | 90 | 180 | 270;

type ZoomRenderContext = {
  rotation: ImageRotation;
  stageHeight: number;
  stageWidth: number;
  toggleZoom: () => void;
  zoom: number;
};

function PreviewZoomStage({
  children,
  detailsOpen,
  imageNaturalSize,
  onToggleDetails,
  palette,
  showImageTools = false,
  showZoomControls = true,
}: {
  children: (context: ZoomRenderContext) => React.ReactNode;
  detailsOpen?: boolean;
  imageNaturalSize?: { height: number; width: number } | null;
  onToggleDetails?: () => void;
  palette: Palette;
  showImageTools?: boolean;
  showZoomControls?: boolean;
}) {
  const t = useTranslations();
  const [zoom, setZoom] = useState<number>(100);
  const [rotation, setRotation] = useState<ImageRotation>(0);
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
  const maxZoom = 400;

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
      return Math.min(maxZoom, zoomSteps[zoomSteps.length - 1]);
    });
  }, []);

  const resetZoom = useCallback(() => setZoom(100), []);
  const toggleZoom = useCallback(() => setZoom((current) => (current === 100 ? 200 : 100)), []);
  const rotateClockwise = useCallback(
    () => setRotation((current) => ((current + 90) % 360) as ImageRotation),
    [],
  );

  const actualPixelZoom = useMemo(() => {
    if (!imageNaturalSize) return null;
    const rotated = rotation === 90 || rotation === 270;
    const effW = rotated ? imageNaturalSize.height : imageNaturalSize.width;
    const effH = rotated ? imageNaturalSize.width : imageNaturalSize.height;
    const availW = stageSize.width > 40 ? stageSize.width : 1080;
    const availH = stageSize.height > 40 ? stageSize.height : 640;
    const fitScale = Math.min(1, availW / effW, availH / effH);
    if (fitScale <= 0) return null;
    return Math.min(maxZoom, Math.max(minZoom, Math.round((1 / fitScale) * 100)));
  }, [imageNaturalSize, minZoom, rotation, stageSize.height, stageSize.width]);

  const applyActualPixelZoom = useCallback(() => {
    if (actualPixelZoom === null) return;
    setZoom((current) => (current === actualPixelZoom ? 100 : actualPixelZoom));
  }, [actualPixelZoom]);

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
      } else if (showImageTools && (event.key === "r" || event.key === "R")) {
        event.preventDefault();
        rotateClockwise();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [decreaseZoom, increaseZoom, resetZoom, rotateClockwise, showImageTools, showZoomControls]);

  const handleWheelZoom = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!showZoomControls || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    const canvas = canvasRef.current;
    const prevZoom = zoom;
    let nextZoom = prevZoom;
    if (event.deltaY < 0) {
      for (let i = 0; i < zoomSteps.length; i += 1) {
        if (zoomSteps[i] > prevZoom) {
          nextZoom = zoomSteps[i];
          break;
        }
      }
      if (nextZoom === prevZoom) nextZoom = Math.min(maxZoom, prevZoom + 50);
    } else if (event.deltaY > 0) {
      for (let i = zoomSteps.length - 1; i >= 0; i -= 1) {
        if (zoomSteps[i] < prevZoom) {
          nextZoom = zoomSteps[i];
          break;
        }
      }
    }
    if (nextZoom === prevZoom) return;
    setZoom(nextZoom);
    if (canvas && prevZoom > 0) {
      const rect = canvas.getBoundingClientRect();
      const pointerX = event.clientX - rect.left;
      const pointerY = event.clientY - rect.top;
      const ratio = nextZoom / prevZoom;
      const targetLeft = (canvas.scrollLeft + pointerX) * ratio - pointerX;
      const targetTop = (canvas.scrollTop + pointerY) * ratio - pointerY;
      window.requestAnimationFrame(() => {
        canvas.scrollLeft = Math.max(0, targetLeft);
        canvas.scrollTop = Math.max(0, targetTop);
      });
    }
  };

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
                disabled={zoom >= zoomSteps[zoomSteps.length - 1]}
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
              {showImageTools ? (
                <>
                  {actualPixelZoom !== null && actualPixelZoom > 100 ? (
                    <button
                      aria-label={t("preview.actualSize")}
                      aria-pressed={zoom === actualPixelZoom}
                      className="icedr-preview-actual-size-btn"
                      data-active={zoom === actualPixelZoom ? "true" : undefined}
                      onClick={applyActualPixelZoom}
                      title={t("preview.actualSize")}
                      type="button"
                    >
                      1:1
                    </button>
                  ) : null}
                  <ToolButton
                    active={rotation !== 0}
                    label={t("preview.rotateRight")}
                    palette={palette}
                    size="sm"
                    onClick={rotateClockwise}
                    visual="surface"
                  >
                    <LocalIcon name="refresh" size={15} />
                  </ToolButton>
                </>
              ) : null}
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
        onWheel={handleWheelZoom}
      >
        <div className="icedr-preview-zoom-surface">
          {children({
            rotation,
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
  const rotation = zoomContext?.rotation ?? 0;
  const quarterRotated = rotation === 90 || rotation === 270;
  const effectiveWidth = quarterRotated ? metadata.height : metadata.width;
  const effectiveHeight = quarterRotated ? metadata.width : metadata.height;
  const aspectRatio =
    effectiveWidth && effectiveHeight ? `${effectiveWidth} / ${effectiveHeight}` : undefined;
  const failed = error || Boolean(imageUrl && loadErrorUrl === imageUrl);
  const zoom = zoomContext?.zoom ?? 100;
  const zoomedDimensions = useMemo(() => {
    if (zoom === 100 || !effectiveWidth || !effectiveHeight) return null;
    const availW = zoomContext && zoomContext.stageWidth > 40 ? zoomContext.stageWidth : 1080;
    const availH = zoomContext && zoomContext.stageHeight > 40 ? zoomContext.stageHeight : 640;
    const fitScale = Math.min(1, availW / effectiveWidth, availH / effectiveHeight);
    return {
      height: Math.max(48, Math.round(effectiveHeight * fitScale * (zoom / 100))),
      width: Math.max(48, Math.round(effectiveWidth * fitScale * (zoom / 100))),
    };
  }, [effectiveHeight, effectiveWidth, zoom, zoomContext]);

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

  const imageStyle: CSSProperties | undefined =
    zoomedDimensions || rotation !== 0
      ? {
          ...(zoomedDimensions
            ? {
                height: "100%",
                maxHeight: "none",
                maxWidth: "none",
                width: "100%",
              }
            : {}),
          ...(rotation !== 0 ? { transform: `rotate(${rotation}deg)` } : {}),
        }
      : undefined;

  return (
    <div
      className="icedr-preview-media-viewer"
      data-zoomed={zoom !== 100 ? "true" : undefined}
      style={viewerStyle}
    >
      {imageUrl ? (
        <img
          {...({ fetchPriority: "high" } as Record<string, string>)}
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
          style={imageStyle}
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
  onRefreshSource,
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
  onRefreshSource: () => void;
  onRetry: () => void;
  palette: Palette;
  t: ReturnType<typeof useTranslations>;
  videoUrl: string | null;
}) {
  const [metadata, setMetadata] = useState<PreviewMediaMetadata>({});
  const [loadErrorUrl, setLoadErrorUrl] = useState<string | null>(null);
  const resumeRef = useRef<{
    attempts: number;
    currentTime: number;
    hadMetadata: boolean;
    playing: boolean;
  }>({ attempts: 0, currentTime: 0, hadMetadata: false, playing: false });
  const aspectRatio = metadata.width && metadata.height ? `${metadata.width} / ${metadata.height}` : undefined;
  const failed = error || Boolean(videoUrl && loadErrorUrl === videoUrl);

  if (failed) {
    return (
      <PreviewStatusPane
        item={item}
        message={errorLabel}
        onDownload={onDownload}
        onRetry={() => {
          resumeRef.current.attempts = 0;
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
          height={metadata.height ?? 720}
          onError={() => {
            if (resumeRef.current.hadMetadata && resumeRef.current.attempts < 3) {
              resumeRef.current.attempts += 1;
              onRefreshSource();
              return;
            }
            setLoadErrorUrl(videoUrl);
          }}
          onLoadedMetadata={(event) => {
            const video = event.currentTarget;
            if (resumeRef.current.currentTime > 0) {
              try {
                video.currentTime = resumeRef.current.currentTime;
                if (resumeRef.current.playing) void video.play().catch(() => undefined);
              } catch {
                // Ignore seek bounds errors.
              }
            }
            resumeRef.current.hadMetadata = true;
            const nextMetadata = {
              aspectRatio: formatAspectRatio(video.videoWidth, video.videoHeight),
              duration: Number.isFinite(video.duration) ? formatDuration(video.duration) : undefined,
              height: video.videoHeight || undefined,
              width: video.videoWidth || undefined,
            };
            setMetadata(nextMetadata);
            onMetadata(nextMetadata);
          }}
          onPause={() => {
            resumeRef.current.playing = false;
          }}
          onPlay={() => {
            resumeRef.current.playing = true;
          }}
          onTimeUpdate={(event) => {
            resumeRef.current.currentTime = event.currentTarget.currentTime;
          }}
          playsInline
          preload="metadata"
          src={videoUrl}
          title={item.name}
          width={metadata.width ?? 1280}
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
  onRefreshSource,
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
  onRefreshSource: () => void;
  onRetry: () => void;
  palette: Palette;
  t: ReturnType<typeof useTranslations>;
}) {
  const [loadErrorUrl, setLoadErrorUrl] = useState<string | null>(null);
  const resumeRef = useRef<{
    attempts: number;
    currentTime: number;
    hadMetadata: boolean;
    playing: boolean;
  }>({ attempts: 0, currentTime: 0, hadMetadata: false, playing: false });
  const failed = error || Boolean(audioUrl && loadErrorUrl === audioUrl);

  if (failed) {
    return (
      <PreviewStatusPane
        item={item}
        message={errorLabel}
        onDownload={onDownload}
        onRetry={() => {
          resumeRef.current.attempts = 0;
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
        onError={() => {
          if (resumeRef.current.hadMetadata && resumeRef.current.attempts < 3) {
            resumeRef.current.attempts += 1;
            onRefreshSource();
            return;
          }
          setLoadErrorUrl(audioUrl);
        }}
        onLoadedMetadata={(event) => {
          const audio = event.currentTarget;
          if (resumeRef.current.currentTime > 0) {
            try {
              audio.currentTime = resumeRef.current.currentTime;
              if (resumeRef.current.playing) void audio.play().catch(() => undefined);
            } catch {
              // Ignore seek bounds errors.
            }
          }
          resumeRef.current.hadMetadata = true;
          onMetadata({
            duration: Number.isFinite(audio.duration) ? formatDuration(audio.duration) : undefined,
          });
        }}
        onPause={() => {
          resumeRef.current.playing = false;
        }}
        onPlay={() => {
          resumeRef.current.playing = true;
        }}
        onTimeUpdate={(event) => {
          resumeRef.current.currentTime = event.currentTarget.currentTime;
        }}
        preload="metadata"
        src={audioUrl}
      />
    </div>
  );
}

function OfficePreview({
  canEditDocx = false,
  documentHtml,
  documentStatus,
  documentUrl,
  isDocx,
  isPdf,
  item,
  onDownload,
  onEditStatusChange,
  onRetry,
  onSaved,
  palette,
  t,
  zoom = 100,
}: {
  canEditDocx?: boolean;
  documentHtml: string;
  documentStatus: "loading" | "ready" | "error";
  documentUrl: string | null;
  isDocx: boolean;
  isPdf: boolean;
  item: DriveItem;
  onDownload: () => void;
  onEditStatusChange?: (status: PreviewEditStatus) => void;
  onRetry: () => void;
  onSaved?: () => void;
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
    return (
      <WordDocumentEditor
        canEdit={canEditDocx}
        documentHtml={documentHtml}
        item={item}
        onEditStatusChange={onEditStatusChange}
        onSaved={onSaved}
        palette={palette}
        t={t}
        zoom={zoom}
      />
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
