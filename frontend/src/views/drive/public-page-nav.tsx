"use client";

import type { CSSProperties } from "react";
import Link from "@/compat/link";
import { useRouter } from "@/compat/navigation";
import { AppImage } from "@/components/ui/app-image";
import { LocaleToggle } from "@/components/ui/locale-toggle";
import { useTranslations } from "@/i18n/react";
import { resolvePublicSiteName } from "@/lib/drive-api";
import { getStoredAuthToken } from "@/lib/drive-api-client";
import { LocalIcon } from "./drive-primitives";
import { ThemeActions, type DriveShellState } from "./drive-shell";

type PublicPageNavProps = Pick<
  DriveShellState,
  "palette" | "setThemeMode" | "siteSettings" | "themeMode"
>;

export function PublicPageNav({
  palette,
  setThemeMode,
  siteSettings,
  themeMode,
}: PublicPageNavProps) {
  const t = useTranslations();
  const router = useRouter();
  const siteName = resolvePublicSiteName(siteSettings.siteName);
  const hasCustomLogo = Boolean(siteSettings.authLogoDataUrl);
  const logoSrc = siteSettings.authLogoDataUrl || "/logo.png";
  const hasSession = Boolean(getStoredAuthToken());

  return (
    <header
      style={{
        display: "flex",
        alignItems: "center",
        minHeight: "56px",
        flexShrink: 0,
        borderBottomWidth: "1px",
        borderColor: palette.hairline,
        background: "transparent",
      }}
    >
      <div
        className="icedr-r-padding-inline"
        style={
          {
            alignItems: "center",
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            gap: "var(--space-2) var(--space-4)",
            width: "100%",
            boxSizing: "border-box",
            paddingBlock: "var(--space-2)",
            "--r-padding-inline-base": "var(--space-4)",
            "--r-padding-inline-md": "var(--space-5)",
            "--r-padding-inline-xl": "var(--space-6)",
          } as CSSProperties
        }
      >
        <Link
          href="/"
          aria-label={siteName}
          className="icedr-has-hover icedr-has-active"
          style={
            {
              alignItems: "center",
              display: "inline-flex",
              gap: "10px",
              minWidth: "0px",
              maxWidth: "100%",
              borderRadius: "var(--radius-md)",
              textDecoration: "none",
              transition:
                "color var(--motion-fast) var(--motion-ease), transform var(--motion-fast) var(--motion-ease)",
              "--hover-color": palette.ink,
              "--active-transform": "scale(0.98)",
            } as CSSProperties
          }
        >
          <span
            style={{
              alignItems: "center",
              borderRadius: hasCustomLogo ? "var(--radius-sm)" : undefined,
              boxShadow: hasCustomLogo
                ? `inset 0 0 0 1px color-mix(in srgb, ${palette.ink} 12%, transparent)`
                : undefined,
              display: "inline-flex",
              flexShrink: 0,
              height: "34px",
              justifyContent: "center",
              overflow: "hidden",
              position: "relative",
              width: "34px",
            }}
          >
            <AppImage
              src={logoSrc}
              alt=""
              priority
              style={{
                width: "34px",
                height: "34px",
                objectFit: "contain",
                flexShrink: 0,
              }}
            />
            {hasCustomLogo ? (
              <span
                aria-hidden="true"
                style={{
                  borderRadius: "inherit",
                  boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${palette.ink} 12%, transparent)`,
                  inset: 0,
                  pointerEvents: "none",
                  position: "absolute",
                }}
              />
            ) : null}
          </span>
          <span
            className="icedr-truncate"
            style={{
              color: palette.ink,
              fontSize: "var(--text-ui-base)",
              fontWeight: "var(--font-weight-semibold)",
              lineHeight: 1.5,
            }}
          >
            {siteName}
          </span>
        </Link>

        <div
          style={{
            alignItems: "center",
            display: "flex",
            flexWrap: "wrap",
            gap: "var(--space-2)",
            marginInlineStart: "auto",
          }}
        >
          <Link
            href="/"
            onClick={(event) => {
              if (!hasSession && typeof window !== "undefined" && window.history.length > 1) {
                event.preventDefault();
                router.back();
              }
            }}
            className="icedr-has-hover icedr-has-active"
            style={
              {
                alignItems: "center",
                border: `1px solid ${palette.hairline}`,
                borderRadius: "var(--radius-md)",
                color: palette.muted,
                display: "inline-flex",
                fontSize: "var(--text-ui-xs)",
                fontWeight: "var(--font-weight-semibold)",
                gap: "6px",
                lineHeight: 1.4,
                minHeight: "36px",
                paddingInline: "var(--space-3)",
                textDecoration: "none",
                transition:
                  "background-color var(--motion-fast) var(--motion-ease), border-color var(--motion-fast) var(--motion-ease), color var(--motion-fast) var(--motion-ease), transform var(--motion-fast) var(--motion-ease)",
                "--hover-bg": palette.surface2,
                "--hover-border-color": palette.hairlineStrong,
                "--hover-color": palette.ink,
                "--active-bg": palette.surface3,
                "--active-transform": "scale(0.98)",
              } as CSSProperties
            }
          >
            <LocalIcon name="arrow_left" size={15} />
            <span>{hasSession ? t("app.backToWorkspace") : t("notFound.goBack")}</span>
          </Link>
          <LocaleToggle palette={palette} />
          <ThemeActions
            palette={palette}
            setThemeMode={setThemeMode}
            themeMode={themeMode}
          />
        </div>
      </div>
    </header>
  );
}
