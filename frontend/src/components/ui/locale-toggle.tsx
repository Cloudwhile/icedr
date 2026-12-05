"use client";

import type { Palette } from "@/features/file/model";
import { useLocale, useTranslations } from "@/i18n/react";
import { persistLocale } from "@/views/drive/drive-shell";

export function LocaleToggle({ palette }: { palette: Palette }) {
  const t = useTranslations();
  const locale = useLocale();
  const isZh = locale.toLowerCase().startsWith("zh");

  return (
    <div
      role="group"
      aria-label={t("app.language")}
      style={{
        alignItems: "center",
        background: palette.surface2,
        border: `1px solid ${palette.hairline}`,
        borderRadius: "var(--radius-md)",
        display: "inline-flex",
        gap: "2px",
        padding: "2px",
      }}
    >
      {(
        [
          { active: isZh, code: "zh", label: "中文" },
          { active: !isZh, code: "en", label: "EN" },
        ] as const
      ).map((option) => (
        <button
          key={option.code}
          type="button"
          aria-pressed={option.active}
          onClick={() => persistLocale(option.code)}
          style={{
            background: option.active ? palette.surface1 : "transparent",
            border: 0,
            borderRadius: "var(--radius-sm)",
            boxShadow: option.active ? palette.shadowButton : "none",
            color: option.active ? palette.ink : palette.subtle,
            cursor: "pointer",
            fontSize: "var(--text-ui-xs)",
            fontWeight: option.active
              ? "var(--font-weight-semibold)"
              : "var(--font-weight-medium)",
            lineHeight: 1.2,
            minHeight: "30px",
            minWidth: "34px",
            paddingInline: "9px",
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
