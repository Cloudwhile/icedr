"use client";

/*
 * Constraint brief (Workflow B):
 * - Content ranking: Primary = active filter selects; Secondary = field labels & panel title; Tertiary = reset filters & close icon actions.
 * - Actions: Close (icon-only ×) dismisses popover without wiping filters; Reset filters (labeled surface action) clears active filter values distinctly.
 * - Tokens: --drive-ui-surface, --drive-ui-line, --drive-ui-ink, --drive-ui-muted, --radius-md, --z-popover, --ui-shadow-popover.
 */

import { useEffect, useRef } from "react";
import { AppSelect } from "@/components/ui/app-select";
import type { Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import { LocalIcon, ToolButton } from "@/views/drive/drive-primitives";
import {
  hasActiveDriveSearchFilters,
  type DriveSearchFilters,
  type SearchSharedFilter,
  type SearchSizeFilter,
  type SearchStateFilter,
  type SearchTypeFilter,
  type SearchUpdatedFilter,
} from "@/views/drive/drive-search-model";

export function DriveFilterPanel({
  filters,
  id,
  onChange,
  onClear,
  onClose,
  palette,
}: {
  filters: DriveSearchFilters;
  id?: string;
  onChange: (filters: DriveSearchFilters) => void;
  onClear: () => void;
  onClose?: () => void;
  palette: Palette;
}) {
  const t = useTranslations();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const hasActiveFilters = hasActiveDriveSearchFilters(filters);
  const closePanel = onClose ?? onClear;

  useEffect(() => {
    const closeOnOutsidePress = (event: PointerEvent) => {
      const target =
        event.target instanceof Element
          ? event.target
          : event.target instanceof Node
            ? event.target.parentElement
            : null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (target.closest("[data-drive-filter-toggle]")) return;
      closePanel();
    };

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      closePanel();
      const visibleToggle = Array.from(
        document.querySelectorAll<HTMLElement>("[data-drive-filter-toggle]"),
      ).find((button) => button.offsetParent !== null)
        ?? document.querySelector<HTMLElement>("[data-drive-filter-toggle]");
      visibleToggle?.focus({ preventScroll: true });
    };

    window.addEventListener("pointerdown", closeOnOutsidePress, true);
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      window.removeEventListener("pointerdown", closeOnOutsidePress, true);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [closePanel]);

  const update = <Key extends keyof DriveSearchFilters>(key: Key, value: DriveSearchFilters[Key]) => {
    onChange({ ...filters, [key]: value });
  };

  return (
    <div className="drive-filter-panel-wrap" id={id}>
      <div
        aria-label={t("app.filter")}
        className="drive-filter-panel"
        ref={panelRef}
        role="region"
      >
        <div className="drive-filter-panel-head">
          <span>
            <LocalIcon name="filter" size={15} />
            {t("app.filter")}
          </span>
          <div className="drive-filter-panel-actions">
            <ToolButton
              disabled={!hasActiveFilters}
              label={t("audit.resetFilters")}
              onClick={onClear}
              palette={palette}
              showLabel
              size="sm"
              visual="surface"
            >
              <LocalIcon name="undo" size={14} />
            </ToolButton>
            <ToolButton
              label={t("app.close")}
              onClick={closePanel}
              palette={palette}
              size="sm"
            >
              <LocalIcon name="cross" size={15} />
            </ToolButton>
          </div>
        </div>
        <div className="drive-filter-grid">
          <DriveFilterField label={t("filters.type")}>
            <AppSelect
              palette={palette}
              value={filters.type}
              onChange={(event) => update("type", event.target.value as SearchTypeFilter)}
              options={[
                { label: t("filters.allTypes"), value: "all" },
                { label: t("files.kind.folder"), value: "folder" },
                { label: t("files.kind.doc"), value: "doc" },
                { label: t("files.kind.sheet"), value: "sheet" },
                { label: t("files.kind.image"), value: "image" },
                { label: t("files.kind.video"), value: "video" },
                { label: t("files.kind.archive"), value: "archive" },
                { label: t("filters.other"), value: "other" },
              ]}
            />
          </DriveFilterField>
          <DriveFilterField label={t("filters.state")}>
            <AppSelect
              palette={palette}
              value={filters.state}
              onChange={(event) => update("state", event.target.value as SearchStateFilter)}
              options={[
                { label: t("filters.currentView"), value: "context" },
                { label: t("filters.activeFiles"), value: "active" },
                { label: t("filters.trashFiles"), value: "archived" },
                { label: t("filters.allStates"), value: "all" },
              ]}
            />
          </DriveFilterField>
          <DriveFilterField label={t("files.shared")}>
            <AppSelect
              palette={palette}
              value={filters.shared}
              onChange={(event) => update("shared", event.target.value as SearchSharedFilter)}
              options={[
                { label: t("filters.allShares"), value: "all" },
                { label: t("filters.sharedOnly"), value: "shared" },
                { label: t("filters.unsharedOnly"), value: "unshared" },
              ]}
            />
          </DriveFilterField>
          <DriveFilterField label={t("files.size")}>
            <AppSelect
              palette={palette}
              value={filters.size}
              onChange={(event) => update("size", event.target.value as SearchSizeFilter)}
              options={[
                { label: t("filters.anySize"), value: "all" },
                { label: t("filters.sizeSmall"), value: "small" },
                { label: t("filters.sizeMedium"), value: "medium" },
                { label: t("filters.sizeLarge"), value: "large" },
              ]}
            />
          </DriveFilterField>
          <DriveFilterField label={t("filters.updated")}>
            <AppSelect
              palette={palette}
              value={filters.updated}
              onChange={(event) => update("updated", event.target.value as SearchUpdatedFilter)}
              options={[
                { label: t("filters.anyTime"), value: "all" },
                { label: t("filters.last7Days"), value: "7d" },
                { label: t("filters.last30Days"), value: "30d" },
                { label: t("filters.last90Days"), value: "90d" },
              ]}
            />
          </DriveFilterField>
          <DriveFilterField label={t("filters.created")}>
            <AppSelect
              palette={palette}
              value={filters.created}
              onChange={(event) => update("created", event.target.value as SearchUpdatedFilter)}
              options={[
                { label: t("filters.anyTime"), value: "all" },
                { label: t("filters.last7Days"), value: "7d" },
                { label: t("filters.last30Days"), value: "30d" },
                { label: t("filters.last90Days"), value: "90d" },
              ]}
            />
          </DriveFilterField>
        </div>
      </div>
    </div>
  );
}

function DriveFilterField({
  children,
  label,
}: {
  children: React.ReactNode;
  label: string;
}) {
  return (
    <label className="drive-filter-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
