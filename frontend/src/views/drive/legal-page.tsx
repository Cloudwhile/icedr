"use client";

import type { CSSProperties } from "react";
import type { Palette } from "@/features/file/model";
import {
  getLegalDocument,
  getLegalDocumentEffectiveDateKey,
  getLegalDocumentIntroKey,
  getLegalDocumentSectionBodyKey,
  getLegalDocumentSectionTitleKey,
  getLegalDocumentSubtitleKey,
  getLegalDocumentTitleKey,
  getLegalTextLocale,
  type LegalDocumentKey,
  type LegalTextLocale,
} from "@/features/legal/content";
import { translateLocaleMessage } from "@/i18n/messages";
import { useLocale, useTranslations } from "@/i18n/react";
import { LocalizedDriveShell, type DriveShellState } from "./drive-shell";
import { LegalFooter } from "./legal-footer";
import { PublicPageNav } from "./public-page-nav";

export function LegalPageRoute({
  documentKey,
}: {
  documentKey: LegalDocumentKey;
}) {
  return (
    <LocalizedDriveShell>
      {(shellState) => <LegalPage {...shellState} documentKey={documentKey} />}
    </LocalizedDriveShell>
  );
}

function LegalPage({
  documentKey,
  locale,
  palette,
  setThemeMode,
  siteSettings,
  themeMode,
}: {
  documentKey: LegalDocumentKey;
} & DriveShellState) {
  const t = useTranslations();
  const primaryLanguage = getLegalTextLocale(locale);

  return (
    <div
      style={{
        display: "flex",
        minHeight: "100dvh",
        flexDirection: "column",
        overflowX: "clip",
        background: "transparent",
        color: palette.ink,
        fontSize: "var(--text-ui-base)",
        letterSpacing: "0px",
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
        style={{
          flex: "1 1 auto",
          minHeight: "0px",
        }}
      >
        <div
          className="icedr-r-padding-inline icedr-r-padding-block"
          style={
            {
              width: "100%",
              maxWidth: "720px",
              marginInline: "auto",
              boxSizing: "border-box",
              "--r-padding-inline-base": "var(--space-4)",
              "--r-padding-inline-md": "28px",
              "--r-padding-inline-xl": "var(--space-8)",
              "--r-padding-block-base": "var(--space-6)",
              "--r-padding-block-md": "36px",
            } as CSSProperties
          }
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "24px",
            }}
          >
            <header
              style={{
                borderBottomWidth: "1px",
                borderColor: palette.hairline,
                paddingBottom: "var(--space-5)",
              }}
            >
              <h1
                style={{
                  fontSize: "var(--text-ui-2xl)",
                  fontWeight: "var(--font-weight-bold)",
                  lineHeight: "var(--text-ui-2xl-line-height)",
                  letterSpacing: "0px",
                  margin: 0,
                }}
              >
                {t(getLegalDocumentTitleKey(documentKey, primaryLanguage))}
              </h1>
              <p
                style={{
                  margin: "10px 0 0",
                  color: palette.subtle,
                  lineHeight: 1.65,
                }}
              >
                {t(getLegalDocumentSubtitleKey(documentKey, primaryLanguage))}
              </p>
            </header>

            <LegalDocumentArticle
              documentKey={documentKey}
              language={primaryLanguage}
              palette={palette}
              showHeader={false}
            />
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

export function LegalDocumentArticle({
  documentKey,
  language: explicitLanguage,
  palette,
  showHeader = true,
}: {
  documentKey: LegalDocumentKey;
  language?: LegalTextLocale;
  palette: Palette;
  showHeader?: boolean;
}) {
  const activeLocale = useLocale();
  const language = explicitLanguage ?? getLegalTextLocale(activeLocale);
  const document = getLegalDocument(documentKey);
  const t = useTranslations();
  const readLegalMessage = (targetLang: LegalTextLocale, key: string) =>
    translateLocaleMessage(targetLang, key);

  return (
    <article
      lang={language === "zh" ? "zh-CN" : "en"}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
        maxWidth: "68ch",
        minWidth: "0px",
        width: "100%",
      }}
    >
      <div>
        {showHeader ? (
          <h2
            style={{
              margin: 0,
              fontSize: "var(--text-ui-lg)",
              fontWeight: "var(--font-weight-bold)",
              lineHeight: 1.4,
              color: palette.ink,
            }}
          >
            {readLegalMessage(
              language,
              getLegalDocumentTitleKey(documentKey, language),
            )}
          </h2>
        ) : null}
        <p
          style={{
            margin: showHeader ? "6px 0 0" : 0,
            color: palette.subtle,
            fontSize: "var(--text-ui-xs)",
            lineHeight: 1.5,
          }}
        >
          {t(`legal.effectiveDate.${language}`)}:{" "}
          {readLegalMessage(
            language,
            getLegalDocumentEffectiveDateKey(documentKey, language),
          )}
        </p>
      </div>

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-3)",
          color: palette.ink,
          lineHeight: 1.75,
        }}
      >
        {Array.from({ length: document.introCount }).map((_, index) => {
          const key = getLegalDocumentIntroKey(documentKey, language, index);
          return (
            <p key={key} style={{ margin: 0 }}>
              {readLegalMessage(language, key)}
            </p>
          );
        })}
      </div>

      {document.sections.map((section) => (
        <section
          key={section.index}
          style={{
            borderTopWidth: "1px",
            borderColor: palette.hairline,
            paddingTop: "var(--space-4)",
          }}
        >
          <h3
            style={{
              margin: 0,
              fontSize: "var(--text-ui-base)",
              fontWeight: "var(--font-weight-semibold)",
              lineHeight: 1.5,
              color: palette.ink,
            }}
          >
            {readLegalMessage(
              language,
              getLegalDocumentSectionTitleKey(
                documentKey,
                language,
                section.index,
              ),
            )}
          </h3>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
              marginTop: "var(--space-2)",
              color: palette.muted,
              lineHeight: 1.75,
            }}
          >
            {Array.from({ length: section.bodyCount }).map((_, bodyIndex) => {
              const key = getLegalDocumentSectionBodyKey(
                documentKey,
                language,
                section.index,
                bodyIndex,
              );
              return (
                <p key={key} style={{ margin: 0 }}>
                  {readLegalMessage(language, key)}
                </p>
              );
            })}
          </div>
        </section>
      ))}
    </article>
  );
}

export function LegalDocumentColumns({
  documentKey,
  palette,
}: {
  documentKey: LegalDocumentKey;
  palette: Palette;
}) {
  return <LegalDocumentArticle documentKey={documentKey} palette={palette} />;
}
