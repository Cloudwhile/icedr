"use client";

import { useId, useState, type CSSProperties } from "react";
import { AppDialogShell } from "./app-dialog-shell";
import { LocalIcon } from "./app-icon";
import { ToolButton } from "./tool-button";
import { useTranslations } from "@/i18n/react";
import type { DriveItem, Palette } from "@/features/file/model";
import type { FileOpenWithApp, FileOpenWithOption } from "@/features/file/open-with";

export type FileOpenWithDialogProps = {
  item: DriveItem | null;
  onClose: () => void;
  onSelect: (value: FileOpenWithApp, remember: boolean) => void;
  open: boolean;
  options: FileOpenWithOption[];
  palette: Palette;
};

export function FileOpenWithDialog({
  item,
  onClose,
  onSelect,
  open,
  options,
  palette,
}: FileOpenWithDialogProps) {
  const t = useTranslations();
  const titleId = useId();
  const [selection, setSelection] = useState<{ itemId: string | null; value: FileOpenWithApp | null }>({
    itemId: null,
    value: null,
  });

  const defaultValue = options[0]?.value ?? null;
  const selectedValue =
    selection.itemId === item?.id && options.some((option) => option.value === selection.value)
      ? selection.value
      : defaultValue;
  const selectedOption = options.find((option) => option.value === selectedValue) ?? options[0];
  const confirmSelection = (remember: boolean) => {
    if (!selectedOption) return;
    onSelect(selectedOption.value, remember);
  };

  return (
    <AppDialogShell
      aria-labelledby={titleId}
      className="icedr-open-with-dialog"
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      open={open}
      palette={palette}
      size="md"
      style={{
        "--open-with-border": palette.hairline,
        "--open-with-focus": palette.focusOutline ?? "var(--ui-focus-outline)",
        "--open-with-hover-bg": palette.surface2,
        "--open-with-muted": palette.subtle,
        "--open-with-selected": palette.selected,
        "--open-with-text": palette.ink,
      } as CSSProperties}
    >
      <div className="icedr-open-with-frame">
        <header className="icedr-open-with-header">
          <div className="icedr-open-with-title">
            <LocalIcon name="visible" size={18} color={palette.primaryText ?? palette.primaryHover} />
            <h2 id={titleId} style={{ fontSize: "inherit", fontWeight: "inherit", margin: 0 }}>{t("preview.openWith")}</h2>
          </div>
          <ToolButton label={t("app.close")} palette={palette} onClick={onClose}>
            <LocalIcon name="cross" size={17} />
          </ToolButton>
        </header>

        <div className="icedr-open-with-file">
          <span className="icedr-truncate">{item?.name ?? "--"}</span>
        </div>

        <div
          className="icedr-open-with-list"
          role="radiogroup"
          aria-label={t("preview.openWith")}
          onKeyDown={(event) => {
            if (!options.length) return;
            const currentIndex = Math.max(
              0,
              options.findIndex((option) => option.value === selectedValue),
            );
            let nextIndex: number | null = null;
            if (event.key === "ArrowDown" || event.key === "ArrowRight") {
              nextIndex = (currentIndex + 1) % options.length;
            } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
              nextIndex = (currentIndex - 1 + options.length) % options.length;
            } else if (event.key === "Home") {
              nextIndex = 0;
            } else if (event.key === "End") {
              nextIndex = options.length - 1;
            }
            if (nextIndex === null) return;
            const nextOption = options[nextIndex];
            if (!nextOption) return;
            event.preventDefault();
            setSelection({ itemId: item?.id ?? null, value: nextOption.value });
            const radios = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
            radios[nextIndex]?.focus({ preventScroll: true });
          }}
        >
          {options.map((option) => (
            <button
              type="button"
              className="icedr-open-with-choice"
              data-selected={selectedValue === option.value ? "true" : undefined}
              key={option.value}
              onClick={() => setSelection({ itemId: item?.id ?? null, value: option.value })}
              role="radio"
              aria-checked={selectedValue === option.value}
              tabIndex={selectedValue === option.value ? 0 : -1}
            >
              <LocalIcon name={option.icon} size={18} />
              <span>{t(option.labelKey)}</span>
              {selectedValue === option.value ? <LocalIcon name="tick" size={16} /> : null}
            </button>
          ))}
        </div>

        <div className="icedr-open-with-actions">
          <button type="button" className="icedr-open-with-action" onClick={() => confirmSelection(false)} disabled={!selectedOption}>
            <LocalIcon name="visible" size={16} />
            <span>{t("preview.openOnce")}</span>
          </button>
          <button type="button" className="icedr-open-with-action" data-primary="true" onClick={() => confirmSelection(true)} disabled={!selectedOption}>
            <LocalIcon name="tick" size={16} />
            <span>{t("preview.openAlways")}</span>
          </button>
        </div>
      </div>
    </AppDialogShell>
  );
}
