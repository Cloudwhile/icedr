"use client";

/* Hierarchy constraint brief (Refactoring UI Workflow B):
 * - Primary: S3 provider logo (StorageProviderMark) + provider name (weight 600, --ui-text-primary)
 * - Secondary: canonical endpoint pattern caption (weight 400, --ui-text-secondary)
 * - Active cue: accent border + soft surface tint + explicit checkmark icon (never color alone)
 * - Spacing: 12px outer grid gap > 10px internal icon-to-text gap; >= 48px touch target height
 */

import type { CSSProperties, KeyboardEvent } from "react";
import { useRef } from "react";
import { STORAGE_PROVIDER_PRESET_LIST } from "@/extensions/storage/provider-catalog";
import type { Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import type { StorageProviderPreset } from "@/lib/drive-api-types";
import { LocalIcon } from "./app-icon";
import { StorageProviderMark } from "./storage-provider-mark";
import "./storage-preset-selector.css";

export type StoragePresetSelectorProps = {
  disabled?: boolean;
  onSelect: (preset: StorageProviderPreset) => void;
  palette: Palette;
  value: StorageProviderPreset;
};

export function StoragePresetSelector({
  disabled = false,
  onSelect,
  palette,
  value,
}: StoragePresetSelectorProps) {
  const t = useTranslations();
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const count = STORAGE_PROVIDER_PRESET_LIST.length;
    let nextIndex = -1;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % count;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + count) % count;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = count - 1;
    }
    if (nextIndex < 0) return;
    event.preventDefault();
    const target = STORAGE_PROVIDER_PRESET_LIST[nextIndex];
    if (!target) return;
    onSelect(target.id);
    buttonRefs.current[nextIndex]?.focus();
  };

  return (
    <fieldset
      className="icedr-storage-preset-fieldset"
      style={
        {
          "--storage-preset-accent": palette.primary,
          "--storage-preset-accent-text": palette.primaryText ?? palette.primary,
          "--storage-preset-border": palette.controlBorder,
          "--storage-preset-ink": palette.ink,
          "--storage-preset-subtle": palette.subtle,
          "--storage-preset-surface": palette.surface2,
        } as CSSProperties
      }
    >
      <legend className="icedr-storage-preset-legend">
        {t("admin.s3ProviderPreset")}
      </legend>
      <div
        aria-label={t("admin.s3ProviderPreset")}
        className="icedr-storage-preset-grid"
        role="radiogroup"
      >
        {STORAGE_PROVIDER_PRESET_LIST.map((preset, index) => {
          const active = value === preset.id;
          return (
            <button
              aria-checked={active}
              className="icedr-storage-preset-card"
              data-active={active ? "true" : undefined}
              data-preset={preset.id}
              disabled={disabled}
              key={preset.id}
              onClick={() => onSelect(preset.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              ref={(node) => {
                buttonRefs.current[index] = node;
              }}
              role="radio"
              tabIndex={active ? 0 : -1}
              type="button"
            >
              <StorageProviderMark provider={preset.id} size="md" />
              <span className="icedr-storage-preset-copy">
                <span className="icedr-storage-preset-name">
                  {t(preset.labelKey)}
                </span>
                <span className="icedr-storage-preset-caption">
                  {t(preset.captionKey)}
                </span>
              </span>
              <span
                aria-hidden="true"
                className="icedr-storage-preset-check"
                data-active={active ? "true" : undefined}
              >
                {active ? <LocalIcon name="tick" size={14} /> : null}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
