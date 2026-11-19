"use client";

import Link from "@/compat/link";
import type { CSSProperties } from "react";
import type { Locale, Palette } from "@/features/file/model";
import { getLegalDocumentLabelKey, getLegalTextLocale } from "@/features/legal/content";
import { resolvePublicSiteName } from "@/lib/drive-api";
import { useTranslations } from "@/i18n/react";

export function LegalFooter({
  locale,
  palette,
  siteName,
}: {
  locale: Locale;
  palette: Palette;
  siteName: string;
}) {
  const t = useTranslations();
  const language = getLegalTextLocale(locale);
  const resolvedSiteName = resolvePublicSiteName(siteName);
  const hoverColor = palette.primaryText ?? palette.primaryHover;
  const linkStyle: CSSProperties = {
    alignItems: "center",
    borderRadius: "var(--radius-xs)",
    color: palette.subtle,
    display: "inline-flex",
    fontSize: "var(--text-ui-xs)",
    fontWeight: "var(--font-weight-semibold)",
    lineHeight: 1.5,
    minHeight: "28px",
    paddingInline: "2px",
    transition: "color var(--motion-fast) var(--motion-ease)",
  };

  return (
    <footer
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "var(--space-3)",
        minHeight: "54px",
        paddingInline: "var(--space-4)",
        paddingBlock: "var(--space-3)",
        color: palette.subtle,
        borderTopWidth: "1px",
        borderColor: palette.hairline,
        background: "transparent",
        fontSize: "var(--text-ui-xs)",
        flexWrap: "wrap",
      }}
    >
      <span>© 2026 {resolvedSiteName}</span>
      <div
        style={{
          alignItems: "center",
          display: "flex",
          gap: "var(--space-3)",
          flexWrap: "wrap",
          justifyContent: "center",
        }}
      >
        <Link
          href="/terms"
          className="icedr-has-hover"
          style={
            {
              ...linkStyle,
              "--hover-color": hoverColor,
            } as CSSProperties
          }
        >
          {t(getLegalDocumentLabelKey("terms", language))}
        </Link>
        <Link
          href="/privacy"
          className="icedr-has-hover"
          style={
            {
              ...linkStyle,
              "--hover-color": hoverColor,
            } as CSSProperties
          }
        >
          {t(getLegalDocumentLabelKey("privacy", language))}
        </Link>
      </div>
    </footer>
  );
}
