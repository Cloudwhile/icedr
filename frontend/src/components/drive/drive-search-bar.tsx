"use client";

/*
 * Constraint brief (Workflow B):
 * - Content ranking: Primary = search query input & matched item names; Secondary = scope & item kind/size/path metadata; Tertiary = result count badge & directional chevron. One primary action = opening the selected search result.
 * - Tokens: --drive-ui-surface, --drive-ui-line, --drive-ui-ink, --drive-ui-muted, --drive-ui-subtle, --radius-md, --z-popover, --space-3 (12px outer popover padding) > 6px inner result gap.
 */

import { Input } from "@heroui/react";
import { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { DriveItemPreview } from "@/components/ui/drive-item-preview";
import { useLocale, useTranslations } from "@/i18n/react";
import { formatFileSize, getItemKind, type DriveItem, type Locale, type Palette } from "@/features/file/model";
import { LocalIcon, ToolButton } from "@/views/drive/drive-primitives";

const buttonTypeAttr: { type?: "button" } = {
  type: "button",
};

export function DriveSearchBox({
  activeScopeLabel,
  loading,
  onOpenResult,
  palette,
  query,
  results,
  resultCount,
  setQuery,
}: {
  activeScopeLabel: string;
  loading: boolean;
  onOpenResult: (item: DriveItem) => void;
  palette: Palette;
  query: string;
  results: DriveItem[];
  resultCount: number;
  setQuery: Dispatch<SetStateAction<string>>;
}) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const [open, setOpen] = useState(false);
  const listId = useId();
  const [activeResultId, setActiveResultId] = useState<string | null>(null);
  const shellRef = useRef<HTMLElement | null>(null);
  const trimmedQuery = query.trim();
  const visibleResults = results.slice(0, 6);

  useEffect(() => {
    if (!open) return;

    const closeOnOutsidePress = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && shellRef.current?.contains(target)) return;
      setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    window.addEventListener("pointerdown", closeOnOutsidePress, true);
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      window.removeEventListener("pointerdown", closeOnOutsidePress, true);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <search
      aria-label={t("search.panelTitle")}
      className="drive-search-shell"
      data-open={open ? "true" : undefined}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
      ref={shellRef}
    >
      <div className="drive-search">
        <LocalIcon name="search" size={17} color={palette.subtle} />
        <Input
          aria-label={t("app.search")}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open && visibleResults.length > 0 ? listId : undefined}
          aria-activedescendant={open && visibleResults.some((item) => item.id === activeResultId) ? `${listId}-${activeResultId}` : undefined}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              const index = visibleResults.findIndex((item) => item.id === activeResultId);
              const next = index < 0
                ? (event.key === "ArrowDown" ? 0 : visibleResults.length - 1)
                : (index + (event.key === "ArrowDown" ? 1 : -1) + visibleResults.length) % visibleResults.length;
              setActiveResultId(visibleResults[next]?.id ?? null);
            } else if (event.key === "Enter" && open) {
              const item = visibleResults.find((result) => result.id === activeResultId);
              if (item) {
                event.preventDefault();
                onOpenResult(item);
                setOpen(false);
              }
            } else if (event.key === "Escape") {
              event.preventDefault();
              setOpen(false);
              setActiveResultId(null);
            }
          }}
          placeholder={t("app.search")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveResultId(null);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          className="drive-search-input icedr-has-placeholder"
          style={{
            "--placeholder-color": palette.subtle,
          } as React.CSSProperties}
          variant="secondary"
        />
        {query ? (
          <ToolButton label={t("app.searchClear")} palette={palette} size="sm" tooltipPlacement="bottom" onClick={() => setQuery("")}>
            <LocalIcon name="cross" size={15} />
          </ToolButton>
        ) : null}
      </div>

      {open ? (
        <div className="drive-search-popover">
          <div className="drive-search-popover-head">
            <span className="drive-search-popover-icon">
              <LocalIcon name="search" size={16} />
            </span>
            <div>
              <span>{t("search.panelTitle")}</span>
              <span className="icedr-truncate">{activeScopeLabel}</span>
            </div>
            <span
              className="drive-search-count"
              data-loading={loading ? "true" : undefined}
              aria-live="polite"
              aria-atomic="true"
            >
              {loading ? t("search.loading") : t("search.resultCount", { count: resultCount })}
            </span>
          </div>
          <div className="drive-search-popover-query">
            <span>{trimmedQuery || activeScopeLabel}</span>
          </div>

          <div className="drive-search-result-panel">
            <div className="drive-search-section-title">
              <span>{trimmedQuery ? t("search.suggestions") : t("search.quickAccess")}</span>
              <span>{loading ? t("search.loading") : t("search.resultCount", { count: resultCount })}</span>
            </div>
            <div className="drive-search-result-list" id={listId} role={visibleResults.length > 0 ? "listbox" : undefined} aria-label={visibleResults.length > 0 ? t("search.suggestions") : undefined}>
              {visibleResults.length > 0 ? visibleResults.map((item) => (
                <button
                  {...buttonTypeAttr}
                  aria-label={`${t("actions.open")} ${item.name}`}
                  role="option"
                  id={`${listId}-${item.id}`}
                  aria-selected={activeResultId === item.id}
                  tabIndex={-1}
                  onPointerMove={() => setActiveResultId(item.id)}
                  className="drive-search-result-row"
                  key={item.id}
                  onClick={() => {
                    onOpenResult(item);
                    setOpen(false);
                  }}
                >
                  <DriveItemPreview className="drive-search-result-preview" iconSize={24} item={item} palette={palette} />
                  <span className="drive-search-result-copy">
                    <span className="icedr-truncate">{item.name}</span>
                    <span className="icedr-truncate">{formatSearchResultMeta(item, locale, t)}</span>
                  </span>
                  <LocalIcon name="arrow_right" size={13} />
                </button>
              )) : (
                <div className="drive-search-empty-row">
                  <LocalIcon name="search" size={16} color={palette.subtle} />
                  <span>{trimmedQuery ? t("search.noResults") : t("search.quickAccessEmpty")}</span>
                </div>
              )}
            </div>
            {resultCount > visibleResults.length ? (
              <ToolButton showLabel label={t("search.viewAll", { count: resultCount })} palette={palette} onClick={() => {
                setOpen(false);
                (document.querySelector<HTMLElement>("[data-drive-item-id]") ?? document.querySelector<HTMLElement>(".drive-files-module"))?.focus();
              }}>
                <LocalIcon name="arrow_right" size={17} />
              </ToolButton>
            ) : null}
          </div>
        </div>
      ) : null}
    </search>
  );
}

function formatSearchResultMeta(item: DriveItem, locale: Locale, t: ReturnType<typeof useTranslations>) {
  const kindLabel = t(`files.kind.${getItemKind(item)}`);
  const sizeLabel = item.sizeBytes ? formatFileSize(item.sizeBytes, locale) : "";
  const pathLabel = item.searchPath || item.originalPath || "";
  return [kindLabel, sizeLabel, pathLabel].filter(Boolean).join(" / ");
}
