"use client";

import {
  AppDialogBody,
  AppDialogFooter,
  AppDialogHeader,
  AppDialogHeaderBadge,
  AppDialogShell,
  AppDialogTitle,
} from "@/components/ui/app-dialog-shell";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Locale, Palette } from "@/features/file/model";
import {
  getLegalDocumentLabelKey,
  getLegalTextLocale,
  type LegalDocumentKey,
} from "@/features/legal/content";
import { useTranslations } from "@/i18n/react";
import { ProgressMeter } from "@/components/ui/progress-meter";
import { AuthPrimaryButton } from "./auth-form-primitives";
import { LocalIcon, ToolButton } from "./drive-primitives";
import { persistLocale } from "./drive-shell";
import { LegalDocumentArticle } from "./legal-page";
import "./styles/legal-consent.css";

const legalPages: LegalDocumentKey[] = ["terms", "privacy"];

export function LegalConsentDialog({
  busy = false,
  dismissable = true,
  locale,
  onAccept,
  onClose,
  open,
  palette,
}: {
  busy?: boolean;
  dismissable?: boolean;
  locale: Locale;
  onAccept: () => void;
  onClose: () => void;
  open: boolean;
  palette: Palette;
}) {
  const [pageIndex, setPageIndex] = useState(0);
  const [readState, setReadState] = useState<Record<LegalDocumentKey, boolean>>(
    {
      privacy: false,
      terms: false,
    },
  );
  const headingId = useId();
  const t = useTranslations();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const activePage = legalPages[pageIndex];
  const allRead = readState.terms && readState.privacy;
  const completedPages = legalPages.filter((page) => readState[page]).length;
  const completionValue = (completedPages / legalPages.length) * 100;
  const legalLanguage = getLegalTextLocale(locale);
  const activePageLabel = t(getLegalDocumentLabelKey(activePage, legalLanguage));
  const successTextColor = palette.successText ?? palette.success;

  const markReadIfAtBottom = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    if (node.scrollTop + node.clientHeight >= node.scrollHeight - 20) {
      setReadState((current) =>
        current[activePage] ? current : { ...current, [activePage]: true },
      );
    }
  }, [activePage]);

  useEffect(() => {
    if (!open) return;
    window.requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
      markReadIfAtBottom();
    });
  }, [activePage, markReadIfAtBottom, open]);

  useEffect(() => {
    if (!open) return;
    window.requestAnimationFrame(() => {
      markReadIfAtBottom();
    });
  }, [legalLanguage, markReadIfAtBottom, open]);

  const canDismiss = dismissable && !busy;

  const closeDialog = () => {
    if (!canDismiss) return;
    setPageIndex(0);
    setReadState({
      privacy: false,
      terms: false,
    });
    onClose();
  };

  const selectLanguage = (nextLanguage: "zh" | "en") => {
    if (legalLanguage === nextLanguage) return;
    persistLocale(nextLanguage);
  };

  return (
    <AppDialogShell
      aria-labelledby={headingId}
      className="icedr-legal-consent-dialog"
      isDismissable={canDismiss}
      isKeyboardDismissDisabled={!canDismiss}
      open={open}
      onOpenChange={(nextOpen) => !nextOpen && canDismiss && closeDialog()}
      palette={palette}
      size="lg"
    >
      <AppDialogHeader>
        <div className="icedr-dialog-heading">
          <AppDialogHeaderBadge tone="accent">
            <LocalIcon name="shield" size={17} />
          </AppDialogHeaderBadge>
          <div className="icedr-dialog-heading-copy">
            <AppDialogTitle id={headingId}>
              {t("legal.consent.title")}
            </AppDialogTitle>
            <p className="icedr-dialog-subtitle">{t("legal.consent.subtitle")}</p>
          </div>
        </div>
        <div className="icedr-legal-consent-header-actions">
          <div
            aria-label={t("app.language")}
            className="icedr-legal-lang-switch"
            role="group"
          >
            <button
              aria-pressed={legalLanguage === "zh"}
              className="icedr-legal-lang-btn"
              data-active={legalLanguage === "zh" ? "true" : undefined}
              onClick={() => selectLanguage("zh")}
              type="button"
            >
              中文
            </button>
            <button
              aria-pressed={legalLanguage === "en"}
              className="icedr-legal-lang-btn"
              data-active={legalLanguage === "en" ? "true" : undefined}
              onClick={() => selectLanguage("en")}
              type="button"
            >
              English
            </button>
          </div>
          {canDismiss ? (
            <ToolButton
              label={t("app.close")}
              palette={palette}
              onClick={closeDialog}
              size="sm"
              visual="quiet"
            >
              <LocalIcon name="cross" size={16} />
            </ToolButton>
          ) : null}
        </div>
      </AppDialogHeader>
      <AppDialogBody className="icedr-legal-consent-body">
        <div className="icedr-legal-consent-navigation">
          <div className="icedr-legal-step-tabs" role="tablist">
            {legalPages.map((docKey, idx) => {
              const label = t(getLegalDocumentLabelKey(docKey, legalLanguage));
              const isCurrent = idx === pageIndex;
              const isDone = readState[docKey];
              return (
                <button
                  aria-selected={isCurrent}
                  className="icedr-legal-step-tab"
                  data-active={isCurrent ? "true" : undefined}
                  data-done={isDone ? "true" : undefined}
                  key={docKey}
                  onClick={() => setPageIndex(idx)}
                  role="tab"
                  type="button"
                >
                  <span className="icedr-legal-step-badge">
                    {isDone ? <LocalIcon name="tick" size={12} /> : idx + 1}
                  </span>
                  <span className="icedr-truncate">{label}</span>
                </button>
              );
            })}
          </div>
          <div className="icedr-legal-consent-progress">
            <div className="icedr-legal-consent-progress-meta">
              <span
                style={{
                  color: readState[activePage]
                    ? successTextColor
                    : palette.subtle,
                }}
              >
                {readState[activePage]
                  ? t("legal.consent.read")
                  : t("legal.consent.readToBottom")}
              </span>
            </div>
            <ProgressMeter
              ariaLabel={activePageLabel}
              color={readState[activePage] ? palette.success : palette.primary}
              palette={palette}
              value={completionValue}
            />
          </div>
        </div>
        <div
          aria-label={activePageLabel}
          className="icedr-legal-consent-document"
          onScroll={markReadIfAtBottom}
          ref={scrollRef}
          role="region"
          tabIndex={0}
        >
          <LegalDocumentArticle
            documentKey={activePage}
            language={legalLanguage}
            palette={palette}
          />
        </div>
      </AppDialogBody>
      <AppDialogFooter className="icedr-legal-consent-footer">
        <div
          className="icedr-legal-consent-status"
          style={{ color: allRead ? successTextColor : palette.subtle }}
        >
          <LocalIcon name={allRead ? "tick" : "info"} size={15} />
          <p>{allRead ? t("legal.consent.ready") : t("legal.consent.pending")}</p>
        </div>
        <div className="icedr-legal-consent-footer-actions">
          {pageIndex === 0 && !readState.privacy ? (
            <ToolButton
              className="icedr-legal-consent-next"
              label={t("legal.consent.next")}
              onClick={() => setPageIndex(1)}
              palette={palette}
              showLabel
              size="md"
              visual="surface"
            >
              <LocalIcon name="arrow_right" size={15} />
            </ToolButton>
          ) : null}
          <AuthPrimaryButton
            busy={busy}
            disabled={!allRead || busy}
            icon="tick"
            palette={palette}
            onClick={onAccept}
          >
            {t("legal.consent.accept")}
          </AuthPrimaryButton>
        </div>
      </AppDialogFooter>
    </AppDialogShell>
  );
}
