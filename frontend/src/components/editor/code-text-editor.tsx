"use client";

/* Refactoring UI constraint brief:
 * - Hierarchy:
 *   1. Primary: Active code/document text surface, syntax structure, and single primary "Save" CTA when editable.
 *   2. Secondary: Language badge, view-mode segmented switch (Split / Preview / Source / Table), and Find/Replace bar.
 *   3. Tertiary: Line-number gutter, formatting quick-tools, and bottom telemetry status bar (Ln/Col, encoding, byte quota).
 * - Tokens: Draw exclusively from palette surface1/surface2/hairline/ink/subtle/focusOutline and --text-ui-* / --radius-* scales.
 */

import { marked } from "marked";
import {
  useDeferredValue,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { LoadingSpinner } from "@/components/common/ui/loading-state";
import { LocalIcon } from "@/components/ui/app-icon";
import { showAppToast } from "@/components/ui/app-toast-store";
import { PreviewCsvTable } from "@/components/ui/preview-csv-table";
import { ToolButton } from "@/components/ui/tool-button";
import { copyTextToClipboard } from "@/features/file/actions";
import { formatFileSize, type Locale, type Palette } from "@/features/file/model";
import { sanitizePreviewHtml } from "@/features/file/preview-sanitize";
import type { useTranslations } from "@/i18n/react";
import {
  detectEditorLanguage,
  formatJsonDocument,
  tokenizeCodeContent,
} from "./code-language";
import {
  useTextRangeHighlights,
  useToolbarFocusGroup,
} from "./use-toolbar-focus-group";

const MAX_EDITABLE_TEXT_BYTES = 1024 * 1024;
const MAX_GUTTER_RENDER_LINES = 8000;
const BRACKET_PAIRS: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  '"': '"',
  "'": "'",
  "`": "`",
};

export type TextEditorViewMode = "split" | "preview" | "source" | "table";

export type CodeTextEditorProps = {
  conflict: boolean;
  content: string;
  detailsOpen?: boolean;
  dirty: boolean;
  fileName?: string;
  hasCsvTableSupport?: boolean;
  hasMarkdownSupport: boolean;
  initialViewMode: TextEditorViewMode;
  loading: boolean;
  locale: Locale;
  mimeType?: string;
  onChange: (value: string) => void;
  onDownload?: () => void;
  onForceSave: () => void;
  onReload: () => void;
  onSave: () => void;
  onToggleDetails?: () => void;
  palette: Palette;
  pending: boolean;
  readOnly?: boolean;
  t: ReturnType<typeof useTranslations>;
  truncatedBanner?: string | null;
};

export function CodeTextEditor({
  conflict,
  content,
  detailsOpen = false,
  dirty,
  fileName,
  hasCsvTableSupport = false,
  hasMarkdownSupport,
  initialViewMode,
  loading,
  locale,
  mimeType,
  onChange,
  onDownload,
  onForceSave,
  onReload,
  onSave,
  onToggleDetails,
  palette,
  pending,
  readOnly = false,
  t,
  truncatedBanner = null,
}: CodeTextEditorProps) {
  const findInputId = useId();
  const replaceInputId = useId();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const codeMirrorRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const readOnlyCodeRef = useRef<HTMLPreElement | null>(null);
  const mdToolbarRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);

  const [viewMode, setViewMode] = useState<TextEditorViewMode>(
    hasCsvTableSupport || hasMarkdownSupport ? initialViewMode : "source",
  );
  const [wordWrap, setWordWrap] = useState(true);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceValue, setReplaceValue] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [cursorInfo, setCursorInfo] = useState({ col: 1, line: 1, selected: 0 });
  const [liveStatus, setLiveStatus] = useState("");
  const [jsonErrorState, setJsonErrorState] = useState<{
    fileKey: string;
    message: string;
  } | null>(null);
  const activeFileKey = fileName ?? "";
  const jsonError =
    jsonErrorState && jsonErrorState.fileKey === activeFileKey
      ? jsonErrorState.message
      : null;

  const language = useMemo(
    () => detectEditorLanguage(fileName, mimeType),
    [fileName, mimeType],
  );
  const effectiveMode: TextEditorViewMode = hasCsvTableSupport
    ? viewMode === "table" || viewMode === "source"
      ? viewMode
      : "table"
    : hasMarkdownSupport
      ? viewMode === "table"
        ? initialViewMode
        : viewMode
      : "source";
  const showSourcePane = effectiveMode === "split" || effectiveMode === "source";
  const showPreviewPane =
    hasMarkdownSupport && (effectiveMode === "split" || effectiveMode === "preview");
  const showCsvPane = hasCsvTableSupport && effectiveMode === "table";

  const deferredContent = useDeferredValue(content);
  const syntaxTokens = useMemo(
    () =>
      showSourcePane
        ? tokenizeCodeContent(readOnly ? deferredContent : content, language)
        : [],
    [content, deferredContent, language, readOnly, showSourcePane],
  );
  const hasSyntaxOverlay =
    !readOnly &&
    language.supportsSyntaxHighlight &&
    syntaxTokens.length > 0 &&
    (syntaxTokens.length > 1 || syntaxTokens[0]?.kind !== "plain");

  const markdownHtml = useMemo(() => {
    if (!showPreviewPane) return "";
    return sanitizePreviewHtml(
      marked.parse(deferredContent || "", { async: false }) as string,
    );
  }, [deferredContent, showPreviewPane]);

  const editorMetrics = useMemo(() => {
    const byteLength = new TextEncoder().encode(deferredContent || "").byteLength;
    const lineCount = deferredContent ? deferredContent.split("\n").length : 1;
    return {
      byteLength,
      lineCount,
      nearLimit: !readOnly && byteLength > MAX_EDITABLE_TEXT_BYTES * 0.9,
      overLimit: !readOnly && byteLength > MAX_EDITABLE_TEXT_BYTES,
    };
  }, [deferredContent, readOnly]);

  const matches = useMemo(() => {
    if (!findOpen || !findQuery) return [] as Array<{ end: number; start: number }>;
    const haystack = caseSensitive ? content : content.toLowerCase();
    const needle = caseSensitive ? findQuery : findQuery.toLowerCase();
    if (!needle) return [];
    const found: Array<{ end: number; start: number }> = [];
    let from = 0;
    while (from <= haystack.length - needle.length && found.length < 1000) {
      const idx = haystack.indexOf(needle, from);
      if (idx === -1) break;
      found.push({ end: idx + needle.length, start: idx });
      from = idx + needle.length;
    }
    return found;
  }, [caseSensitive, content, findOpen, findQuery]);

  const safeMatchIndex =
    matches.length === 0 ? 0 : Math.min(activeMatchIdx, matches.length - 1);

  useToolbarFocusGroup(mdToolbarRef, `${effectiveMode}:${readOnly}`);
  useTextRangeHighlights(
    readOnly ? readOnlyCodeRef : codeMirrorRef,
    findOpen ? findQuery : "",
    caseSensitive,
    safeMatchIndex,
    `${content.length}:${effectiveMode}:${readOnly}`,
  );

  const syncCursorMetrics = (textarea: HTMLTextAreaElement | null) => {
    if (!textarea) return;
    const start = textarea.selectionStart ?? 0;
    const end = textarea.selectionEnd ?? start;
    const before = textarea.value.slice(0, start);
    const lastNewline = before.lastIndexOf("\n");
    const line = before.split("\n").length;
    const col = start - lastNewline;
    setCursorInfo({ col, line, selected: Math.max(0, end - start) });
  };

  const syncScrollPositions = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (codeMirrorRef.current) {
      codeMirrorRef.current.scrollTop = textarea.scrollTop;
      codeMirrorRef.current.scrollLeft = textarea.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = textarea.scrollTop;
    }
  };

  const focusMatch = (index: number) => {
    if (matches.length === 0) return;
    const normalized = ((index % matches.length) + matches.length) % matches.length;
    setActiveMatchIdx(normalized);
    const hit = matches[normalized];
    if (!hit) return;
    const textarea = textareaRef.current;
    if (textarea && !readOnly) {
      textarea.setSelectionRange(hit.start, hit.end);
      syncCursorMetrics(textarea);
    }
  };

  const applyReplaceCurrent = () => {
    if (readOnly || matches.length === 0) return;
    const hit = matches[safeMatchIndex];
    if (!hit) return;
    const nextContent = `${content.slice(0, hit.start)}${replaceValue}${content.slice(hit.end)}`;
    onChange(nextContent);
    setLiveStatus(t("preview.replaceApplied"));
  };

  const applyReplaceAll = () => {
    if (readOnly || matches.length === 0 || !findQuery) return;
    let cursor = 0;
    const chunks: string[] = [];
    for (const hit of matches) {
      chunks.push(content.slice(cursor, hit.start), replaceValue);
      cursor = hit.end;
    }
    chunks.push(content.slice(cursor));
    onChange(chunks.join(""));
    setActiveMatchIdx(0);
    setLiveStatus(t("preview.replaceAllApplied", { count: matches.length }));
  };

  const applyJsonFormat = (minify = false) => {
    if (readOnly) return;
    const formatted = formatJsonDocument(content, minify);
    if (!formatted.ok || formatted.formatted === undefined) {
      setJsonErrorState({
        fileKey: activeFileKey,
        message: formatted.error ?? t("preview.jsonInvalid"),
      });
      showAppToast({ title: t("preview.jsonInvalid"), tone: "error" });
      return;
    }
    setJsonErrorState(null);
    onChange(formatted.formatted);
    setLiveStatus(t("preview.jsonFormatted"));
  };

  const insertMarkdownSnippet = (
    prefix: string,
    suffix = "",
    placeholder = "",
    blockLine = false,
  ) => {
    if (readOnly) return;
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? content.length;
    const end = textarea?.selectionEnd ?? content.length;
    const selected = content.slice(start, end) || placeholder;
    const needsLeadingNewline =
      blockLine && start > 0 && content[start - 1] !== "\n" ? "\n" : "";
    const insertion = `${needsLeadingNewline}${prefix}${selected}${suffix}`;
    const next = `${content.slice(0, start)}${insertion}${content.slice(end)}`;
    onChange(next);
    const nextSelStart = start + needsLeadingNewline.length + prefix.length;
    const nextSelEnd = nextSelStart + selected.length;
    window.requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(nextSelStart, nextSelEnd);
      syncCursorMetrics(textareaRef.current);
    });
  };

  const handleTextareaKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly) return;
    // IME safety: never hijack Enter/Tab during CJK composition (WebKit 229 fallback included)
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }

    const indentUnit = " ".repeat(language.indentSize);
    const textarea = event.currentTarget;
    const start = textarea.selectionStart ?? 0;
    const end = textarea.selectionEnd ?? 0;
    const value = textarea.value;

    // Smart auto-indent on Enter
    if (
      event.key === "Enter" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey
    ) {
      const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const currentLineBeforeCursor = value.slice(lineStart, start);
      const leadingSpaces = /^[\t ]*/.exec(currentLineBeforeCursor)?.[0] ?? "";
      const trimmedBefore = currentLineBeforeCursor.trimEnd();
      const opensBlock =
        /[{([:]$/.test(trimmedBefore) && language.family !== "markdown";
      const nextChar = value[end] ?? "";
      const betweenMatchingBraces =
        (trimmedBefore.endsWith("{") && nextChar === "}") ||
        (trimmedBefore.endsWith("[") && nextChar === "]") ||
        (trimmedBefore.endsWith("(") && nextChar === ")");

      if (leadingSpaces.length > 0 || opensBlock) {
        event.preventDefault();
        const extraIndent = opensBlock ? indentUnit : "";
        const inserted = betweenMatchingBraces
          ? `\n${leadingSpaces}${extraIndent}\n${leadingSpaces}`
          : `\n${leadingSpaces}${extraIndent}`;
        const cursorTarget =
          start + 1 + leadingSpaces.length + extraIndent.length;
        const nextValue = `${value.slice(0, start)}${inserted}${value.slice(end)}`;
        onChange(nextValue);
        window.requestAnimationFrame(() => {
          textarea.setSelectionRange(cursorTarget, cursorTarget);
          syncCursorMetrics(textarea);
          syncScrollPositions();
        });
        return;
      }
    }

    // Wrap selected text with bracket/quote pairs
    if (
      start !== end &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      BRACKET_PAIRS[event.key]
    ) {
      event.preventDefault();
      const closing = BRACKET_PAIRS[event.key]!;
      const selected = value.slice(start, end);
      const nextValue = `${value.slice(0, start)}${event.key}${selected}${closing}${value.slice(end)}`;
      onChange(nextValue);
      window.requestAnimationFrame(() => {
        textarea.setSelectionRange(start + 1, end + 1);
        syncCursorMetrics(textarea);
      });
      return;
    }

    // Multi-line & single-line Tab / Shift+Tab indentation
    if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const firstLineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const hasMultilineSelection = value.slice(start, end).includes("\n");

      if (hasMultilineSelection) {
        const block = value.slice(firstLineStart, end);
        const lines = block.split("\n");
        let deltaFirst = 0;
        let totalDelta = 0;
        const transformed = lines.map((line, idx) => {
          if (event.shiftKey) {
            let removed = 0;
            while (removed < language.indentSize && line[removed] === " ") {
              removed += 1;
            }
            if (removed === 0 && line[0] === "\t") removed = 1;
            if (idx === 0) deltaFirst = -removed;
            totalDelta -= removed;
            return line.slice(removed);
          }
          if (idx === 0) deltaFirst = indentUnit.length;
          totalDelta += indentUnit.length;
          return `${indentUnit}${line}`;
        });
        const nextValue = `${value.slice(0, firstLineStart)}${transformed.join("\n")}${value.slice(end)}`;
        onChange(nextValue);
        window.requestAnimationFrame(() => {
          textarea.setSelectionRange(
            Math.max(firstLineStart, start + deltaFirst),
            Math.max(firstLineStart, end + totalDelta),
          );
          syncCursorMetrics(textarea);
        });
        return;
      }

      if (event.shiftKey) {
        let removed = 0;
        while (
          removed < language.indentSize &&
          value[firstLineStart + removed] === " "
        ) {
          removed += 1;
        }
        if (removed === 0 && value[firstLineStart] === "\t") removed = 1;
        if (removed > 0) {
          const nextValue =
            value.slice(0, firstLineStart) + value.slice(firstLineStart + removed);
          onChange(nextValue);
          window.requestAnimationFrame(() => {
            textarea.setSelectionRange(
              Math.max(firstLineStart, start - removed),
              Math.max(firstLineStart, end - removed),
            );
            syncCursorMetrics(textarea);
          });
        }
        return;
      }

      const nextValue = `${value.slice(0, start)}${indentUnit}${value.slice(end)}`;
      onChange(nextValue);
      window.requestAnimationFrame(() => {
        const nextPos = start + indentUnit.length;
        textarea.setSelectionRange(nextPos, nextPos);
        syncCursorMetrics(textarea);
      });
    }
  };

  const copyContent = () => {
    void copyTextToClipboard(content)
      .then(() => {
        setLiveStatus(t("app.copied"));
        showAppToast({ title: t("app.copied"), tone: "success" });
      })
      .catch(() => {
        setLiveStatus(t("app.copyFailed"));
        showAppToast({ title: t("app.copyFailed"), tone: "error" });
      });
  };

  const gutterLineCount = Math.min(
    MAX_GUTTER_RENDER_LINES,
    Math.max(1, editorMetrics.lineCount),
  );
  const showLineGutter = showSourcePane && !wordWrap;

  const columns =
    showSourcePane && showPreviewPane ? "minmax(0, 1fr) minmax(0, 1fr)" : "minmax(0, 1fr)";
  const modeChoices: readonly TextEditorViewMode[] = hasCsvTableSupport
    ? ["table", "source"]
    : hasMarkdownSupport
      ? readOnly
        ? ["preview", "source"]
        : ["split", "preview", "source"]
      : [];
  const isJsonLanguage = language.id === "json";

  return (
    <div
      className="icedr-preview-editor-shell"
      onKeyDown={(event) => {
        const mod = event.ctrlKey || event.metaKey;
        if (mod && event.key.toLowerCase() === "f") {
          if (showSourcePane) {
            event.preventDefault();
            setFindOpen(true);
            window.requestAnimationFrame(() => findInputRef.current?.focus());
          }
          return;
        }
        if (!readOnly && mod && event.key.toLowerCase() === "h") {
          if (showSourcePane) {
            event.preventDefault();
            setFindOpen(true);
            window.requestAnimationFrame(() => findInputRef.current?.focus());
          }
          return;
        }
        if (!readOnly && mod && event.key.toLowerCase() === "s") {
          event.preventDefault();
          if (dirty && !loading && !pending && !editorMetrics.overLimit) onSave();
        }
      }}
      style={
        {
          "--preview-editor-bg": palette.surface1,
          "--preview-editor-border": palette.hairline,
          "--preview-editor-columns": columns,
          "--preview-editor-focus": palette.focusOutline,
          "--preview-editor-muted": palette.subtle,
          "--preview-editor-panel": palette.surface2,
          "--preview-editor-text": palette.ink,
        } as CSSProperties
      }
    >
      <p className="icedr-sr-only" role="status">
        {liveStatus}
      </p>

      <div className="icedr-preview-editor-toolbar">
        <div className="icedr-preview-editor-toolbar-start">
          <span className="icedr-preview-editor-title">
            {hasCsvTableSupport
              ? t("files.kind.sheet")
              : hasMarkdownSupport
                ? t("preview.markdown")
                : language.label}
          </span>
          {!hasCsvTableSupport && !hasMarkdownSupport && language.id !== "plaintext" ? (
            <span className="icedr-editor-lang-pill">{language.id}</span>
          ) : null}
          {readOnly ? (
            <span className="icedr-preview-read-only-pill">
              {t("preview.readOnlyBadge")}
            </span>
          ) : null}
          {!readOnly && dirty ? (
            <span className="icedr-preview-unsaved-badge">
              {t("admin.unsavedSectionBadge")}
            </span>
          ) : null}
          {!loading ? (
            <span
              className="icedr-preview-editor-metrics"
              data-over-limit={editorMetrics.overLimit ? "true" : undefined}
              data-warning={editorMetrics.nearLimit ? "true" : undefined}
            >
              {readOnly
                ? `${editorMetrics.lineCount} · ${formatFileSize(editorMetrics.byteLength, locale)}`
                : t("preview.editorMetrics", {
                    limit: formatFileSize(MAX_EDITABLE_TEXT_BYTES, locale),
                    lines: editorMetrics.lineCount,
                    used: formatFileSize(editorMetrics.byteLength, locale),
                  })}
            </span>
          ) : null}
        </div>
        <div className="icedr-preview-editor-toolbar-end">
          {modeChoices.length > 1 ? (
            <div
              aria-label={t("preview.openWith")}
              className="icedr-segmented-tool-group icedr-preview-mode-switch"
              role="group"
            >
              {modeChoices.map((mode) => (
                <button
                  aria-pressed={effectiveMode === mode}
                  className="icedr-btn icedr-segmented-tool icedr-preview-mode-btn"
                  data-selected={effectiveMode === mode ? "true" : undefined}
                  key={mode}
                  onClick={() => setViewMode(mode)}
                  type="button"
                >
                  {t(`preview.mode.${mode}`)}
                </button>
              ))}
            </div>
          ) : null}
          {!readOnly && isJsonLanguage && showSourcePane ? (
            <ToolButton
              disabled={loading}
              label={t("preview.formatJson")}
              onClick={() => applyJsonFormat(false)}
              palette={palette}
              showLabel
              size="sm"
              visual="surface"
            >
              <LocalIcon name="code" size={15} />
            </ToolButton>
          ) : null}
          {showSourcePane ? (
            <>
              <ToolButton
                active={findOpen}
                disabled={loading}
                label={t("preview.findInFile")}
                onClick={() => {
                  setFindOpen((current) => {
                    const next = !current;
                    if (next) {
                      window.requestAnimationFrame(() => findInputRef.current?.focus());
                    }
                    return next;
                  });
                }}
                palette={palette}
                size="sm"
                visual="surface"
              >
                <LocalIcon name="search" size={15} />
              </ToolButton>
              <ToolButton
                active={wordWrap}
                disabled={loading}
                label={t("preview.wordWrap")}
                onClick={() => setWordWrap((current) => !current)}
                palette={palette}
                size="sm"
                visual="surface"
              >
                <LocalIcon name="list" size={15} />
              </ToolButton>
            </>
          ) : null}
          <ToolButton
            disabled={loading}
            label={t("preview.copyContent")}
            onClick={copyContent}
            palette={palette}
            size="sm"
            visual="surface"
          >
            <LocalIcon name="copy" size={15} />
          </ToolButton>
          {onToggleDetails ? (
            <ToolButton
              active={detailsOpen}
              label={t("app.details")}
              onClick={onToggleDetails}
              palette={palette}
              size="sm"
              visual="surface"
            >
              <LocalIcon name="info" size={15} />
            </ToolButton>
          ) : null}
          {!readOnly ? (
            <ToolButton
              disabled={loading || !dirty || conflict || editorMetrics.overLimit}
              isPending={pending}
              label={t("preview.save")}
              onClick={onSave}
              palette={palette}
              showLabel
              tone="accent"
              visual="solid"
            >
              <LocalIcon name="save" size={17} />
            </ToolButton>
          ) : null}
        </div>
      </div>

      {!readOnly && hasMarkdownSupport && showSourcePane && !loading ? (
        <div
          {...({ focusgroup: "toolbar wrap" } as Record<string, string>)}
          aria-label={t("preview.markdownToolbar")}
          className="icedr-editor-format-toolbar"
          ref={mdToolbarRef}
          role="toolbar"
        >
          <div aria-label={t("preview.formatHeadings")} className="icedr-editor-format-group" role="group">
            <button
              aria-label="H1"
              className="icedr-editor-tool-btn"
              onClick={() => insertMarkdownSnippet("# ", "", "Heading 1", true)}
              title="H1"
              type="button"
            >
              H1
            </button>
            <button
              aria-label="H2"
              className="icedr-editor-tool-btn"
              onClick={() => insertMarkdownSnippet("## ", "", "Heading 2", true)}
              title="H2"
              type="button"
            >
              H2
            </button>
            <button
              aria-label="H3"
              className="icedr-editor-tool-btn"
              onClick={() => insertMarkdownSnippet("### ", "", "Heading 3", true)}
              title="H3"
              type="button"
            >
              H3
            </button>
          </div>
          <span aria-orientation="vertical" className="icedr-editor-toolbar-sep" role="separator" />
          <div aria-label={t("preview.formatInline")} className="icedr-editor-format-group" role="group">
            <button
              aria-label={t("preview.formatBold")}
              className="icedr-editor-tool-btn"
              onClick={() => insertMarkdownSnippet("**", "**", "bold")}
              title={t("preview.formatBold")}
              type="button"
            >
              <strong>B</strong>
            </button>
            <button
              aria-label={t("preview.formatItalic")}
              className="icedr-editor-tool-btn"
              onClick={() => insertMarkdownSnippet("*", "*", "italic")}
              title={t("preview.formatItalic")}
              type="button"
            >
              <em>I</em>
            </button>
            <button
              aria-label={t("preview.formatCode")}
              className="icedr-editor-tool-btn"
              onClick={() => insertMarkdownSnippet("`", "`", "code")}
              title={t("preview.formatCode")}
              type="button"
            >
              <code>{"</>"}</code>
            </button>
          </div>
          <span aria-orientation="vertical" className="icedr-editor-toolbar-sep" role="separator" />
          <div aria-label={t("preview.formatBlocks")} className="icedr-editor-format-group" role="group">
            <button
              aria-label={t("preview.formatQuote")}
              className="icedr-editor-tool-btn"
              onClick={() => insertMarkdownSnippet("> ", "", "quote", true)}
              title={t("preview.formatQuote")}
              type="button"
            >
              “”
            </button>
            <button
              aria-label={t("preview.formatList")}
              className="icedr-editor-tool-btn"
              onClick={() => insertMarkdownSnippet("- ", "", "item", true)}
              title={t("preview.formatList")}
              type="button"
            >
              <LocalIcon name="list" size={14} />
            </button>
            <button
              aria-label={t("preview.formatLink")}
              className="icedr-editor-tool-btn"
              onClick={() => insertMarkdownSnippet("[", "](https://)", "link")}
              title={t("preview.formatLink")}
              type="button"
            >
              <LocalIcon name="link" size={14} />
            </button>
            <button
              aria-label={t("preview.formatTable")}
              className="icedr-editor-tool-btn"
              onClick={() =>
                insertMarkdownSnippet(
                  "| Column 1 | Column 2 |\n| --- | --- |\n| Value | Value |\n",
                  "",
                  "",
                  true,
                )
              }
              title={t("preview.formatTable")}
              type="button"
            >
              <LocalIcon name="grid" size={14} />
            </button>
          </div>
        </div>
      ) : null}

      {findOpen && showSourcePane ? (
        <div className="icedr-editor-find-bar" role="search">
          <div className="icedr-editor-find-group">
            <label className="icedr-sr-only" htmlFor={findInputId}>
              {t("preview.findPlaceholder")}
            </label>
            <input
              autoCapitalize="none"
              autoCorrect="off"
              className="icedr-editor-find-input"
              id={findInputId}
              onChange={(event) => {
                setFindQuery(event.target.value);
                setActiveMatchIdx(0);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  focusMatch(event.shiftKey ? safeMatchIndex - 1 : safeMatchIndex + 1);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setFindOpen(false);
                }
              }}
              placeholder={t("preview.findPlaceholder")}
              ref={findInputRef}
              spellCheck={false}
              type="search"
              value={findQuery}
            />
            <button
              aria-label={t("preview.matchCase")}
              aria-pressed={caseSensitive}
              className="icedr-editor-tool-btn"
              onClick={() => setCaseSensitive((curr) => !curr)}
              title={t("preview.matchCase")}
              type="button"
            >
              Aa
            </button>
            <span className="icedr-editor-find-count">
              {findQuery
                ? matches.length > 0
                  ? `${safeMatchIndex + 1} / ${matches.length}`
                  : "0 / 0"
                : "–"}
            </span>
            <button
              aria-label={t("preview.previousMatch")}
              className="icedr-editor-tool-btn"
              disabled={matches.length === 0}
              onClick={() => focusMatch(safeMatchIndex - 1)}
              title={t("preview.previousMatch")}
              type="button"
            >
              <LocalIcon name="arrow_up" size={14} />
            </button>
            <button
              aria-label={t("preview.nextMatch")}
              className="icedr-editor-tool-btn"
              disabled={matches.length === 0}
              onClick={() => focusMatch(safeMatchIndex + 1)}
              title={t("preview.nextMatch")}
              type="button"
            >
              <LocalIcon name="arrow_down" size={14} />
            </button>
          </div>

          {!readOnly ? (
            <div className="icedr-editor-find-group">
              <label className="icedr-sr-only" htmlFor={replaceInputId}>
                {t("preview.replacePlaceholder")}
              </label>
              <input
                autoCapitalize="none"
                autoCorrect="off"
                className="icedr-editor-find-input"
                id={replaceInputId}
                onChange={(event) => setReplaceValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyReplaceCurrent();
                  }
                }}
                placeholder={t("preview.replacePlaceholder")}
                spellCheck={false}
                type="text"
                value={replaceValue}
              />
              <button
                className="icedr-editor-tool-btn icedr-editor-tool-btn-text"
                disabled={matches.length === 0}
                onClick={applyReplaceCurrent}
                type="button"
              >
                {t("preview.replaceOne")}
              </button>
              <button
                className="icedr-editor-tool-btn icedr-editor-tool-btn-text"
                disabled={matches.length === 0}
                onClick={applyReplaceAll}
                type="button"
              >
                {t("preview.replaceAll")}
              </button>
            </div>
          ) : null}

          <button
            aria-label={t("app.close")}
            className="icedr-editor-tool-btn"
            onClick={() => setFindOpen(false)}
            title={t("app.close")}
            type="button"
          >
            <LocalIcon name="cross" size={14} />
          </button>
        </div>
      ) : null}

      {jsonError ? (
        <div className="icedr-preview-conflict-banner" role="alert">
          <span>
            {t("preview.jsonInvalid")}: {jsonError}
          </span>
        </div>
      ) : null}

      {truncatedBanner ? (
        <div className="icedr-preview-truncated-banner" role="status">
          <span>{truncatedBanner}</span>
          {onDownload ? (
            <ToolButton
              label={t("actions.download")}
              onClick={onDownload}
              palette={palette}
              showLabel
              size="sm"
              tone="accent"
              visual="solid"
            >
              <LocalIcon name="download" size={14} />
            </ToolButton>
          ) : null}
        </div>
      ) : null}

      {conflict ? (
        <div className="icedr-preview-conflict-banner" role="alert">
          <span>{t("preview.conflictDescription")}</span>
          <div className="icedr-preview-conflict-actions">
            <ToolButton
              disabled={pending}
              label={t("preview.reloadLatest")}
              onClick={onReload}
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
              onClick={onForceSave}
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

      {loading ? (
        <div className="icedr-preview-loading">
          <LoadingSpinner palette={palette} size={26} />
          <span>{t("app.loading")}</span>
        </div>
      ) : showCsvPane ? (
        <PreviewCsvTable
          content={deferredContent}
          emptyLabel={t("preview.csvEmpty")}
          fileName={fileName}
          summaryFormatter={(rows, cols) => t("preview.csvRowSummary", { cols, rows })}
          truncatedFormatter={(limit, total) => t("preview.csvTruncatedRows", { limit, total })}
        />
      ) : (
        <div className="icedr-preview-editor-grid" data-view-mode={effectiveMode}>
          {showSourcePane ? (
            <div
              className="icedr-preview-editor-pane icedr-code-editor-pane"
              data-has-gutter={showLineGutter ? "true" : undefined}
            >
              {showLineGutter ? (
                <div
                  aria-hidden="true"
                  className="icedr-code-line-gutter"
                  ref={gutterRef}
                >
                  {Array.from({ length: gutterLineCount }, (_, idx) => (
                    <span
                      className="icedr-code-line-number"
                      data-active={!readOnly && cursorInfo.line === idx + 1 ? "true" : undefined}
                      key={idx + 1}
                    >
                      {idx + 1}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="icedr-code-surface-stack">
                {readOnly ? (
                  <pre
                    className="icedr-preview-readonly-code"
                    data-wrap={wordWrap ? "true" : "false"}
                    ref={readOnlyCodeRef}
                  >
                    <code>
                      {syntaxTokens.length > 0
                        ? syntaxTokens.map((token, idx) =>
                            token.kind === "plain" ? (
                              token.text
                            ) : (
                              <span
                                className={`icedr-tok icedr-tok-${token.kind}`}
                                key={idx}
                              >
                                {token.text}
                              </span>
                            ),
                          )
                        : content}
                    </code>
                  </pre>
                ) : (
                  <>
                    {hasSyntaxOverlay ? (
                      <pre
                        aria-hidden="true"
                        className="icedr-code-highlight-mirror"
                        data-wrap={wordWrap ? "true" : "false"}
                        ref={codeMirrorRef}
                      >
                        <code>
                          {syntaxTokens.map((token, idx) =>
                            token.kind === "plain" ? (
                              token.text
                            ) : (
                              <span
                                className={`icedr-tok icedr-tok-${token.kind}`}
                                key={idx}
                              >
                                {token.text}
                              </span>
                            ),
                          )}
                          {content.endsWith("\n") ? " " : null}
                        </code>
                      </pre>
                    ) : null}
                    <textarea
                      aria-label={t("preview.editor")}
                      className="icedr-preview-editor-textarea"
                      data-syntax-overlay={hasSyntaxOverlay ? "true" : undefined}
                      data-wrap={wordWrap ? "true" : "false"}
                      disabled={loading || pending}
                      onChange={(event) => {
                        onChange(event.target.value);
                        syncCursorMetrics(event.currentTarget);
                      }}
                      onClick={(event) => syncCursorMetrics(event.currentTarget)}
                      onKeyDown={handleTextareaKeyDown}
                      onKeyUp={(event) => syncCursorMetrics(event.currentTarget)}
                      onScroll={syncScrollPositions}
                      onSelect={(event) => syncCursorMetrics(event.currentTarget)}
                      ref={textareaRef}
                      spellCheck={false}
                      value={content}
                    />
                  </>
                )}
              </div>
            </div>
          ) : null}
          {showPreviewPane ? (
            <div
              className="icedr-preview-markdown-pane"
              data-single={!showSourcePane ? "true" : undefined}
              style={
                {
                  "--preview-editor-border": palette.hairline,
                  "--preview-editor-panel": palette.surface2,
                  "--preview-editor-text": palette.ink,
                } as CSSProperties
              }
            >
              <div
                className="icedr-preview-markdown"
                dangerouslySetInnerHTML={{ __html: markdownHtml || "" }}
              />
            </div>
          ) : null}
        </div>
      )}

      {showSourcePane && !loading ? (
        <footer className="icedr-editor-statusbar">
          <div className="icedr-editor-statusbar-group">
            <span>{language.label}</span>
            <span>UTF-8</span>
            <span>
              {t("preview.indentSpaces", { count: language.indentSize })}
            </span>
          </div>
          <div className="icedr-editor-statusbar-group">
            {!readOnly ? (
              <span>
                {t("preview.cursorPosition", {
                  col: cursorInfo.col,
                  line: cursorInfo.line,
                })}
                {cursorInfo.selected > 0
                  ? ` (${t("preview.selectedChars", { count: cursorInfo.selected })})`
                  : ""}
              </span>
            ) : null}
            <span>{wordWrap ? t("preview.wrapOn") : t("preview.wrapOff")}</span>
          </div>
        </footer>
      ) : null}
    </div>
  );
}
