"use client";

/* Hierarchy constraint brief (Refactoring UI Workflow B):
 * - Primary: SMTP provider name (weight 600, palette.ink)
 * - Secondary: canonical host/port/TLS summary caption (weight 400, palette.subtle)
 * - Active cue: accent border + soft surface tint + explicit checkmark icon (never color alone)
 * - Spacing: 10px outer grid gap >= internal gap; >= 48px touch target height
 */

import type { CSSProperties, KeyboardEvent } from "react";
import { useRef } from "react";
import {
  MAIL_PROVIDER_PRESET_LIST,
  MAIL_PROVIDER_PRESET_MAP,
} from "@/extensions/mail/mail-provider-catalog";
import type { Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import type { MailProviderPreset } from "@/lib/drive-api-types";
import { LocalIcon } from "./app-icon";
import "./mail-preset-selector.css";

export type MailPresetSelectorProps = {
  disabled?: boolean;
  onSelect: (preset: MailProviderPreset) => void;
  palette: Palette;
  value: MailProviderPreset;
};

export function MailPresetSelector({
  disabled = false,
  onSelect,
  palette,
  value,
}: MailPresetSelectorProps) {
  const t = useTranslations();
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeSpec =
    MAIL_PROVIDER_PRESET_MAP[value] ?? MAIL_PROVIDER_PRESET_MAP.custom;

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const count = MAIL_PROVIDER_PRESET_LIST.length;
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
    const target = MAIL_PROVIDER_PRESET_LIST[nextIndex];
    if (!target) return;
    onSelect(target.id);
    buttonRefs.current[nextIndex]?.focus();
  };

  return (
    <fieldset
      className="icedr-mail-preset-fieldset"
      style={
        {
          "--mail-preset-accent": palette.primary,
          "--mail-preset-accent-text": palette.primaryText ?? palette.primary,
          "--mail-preset-border": palette.controlBorder,
          "--mail-preset-ink": palette.ink,
          "--mail-preset-subtle": palette.subtle,
          "--mail-preset-surface": palette.surface2,
        } as CSSProperties
      }
    >
      <legend className="icedr-mail-preset-legend">
        {t("admin.mailProviderPreset")}
      </legend>
      <div
        aria-label={t("admin.mailProviderPreset")}
        className="icedr-mail-preset-grid"
        role="radiogroup"
      >
        {MAIL_PROVIDER_PRESET_LIST.map((preset, index) => {
          const active = value === preset.id;
          return (
            <button
              aria-checked={active}
              className="icedr-mail-preset-card"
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
              <span className="icedr-mail-preset-copy">
                <span className="icedr-mail-preset-name">
                  {t(preset.labelKey)}
                </span>
                <span className="icedr-mail-preset-caption">
                  {t(preset.captionKey)}
                </span>
              </span>
              <span
                aria-hidden="true"
                className="icedr-mail-preset-check"
                data-active={active ? "true" : undefined}
              >
                {active ? <LocalIcon name="tick" size={13} /> : null}
              </span>
            </button>
          );
        })}
      </div>
      <div className="icedr-mail-preset-hint">{t(activeSpec.hintKey)}</div>
    </fieldset>
  );
}
