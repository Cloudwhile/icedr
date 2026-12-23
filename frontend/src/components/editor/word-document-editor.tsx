"use client";

/* Refactoring UI constraint brief:
 * - Hierarchy:
 *   1. Primary: High-contrast paper document sheet (`#ffffff` paper + `#0f172a` ink across light & dark themes) and single primary "Save" CTA in Edit mode.
 *   2. Secondary: View / Edit mode toggle and structured WAI-ARIA document formatting toolbar (`role="toolbar"`).
 *   3. Tertiary: Word/character counters and version/conflict status notice.
 * - Tokens: Paper surface retains fixed print-grade contrast (`#ffffff` / `#0f172a`); surrounding chrome uses palette surface1/surface2/hairline/focusOutline.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { LocalIcon } from "@/components/ui/app-icon";
import { showAppToast } from "@/components/ui/app-toast-store";
import { ToolButton } from "@/components/ui/tool-button";
import type { PreviewEditStatus } from "@/components/ui/use-preview-text-editor";
import type { DriveItem, Palette } from "@/features/file/model";
import { sanitizePreviewHtml } from "@/features/file/preview-sanitize";
import type { useTranslations } from "@/i18n/react";
import {
  fetchFileNodeDocumentMeta,
  updateFileNodeDocumentContent,
} from "@/lib/drive-api";
import {
  DriveApiError,
  getDriveApiErrorMessage,
} from "@/lib/drive-api-errors";
import { htmlToDocxBytes } from "./docx-serializer";
import { useToolbarFocusGroup } from "./use-toolbar-focus-group";

export type WordDocumentEditorProps = {
  canEdit: boolean;
  documentHtml: string;
  item: DriveItem;
  onEditStatusChange?: (status: PreviewEditStatus) => void;
  onSaved?: () => void;
  palette: Palette;
  t: ReturnType<typeof useTranslations>;
  zoom?: number;
};

type BlockTagOption = "P" | "H1" | "H2" | "H3" | "BLOCKQUOTE" | "PRE";

export function WordDocumentEditor(props: WordDocumentEditorProps) {
  return <WordDocumentEditorSession key={props.item.id} {...props} />;
}

function WordDocumentEditorSession({
  canEdit,
  documentHtml,
  item,
  onEditStatusChange,
  onSaved,
  palette,
  t,
  zoom = 100,
}: WordDocumentEditorProps) {
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const editorCanvasRef = useRef<HTMLDivElement | null>(null);
  const savingRef = useRef(false);

  const [mode, setMode] = useState<"view" | "edit">("view");
  const [savedOverrideHtml, setSavedOverrideHtml] = useState<string | null>(null);
  const savedHtml = savedOverrideHtml ?? documentHtml;
  const [draftHtml, setDraftHtml] = useState(() => documentHtml);
  const [etag, setEtag] = useState<string | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [liveStatus, setLiveStatus] = useState("");
  const [activeFormats, setActiveFormats] = useState<{
    block: BlockTagOption;
    bold: boolean;
    italic: boolean;
    strike: boolean;
    underline: boolean;
  }>({
    block: "P",
    bold: false,
    italic: false,
    strike: false,
    underline: false,
  });

  const isEditing = canEdit && mode === "edit";
  const dirty = isEditing && normalizeComparableHtml(draftHtml) !== normalizeComparableHtml(savedHtml);

  useToolbarFocusGroup(toolbarRef, `${isEditing}`);

  useEffect(() => {
    if (!canEdit) return;
    const controller = new AbortController();
    void fetchFileNodeDocumentMeta(item.id, { signal: controller.signal })
      .then((meta) => {
        if (!controller.signal.aborted) {
          setEtag(meta.etag);
        }
      })
      .catch(() => {
        // Non-fatal; save can still proceed or refresh etag on demand.
      });
    return () => controller.abort();
  }, [canEdit, item.id]);

  useEffect(() => {
    onEditStatusChange?.({ dirty, pending });
    return () => onEditStatusChange?.({ dirty: false, pending: false });
  }, [dirty, onEditStatusChange, pending]);

  useEffect(() => {
    if (!dirty && !pending) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [dirty, pending]);

  useEffect(() => {
    if (!isEditing) return;
    const canvas = editorCanvasRef.current;
    if (!canvas) return;
    if (canvas.innerHTML !== draftHtml) {
      canvas.innerHTML = draftHtml || "<p><br></p>";
    }
    // Intentionally initialize canvas DOM when entering edit mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditing]);

  const syncDraftFromDom = useCallback(() => {
    const canvas = editorCanvasRef.current;
    if (!canvas) return;
    setDraftHtml(canvas.innerHTML);
  }, []);

  const refreshSelectionFormats = useCallback(() => {
    if (!isEditing || typeof document === "undefined") return;
    const queryState = (cmd: string) => {
      try {
        return typeof document.queryCommandState === "function"
          ? document.queryCommandState(cmd)
          : false;
      } catch {
        return false;
      }
    };
    let detectedBlock: BlockTagOption = "P";
    const selection = window.getSelection();
    if (selection && selection.anchorNode) {
      const anchorEl =
        selection.anchorNode.nodeType === Node.ELEMENT_NODE
          ? (selection.anchorNode as HTMLElement)
          : selection.anchorNode.parentElement;
      const closestBlock = anchorEl?.closest("h1, h2, h3, blockquote, pre, p");
      if (closestBlock && editorCanvasRef.current?.contains(closestBlock)) {
        detectedBlock = closestBlock.tagName.toUpperCase() as BlockTagOption;
      }
    }
    setActiveFormats({
      block: detectedBlock,
      bold: queryState("bold"),
      italic: queryState("italic"),
      strike: queryState("strikeThrough"),
      underline: queryState("underline"),
    });
  }, [isEditing]);

  const runEditorCommand = (command: string, value?: string) => {
    const canvas = editorCanvasRef.current;
    if (!canvas || !isEditing) return;
    canvas.focus();
    let executed = false;
    try {
      if (typeof document.execCommand === "function") {
        executed = document.execCommand(command, false, value);
      }
    } catch {
      executed = false;
    }

    if (!executed && command === "formatBlock" && value) {
      applyFallbackBlockFormat(canvas, value.replace(/[<>]/g, "").toLowerCase());
    }
    syncDraftFromDom();
    refreshSelectionFormats();
  };

  const insertHtmlAtCursor = (rawSnippet: string, announcement?: string) => {
    const canvas = editorCanvasRef.current;
    if (!canvas || !isEditing) return;
    canvas.focus();
    const clean = sanitizePreviewHtml(rawSnippet);
    let inserted = false;
    try {
      if (typeof document.execCommand === "function") {
        inserted = document.execCommand("insertHTML", false, clean);
      }
    } catch {
      inserted = false;
    }
    if (!inserted) {
      canvas.insertAdjacentHTML("beforeend", clean);
    }
    syncDraftFromDom();
    if (announcement) setLiveStatus(announcement);
  };

  const saveDocument = async (options?: { force?: boolean }) => {
    if (!isEditing || pending || savingRef.current || (!dirty && !options?.force)) {
      return;
    }
    savingRef.current = true;
    setPending(true);
    try {
      const sanitized = sanitizePreviewHtml(
        editorCanvasRef.current?.innerHTML ?? draftHtml,
      );
      const docxBytes = htmlToDocxBytes(sanitized, item.name);
      const result = await updateFileNodeDocumentContent(
        item.id,
        docxBytes,
        options?.force ? undefined : etag ? { expectedEtag: etag } : undefined,
      );
      setEtag(result.etag);
      setSavedOverrideHtml(sanitized);
      setDraftHtml(sanitized);
      setConflict(false);
      setLiveStatus(t("preview.saved"));
      showAppToast({ title: t("preview.saved"), tone: "success" });
      onSaved?.();
    } catch (error) {
      const isConflictError =
        error instanceof DriveApiError &&
        (error.code === "FILE_CONTENT_CONFLICT" || error.status === 412);
      if (isConflictError) {
        setConflict(true);
      }
      showAppToast({
        title: getDriveApiErrorMessage(error, t, {
          fallbackKey: "preview.saveFailed",
        }),
        tone: "error",
      });
    } finally {
      savingRef.current = false;
      setPending(false);
    }
  };

  const wordStats = useMemo(() => {
    const activeHtml = isEditing ? draftHtml : savedHtml;
    const plain = stripHtmlToText(activeHtml);
    const chars = plain.replace(/\s+/g, "").length;
    const cjkChars = (plain.match(/[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/g) ?? []).length;
    const latinWords = plain
      .replace(/[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    return {
      chars,
      words: cjkChars + latinWords,
    };
  }, [draftHtml, isEditing, savedHtml]);

  const scale = zoom / 100;

  return (
    <div
      className="icedr-word-editor-root"
      onKeyDown={(event) => {
        if (
          isEditing &&
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "s"
        ) {
          event.preventDefault();
          void saveDocument();
        }
      }}
    >
      <p className="icedr-sr-only" role="status">
        {liveStatus}
      </p>

      {canEdit ? (
        <div
          className="icedr-word-chrome-bar"
          style={
            {
              "--word-bar-bg": palette.surface1,
              "--word-bar-border": palette.hairline,
              "--word-bar-ink": palette.ink,
              "--word-bar-muted": palette.subtle,
            } as CSSProperties
          }
        >
          <div className="icedr-word-chrome-start">
            <div
              aria-label={t("preview.docxModeSwitch")}
              className="icedr-segmented-tool-group icedr-preview-mode-switch"
              role="group"
            >
              <button
                aria-pressed={!isEditing}
                className="icedr-btn icedr-segmented-tool icedr-preview-mode-btn"
                data-selected={!isEditing ? "true" : undefined}
                onClick={() => setMode("view")}
                type="button"
              >
                {t("preview.docxModeView")}
              </button>
              <button
                aria-pressed={isEditing}
                className="icedr-btn icedr-segmented-tool icedr-preview-mode-btn"
                data-selected={isEditing ? "true" : undefined}
                onClick={() => {
                  if (!isEditing) {
                    setDraftHtml(savedHtml);
                  }
                  setMode("edit");
                }}
                type="button"
              >
                {t("preview.docxModeEdit")}
              </button>
            </div>
            <span className="icedr-word-stats-label">
              {t("preview.docxWordStats", {
                chars: wordStats.chars,
                words: wordStats.words,
              })}
            </span>
            {dirty ? (
              <span className="icedr-preview-unsaved-badge">
                {t("admin.unsavedSectionBadge")}
              </span>
            ) : null}
          </div>

          {isEditing ? (
            <div className="icedr-word-chrome-end">
              {dirty ? (
                <ToolButton
                  disabled={pending}
                  label={t("admin.unsavedDiscard")}
                  onClick={() => {
                    setDraftHtml(savedHtml);
                    if (editorCanvasRef.current) {
                      editorCanvasRef.current.innerHTML = savedHtml || "<p><br></p>";
                    }
                  }}
                  palette={palette}
                  showLabel
                  size="sm"
                  visual="surface"
                >
                  <LocalIcon name="undo" size={14} />
                </ToolButton>
              ) : null}
              <ToolButton
                disabled={!dirty || pending || conflict}
                isPending={pending}
                label={t("preview.save")}
                onClick={() => void saveDocument()}
                palette={palette}
                showLabel
                size="sm"
                tone="accent"
                visual="solid"
              >
                <LocalIcon name="save" size={15} />
              </ToolButton>
            </div>
          ) : null}
        </div>
      ) : null}

      {isEditing ? (
        <div
          {...({ focusgroup: "toolbar wrap" } as Record<string, string>)}
          aria-label={t("preview.docxToolbar")}
          className="icedr-word-format-toolbar"
          ref={toolbarRef}
          role="toolbar"
          style={
            {
              "--word-bar-bg": palette.surface2,
              "--word-bar-border": palette.hairline,
              "--word-bar-ink": palette.ink,
            } as CSSProperties
          }
        >
          <div aria-label={t("preview.formatHeadings")} className="icedr-editor-format-group" role="group">
            {(
              [
                ["P", t("preview.docxNormal")],
                ["H1", "H1"],
                ["H2", "H2"],
                ["H3", "H3"],
                ["BLOCKQUOTE", "“”"],
              ] as const
            ).map(([blockTag, label]) => (
              <button
                aria-label={label}
                aria-pressed={activeFormats.block === blockTag}
                className="icedr-editor-tool-btn icedr-editor-tool-btn-text"
                key={blockTag}
                onClick={() => runEditorCommand("formatBlock", `<${blockTag.toLowerCase()}>`)}
                title={label}
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
          <span aria-orientation="vertical" className="icedr-editor-toolbar-sep" role="separator" />
          <div aria-label={t("preview.formatInline")} className="icedr-editor-format-group" role="group">
            <button
              aria-label={t("preview.formatBold")}
              aria-pressed={activeFormats.bold}
              className="icedr-editor-tool-btn"
              onClick={() => runEditorCommand("bold")}
              title={t("preview.formatBold")}
              type="button"
            >
              <strong>B</strong>
            </button>
            <button
              aria-label={t("preview.formatItalic")}
              aria-pressed={activeFormats.italic}
              className="icedr-editor-tool-btn"
              onClick={() => runEditorCommand("italic")}
              title={t("preview.formatItalic")}
              type="button"
            >
              <em>I</em>
            </button>
            <button
              aria-label={t("preview.formatUnderline")}
              aria-pressed={activeFormats.underline}
              className="icedr-editor-tool-btn"
              onClick={() => runEditorCommand("underline")}
              title={t("preview.formatUnderline")}
              type="button"
            >
              <u>U</u>
            </button>
            <button
              aria-label={t("preview.formatStrike")}
              aria-pressed={activeFormats.strike}
              className="icedr-editor-tool-btn"
              onClick={() => runEditorCommand("strikeThrough")}
              title={t("preview.formatStrike")}
              type="button"
            >
              <s>S</s>
            </button>
          </div>
          <span aria-orientation="vertical" className="icedr-editor-toolbar-sep" role="separator" />
          <div aria-label={t("preview.formatBlocks")} className="icedr-editor-format-group" role="group">
            <button
              aria-label={t("preview.formatList")}
              className="icedr-editor-tool-btn"
              onClick={() => runEditorCommand("insertUnorderedList")}
              title={t("preview.formatList")}
              type="button"
            >
              <LocalIcon name="list" size={14} />
            </button>
            <button
              aria-label={t("preview.formatOrderedList")}
              className="icedr-editor-tool-btn"
              onClick={() => runEditorCommand("insertOrderedList")}
              title={t("preview.formatOrderedList")}
              type="button"
            >
              1.
            </button>
            <button
              aria-label={t("preview.formatTable")}
              className="icedr-editor-tool-btn"
              onClick={() =>
                insertHtmlAtCursor(
                  "<table><thead><tr><th>Header 1</th><th>Header 2</th><th>Header 3</th></tr></thead><tbody><tr><td>Cell 1</td><td>Cell 2</td><td>Cell 3</td></tr><tr><td>Cell 4</td><td>Cell 5</td><td>Cell 6</td></tr></tbody></table><p><br></p>",
                  t("preview.tableInserted"),
                )
              }
              title={t("preview.formatTable")}
              type="button"
            >
              <LocalIcon name="grid" size={14} />
            </button>
            <button
              aria-label={t("preview.formatDivider")}
              className="icedr-editor-tool-btn"
              onClick={() => insertHtmlAtCursor("<hr><p><br></p>")}
              title={t("preview.formatDivider")}
              type="button"
            >
              <LocalIcon name="minus" size={14} />
            </button>
            <button
              aria-label={t("preview.clearFormat")}
              className="icedr-editor-tool-btn"
              onClick={() => runEditorCommand("removeFormat")}
              title={t("preview.clearFormat")}
              type="button"
            >
              Tx
            </button>
          </div>
        </div>
      ) : null}

      {conflict ? (
        <div className="icedr-preview-conflict-banner" role="alert">
          <span>{t("preview.conflictDescription")}</span>
          <div className="icedr-preview-conflict-actions">
            <ToolButton
              disabled={pending}
              label={t("preview.reloadLatest")}
              onClick={() => onSaved?.()}
              palette={palette}
              showLabel
              size="sm"
              tone="accent"
              visual="solid"
            >
              <LocalIcon name="refresh" size={14} />
            </ToolButton>
            <ToolButton
              disabled={pending}
              label={t("preview.overwriteAnyway")}
              onClick={() => void saveDocument({ force: true })}
              palette={palette}
              showLabel
              size="sm"
              tone="danger"
              visual="surface"
            >
              <LocalIcon name="save" size={14} />
            </ToolButton>
          </div>
        </div>
      ) : null}

      <div
        className="icedr-preview-document-shell"
        data-editing={isEditing ? "true" : undefined}
        style={
          zoom > 100
            ? {
                maxWidth: "none",
                width: `${Math.round(980 * scale)}px`,
              }
            : undefined
        }
      >
        {isEditing ? (
          <div
            aria-label={t("preview.docxCanvasLabel")}
            aria-multiline="true"
            className="icedr-preview-document icedr-word-editable-canvas"
            contentEditable={!pending}
            onBlur={syncDraftFromDom}
            onInput={syncDraftFromDom}
            onKeyUp={refreshSelectionFormats}
            onMouseUp={refreshSelectionFormats}
            ref={editorCanvasRef}
            role="textbox"
            spellCheck
            style={
              zoom !== 100
                ? {
                    fontSize: `${zoom}%`,
                    maxWidth: `${Math.round(920 * scale)}px`,
                  }
                : undefined
            }
            suppressContentEditableWarning
          />
        ) : (
          <div
            className="icedr-preview-document"
            dangerouslySetInnerHTML={{ __html: savedHtml }}
            style={
              zoom !== 100
                ? {
                    fontSize: `${zoom}%`,
                    maxWidth: `${Math.round(920 * scale)}px`,
                  }
                : undefined
            }
          />
        )}
      </div>
    </div>
  );
}

function applyFallbackBlockFormat(canvas: HTMLElement, tagName: string) {
  const selection = window.getSelection();
  if (!selection || !selection.anchorNode) return;
  const anchorEl =
    selection.anchorNode.nodeType === Node.ELEMENT_NODE
      ? (selection.anchorNode as HTMLElement)
      : selection.anchorNode.parentElement;
  const block = anchorEl?.closest("p, h1, h2, h3, blockquote, pre");
  if (!block || !canvas.contains(block)) return;
  const replacement = document.createElement(tagName);
  replacement.innerHTML = block.innerHTML;
  block.replaceWith(replacement);
}

function stripHtmlToText(html: string): string {
  if (!html) return "";
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
    return doc.body.textContent ?? "";
  }
  return html.replace(/<[^>]+>/g, " ");
}

function normalizeComparableHtml(html: string): string {
  return html.replace(/\s+/g, " ").trim();
}
