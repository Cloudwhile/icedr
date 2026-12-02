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
import { useTranslations } from "@/i18n/react";
import { LocalizedDriveShell, type DriveShellState } from "./drive-shell";
import { LegalFooter } from "./legal-footer";
import { LocalIcon } from "./drive-primitives";
import { PublicPageNav } from "./public-page-nav";

const orderedLegalLocales: LegalTextLocale[] = ["zh", "en"];

export function LegalPageRoute({
  documentKey,
}: {
  documentKey: LegalDocumentKey;
}) {
  return (
    <LocalizedDriveShell>
      {shellState => <LegalPage {...shellState} documentKey={documentKey} />}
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
              maxWidth: "1120px",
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
              gap: "28px",
            }}
          >
            <header
              style={{
                borderBottomWidth: "1px",
                borderColor: palette.hairline,
                paddingBottom: "var(--space-6)",
              }}
            >
              <div
                style={{
                  alignItems: "center",
                  display: "flex",
                  gap: "var(--space-2)",
                  color: palette.primaryText ?? palette.primaryHover,
                  marginBottom: "var(--space-3)",
                }}
              >
                <LocalIcon
                  name={documentKey === "terms" ? "document" : "lock_keyhole"}
                  size={18}
                />
                <span
                  style={{
                    fontSize: "var(--text-ui-xs)",
                    fontWeight: "var(--font-weight-bold)",
                    letterSpacing: "var(--tracking-caps)",
                    textTransform: "uppercase",
                  }}
                >
                  {t("legal.sectionLabel")}
                </span>
              </div>
              <h1
                style={{
                  fontSize: "var(--text-ui-2xl)",
                  fontWeight: "var(--font-weight-bold)",
                  lineHeight: "var(--text-ui-2xl-line-height)",
                  letterSpacing: "0px",
                  margin: 0,
                  maxWidth: "65ch",
                }}
              >
                {t(getLegalDocumentTitleKey(documentKey, primaryLanguage))}
              </h1>
              <p
                style={{
                  margin: "12px 0 0",
                  color: palette.subtle,
                  maxWidth: "65ch",
                  lineHeight: 1.7,
                }}
              >
                {t(getLegalDocumentSubtitleKey(documentKey, primaryLanguage))}
              </p>
            </header>

            <LegalDocumentColumns documentKey={documentKey} palette={palette} />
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

export function LegalDocumentColumns({
  documentKey,
  palette,
}: {
  documentKey: LegalDocumentKey;
  palette: Palette;
}) {
  const document = getLegalDocument(documentKey);
  const t = useTranslations();
  const readLegalMessage = (language: LegalTextLocale, key: string) =>
    translateLocaleMessage(language, key);

  return (
    <div
      className="icedr-r-grid-template-columns icedr-r-gap"
      style={
        {
          display: "grid",
          "--r-grid-template-columns-base": "1fr",
          "--r-grid-template-columns-lg": "1fr 1fr",
          "--r-gap-base": "var(--space-6)",
          "--r-gap-lg": "var(--space-8)",
          alignItems: "start",
        } as CSSProperties
      }
    >
      {orderedLegalLocales.map(language => (
        <article
          key={language}
          lang={language === "zh" ? "zh-CN" : "en"}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-5)",
            minWidth: "0px",
          }}
        >
          <div>
            <span
              style={{
                color: palette.subtle,
                display: "block",
                fontSize: "var(--text-ui-xs)",
                fontWeight: "var(--font-weight-bold)",
                letterSpacing: "var(--tracking-caps)",
                textTransform: "uppercase",
              }}
            >
              {t(`legal.language.${language}`)}
            </span>
            <h2
              style={{
                margin: "4px 0 0",
                // Preserve the legal document heading's existing line breaks.
                fontSize: "calc(var(--text-ui-xl) - 2px)",
                fontWeight: "var(--font-weight-bold)",
                lineHeight: 1.4,
                maxWidth: "65ch",
              }}
            >
              {readLegalMessage(
                language,
                getLegalDocumentTitleKey(documentKey, language),
              )}
            </h2>
            <p
              style={{
                margin: "8px 0 0",
                color: palette.subtle,
                fontSize: "var(--text-ui-sm)",
                lineHeight: 1.5,
                maxWidth: "65ch",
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
              const key = getLegalDocumentIntroKey(
                documentKey,
                language,
                index,
              );
              return (
                <p key={key} style={{ margin: 0, maxWidth: "65ch" }}>
                  {readLegalMessage(language, key)}
                </p>
              );
            })}
          </div>

          {document.sections.map(section => (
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
                  fontSize: "var(--text-ui-md)",
                  fontWeight: "var(--font-weight-bold)",
                  lineHeight: 1.45,
                  maxWidth: "65ch",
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
                  marginTop: "var(--space-3)",
                  color: palette.subtle,
                  lineHeight: 1.75,
                }}
              >
                {Array.from({ length: section.bodyCount }).map(
                  (_, bodyIndex) => {
                    const key = getLegalDocumentSectionBodyKey(
                      documentKey,
                      language,
                      section.index,
                      bodyIndex,
                    );
                    return (
                      <p key={key} style={{ margin: 0, maxWidth: "65ch" }}>
                        {readLegalMessage(language, key)}
                      </p>
                    );
                  },
                )}
              </div>
            </section>
          ))}
        </article>
      ))}
    </div>
  );
}

