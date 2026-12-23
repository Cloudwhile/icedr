import { useEffect, type RefObject } from "react";

const FOCUSABLE_TOOLBAR_SELECTOR =
  'button:not([disabled]), select:not([disabled]), [role="button"]:not([aria-disabled="true"])';

/**
 * Installs a roving-tabindex fallback on a `role="toolbar"` container
 * ONLY when native `focusGroup` (`focusgroup="toolbar wrap"`) is absent.
 */
export function useToolbarFocusGroup(
  toolbarRef: RefObject<HTMLElement | null>,
  depsKey = "",
) {
  useEffect(() => {
    const bar = toolbarRef.current;
    if (
      !bar ||
      typeof HTMLElement === "undefined" ||
      "focusGroup" in HTMLElement.prototype
    ) {
      return;
    }

    const getItems = () =>
      Array.from(bar.querySelectorAll<HTMLElement>(FOCUSABLE_TOOLBAR_SELECTOR));

    const syncInitialTabStops = () => {
      const items = getItems();
      if (items.length === 0) return;
      const hasZero = items.some((el) => el.getAttribute("tabindex") === "0");
      if (!hasZero) {
        items.forEach((el, idx) => {
          el.tabIndex = idx === 0 ? 0 : -1;
        });
      }
    };

    syncInitialTabStops();

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const items = getItems();
      const matched = items.find((el) => el === target || el.contains(target));
      if (!matched) return;
      items.forEach((el) => {
        el.tabIndex = el === matched ? 0 : -1;
      });
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const items = getItems();
      if (items.length === 0) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const currentIndex = items.findIndex(
        (el) => el === activeEl || (activeEl ? el.contains(activeEl) : false),
      );
      if (currentIndex < 0) return;

      const vertical = bar.getAttribute("aria-orientation") === "vertical";
      const rtl =
        typeof getComputedStyle === "function" &&
        getComputedStyle(bar).direction === "rtl";

      let nextIndex = -1;
      if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = items.length - 1;
      } else if (vertical) {
        if (event.key === "ArrowDown") {
          nextIndex = (currentIndex + 1) % items.length;
        } else if (event.key === "ArrowUp") {
          nextIndex = (currentIndex - 1 + items.length) % items.length;
        }
      } else if (event.key === "ArrowRight") {
        const step = rtl ? -1 : 1;
        nextIndex = (currentIndex + step + items.length) % items.length;
      } else if (event.key === "ArrowLeft") {
        const step = rtl ? 1 : -1;
        nextIndex = (currentIndex + step + items.length) % items.length;
      }

      if (nextIndex >= 0) {
        event.preventDefault();
        items.forEach((el, idx) => {
          el.tabIndex = idx === nextIndex ? 0 : -1;
        });
        items[nextIndex]?.focus();
      }
    };

    bar.addEventListener("focusin", handleFocusIn);
    bar.addEventListener("keydown", handleKeyDown);
    return () => {
      bar.removeEventListener("focusin", handleFocusIn);
      bar.removeEventListener("keydown", handleKeyDown);
    };
  }, [depsKey, toolbarRef]);
}

type CssHighlightInstance = {
  priority?: number;
};

type CssHighlightConstructor = new (...ranges: AbstractRange[]) => CssHighlightInstance;

type CssWithHighlights = {
  highlights?: {
    delete: (name: string) => boolean;
    set: (name: string, highlight: CssHighlightInstance) => void;
  };
};

let highlightStyleInstalled = false;

function ensureEditorHighlightStyles() {
  if (highlightStyleInstalled || typeof document === "undefined") return;
  highlightStyleInstalled = true;
  const rules = `
::highlight(icedr-editor-find) {
  background-color: rgba(245, 158, 11, 0.34);
  text-decoration: underline;
}
::highlight(icedr-editor-find-active) {
  background-color: #f59e0b;
  color: #0f172a;
}`;
  try {
    if (
      typeof CSSStyleSheet !== "undefined" &&
      Array.isArray(document.adoptedStyleSheets)
    ) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(rules);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      return;
    }
  } catch {
    // Fall back to inline <style> tag below.
  }
  const styleEl = document.createElement("style");
  styleEl.dataset.icedrEditorHighlight = "true";
  styleEl.textContent = rules;
  document.head.append(styleEl);
}

/**
 * Highlights query matches inside `containerRef` using the CSS Custom Highlight API
 * (`::highlight(icedr-editor-find)` & `::highlight(icedr-editor-find-active)`)
 * via TreeWalker over text nodes without mutating DOM structure.
 */
export function useTextRangeHighlights(
  containerRef: RefObject<HTMLElement | null>,
  query: string,
  caseSensitive: boolean,
  activeMatchIndex: number,
  contentSignature: string,
) {
  useEffect(() => {
    const globalWithCss = globalThis as unknown as {
      CSS?: CssWithHighlights;
      Highlight?: CssHighlightConstructor;
    };
    const cssObj = globalWithCss.CSS;
    const HighlightCtor = globalWithCss.Highlight;
    const registry = cssObj?.highlights;
    if (!registry || !HighlightCtor) return;
    ensureEditorHighlightStyles();

    registry.delete("icedr-editor-find");
    registry.delete("icedr-editor-find-active");

    const root = containerRef.current;
    if (!root || !query) return;

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textEntries: Array<{ end: number; node: Text; start: number }> = [];
    let fullText = "";
    let current = walker.nextNode();
    while (current) {
      const textNode = current as Text;
      const val = textNode.nodeValue ?? "";
      if (val.length > 0) {
        textEntries.push({
          end: fullText.length + val.length,
          node: textNode,
          start: fullText.length,
        });
        fullText += val;
      }
      current = walker.nextNode();
    }

    if (!fullText) return;
    const haystack = caseSensitive ? fullText : fullText.toLowerCase();
    const needle = caseSensitive ? query : query.toLowerCase();
    if (!needle) return;

    const allRanges: Range[] = [];
    let activeRange: Range | null = null;
    let searchFrom = 0;
    let matchIdx = 0;

    while (searchFrom <= haystack.length - needle.length && allRanges.length < 1000) {
      const hitStart = haystack.indexOf(needle, searchFrom);
      if (hitStart === -1) break;
      const hitEnd = hitStart + needle.length;
      const range = createRangeAcrossTextNodes(textEntries, hitStart, hitEnd);
      if (range) {
        allRanges.push(range);
        if (matchIdx === activeMatchIndex) {
          activeRange = range;
        }
      }
      matchIdx += 1;
      searchFrom = hitEnd;
    }

    if (allRanges.length > 0) {
      const baseHighlight = new HighlightCtor(...allRanges);
      baseHighlight.priority = 0;
      registry.set("icedr-editor-find", baseHighlight);
    }
    if (activeRange) {
      const focusHighlight = new HighlightCtor(activeRange);
      focusHighlight.priority = 1;
      registry.set("icedr-editor-find-active", focusHighlight);
    }

    return () => {
      registry.delete("icedr-editor-find");
      registry.delete("icedr-editor-find-active");
    };
  }, [activeMatchIndex, caseSensitive, containerRef, contentSignature, query]);
}

function createRangeAcrossTextNodes(
  entries: Array<{ end: number; node: Text; start: number }>,
  startOffset: number,
  endOffset: number,
): Range | null {
  let startEntry: { end: number; node: Text; start: number } | undefined;
  let endEntry: { end: number; node: Text; start: number } | undefined;

  for (const entry of entries) {
    if (!startEntry && startOffset >= entry.start && startOffset < entry.end) {
      startEntry = entry;
    }
    if (endOffset > entry.start && endOffset <= entry.end) {
      endEntry = entry;
      break;
    }
  }
  if (!startEntry || !endEntry) return null;

  try {
    const range = new Range();
    range.setStart(startEntry.node, startOffset - startEntry.start);
    range.setEnd(endEntry.node, endOffset - endEntry.start);
    return range;
  } catch {
    return null;
  }
}
