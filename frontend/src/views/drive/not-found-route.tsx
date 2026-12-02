"use client";

import type { CSSProperties } from "react";
import { useRouter } from "@/compat/navigation";
import { ActionButton } from "@/components/ui/action-button";
import { useTranslations } from "@/i18n/react";
import { LocalIcon } from "./drive-primitives";
import { LegalFooter } from "./legal-footer";
import { LocalizedDriveShell, type DriveShellState } from "./drive-shell";
import { PublicPageNav } from "./public-page-nav";

/* Hierarchy constraint brief:
 * - Primary: 404 display heading + page-not-found title
 * - Secondary: concise recovery explanation capped at 52ch
 * - Actions: single primary CTA (openHome), two quiet surface secondaries (goBack, reload)
 */
export function NotFoundRoute() {
  return (
    <LocalizedDriveShell>
      {state => <NotFoundContent {...state} />}
    </LocalizedDriveShell>
  );
}

function NotFoundContent({
  locale,
  palette,
  setThemeMode,
  siteSettings,
  themeMode,
}: DriveShellState) {
  const t = useTranslations();
  const router = useRouter();
  const goBack = () => {
    if (window.history.length > 1) {
      router.back();
      return;
    }
    router.push("/");
  };

  return (
    <div
      style={{
        display: "flex",
        minHeight: "100dvh",
        flexDirection: "column",
        overflowX: "clip",
        background: "transparent",
        color: palette.ink,
      }}
    >
      <a className="icedr-skip-link" href="#main-content">
        {t("app.skipToMain")}
      </a>
      <PublicPageNav
        palette={palette}
        setThemeMode={setThemeMode}
        siteSettings={siteSettings}
        themeMode={themeMode}
      />

      <main
        id="main-content"
        tabIndex={-1}
        className="icedr-r-padding-inline icedr-r-padding-block"
        style={
          {
            display: "flex",
            flex: "1 1 auto",
            minHeight: "0px",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            "--r-padding-inline-base": "var(--space-5)",
            "--r-padding-inline-md": "var(--space-8)",
            "--r-padding-inline-xl": "var(--space-12)",
            "--r-padding-block-base": "var(--space-8)",
            "--r-padding-block-md": "var(--space-10)",
          } as CSSProperties
        }
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-5)",
            alignItems: "center",
            maxWidth: "36rem",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-2)",
              alignItems: "center",
            }}
          >
            <h1
              className="icedr-r-font-size"
              style={
                {
                  color: palette.ink,
                  "--r-font-size-base": "3.25rem",
                  "--r-font-size-md": "4.25rem",
                  fontWeight: "var(--font-weight-bold)",
                  lineHeight: 1,
                  letterSpacing: "-0.03em",
                  margin: 0,
                } as CSSProperties
              }
            >
              404
            </h1>
            <h2
              style={{
                color: palette.ink,
                fontSize: "var(--text-ui-lg)",
                fontWeight: "var(--font-weight-semibold)",
                lineHeight: "var(--text-ui-lg-line-height)",
                margin: 0,
              }}
            >
              {t("notFound.title")}
            </h2>
          </div>

          <p
            style={{
              color: palette.muted,
              fontSize: "var(--text-ui-base)",
              lineHeight: 1.65,
              maxWidth: "52ch",
              margin: 0,
            }}
          >
            {t("notFound.description")}
          </p>

          <div
            style={{
              display: "flex",
              gap: "var(--space-3)",
              alignItems: "center",
              justifyContent: "center",
              flexWrap: "wrap",
              marginTop: "var(--space-1)",
            }}
          >
            <ActionButton
              icon={<LocalIcon name="house" size={16} />}
              onClick={() => router.push("/")}
              palette={palette}
              tone="primary"
            >
              {t("notFound.openHome")}
            </ActionButton>
            <ActionButton
              icon={<LocalIcon name="arrow_left" size={16} />}
              onClick={goBack}
              palette={palette}
              tone="surface"
            >
              {t("notFound.goBack")}
            </ActionButton>
            <ActionButton
              icon={<LocalIcon name="refresh" size={16} />}
              onClick={() => window.location.reload()}
              palette={palette}
              tone="surface"
            >
              {t("notFound.reload")}
            </ActionButton>
          </div>
        </div>
      </main>

      <LegalFooter
        locale={locale}
        palette={palette}
        siteName={siteSettings.siteName}
      />
    </div>
  );
}


