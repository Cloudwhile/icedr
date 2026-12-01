"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useLocale, useTimeZone, useTranslations } from "@/i18n/react";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { ShareDetailsPanel } from "@/components/ui/share-details-panel";
import { MotionList } from "@/components/ui/motion";
import { findDriveItem, type DriveItem, type Locale, type LocalIconName, type Palette } from "@/features/file/model";
import type { AuditEventResponse } from "@/lib/drive-api";
import type { RegisteredShare } from "@/features/share/registry";
import { formatAbsoluteDate } from "./drive-formatters";
import { ItemIcon, LocalIcon, StatusPill, ToolButton } from "./drive-primitives";

export type LinksModuleProps = {
  error: string | null;
  links: RegisteredShare[];
  onCloseLink: (id: string) => void;
  onCopyLink: (id: string) => void;
  palette: Palette;
  sourceItems: DriveItem[];
};

export function LinksModule({ error, links, onCloseLink, onCopyLink, palette, sourceItems }: LinksModuleProps) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const timeZone = useTimeZone();
  const [focusedLinkToken, setFocusedLinkToken] = useState<string | null>(null);
  const [pendingCloseLink, setPendingCloseLink] = useState<{ name: string; token: string } | null>(null);
  const focusedLink = focusedLinkToken
    ? links.find((link) => link.token === focusedLinkToken) ?? null
    : null;
  const activeLinks = links.filter((link) => (link.status ?? (link.revokedAt ? "revoked" : "active")) === "active");
  const riskLinks = links.filter((link) => link.riskLevel === "high");
  const expiringSoonLinks = activeLinks.filter((link) => isLinkExpiringSoon(link));
  const protectedLinks = links.filter((link) => Boolean(link.policy.allowedDomain || link.policy.waitValue > 0));
  const protectedTokens = new Set(protectedLinks.map((link) => link.token));
  const totalVisits = links.reduce((sum, link) => sum + (link.visitCount ?? 0), 0);
  const totalDownloads = links.reduce((sum, link) => sum + (link.downloadCount ?? 0), 0);

  useEffect(() => {
    if (focusedLinkToken && !focusedLink) {
      const staleToken = focusedLinkToken;
      queueMicrotask(() => {
        setFocusedLinkToken((currentToken) =>
          currentToken === staleToken ? null : currentToken,
        );
      });
    }
  }, [focusedLink, focusedLinkToken]);

  const hasSideStack = Boolean(focusedLink) || riskLinks.length > 0;

  return (
    <div className="drive-module-stack drive-links-module">
      <div className="drive-kpi-strip drive-links-summary" role="list" aria-label={t("links.summary")}>
        <LinkSummaryMetric icon="link" label={t("links.active")} tone="blue" value={String(activeLinks.length)} />
        <LinkSummaryMetric icon="visible" label={t("links.visits")} value={String(totalVisits)} />
        <LinkSummaryMetric icon="download" label={t("links.downloads")} value={String(totalDownloads)} />
        <LinkSummaryMetric icon="exclamation" label={t("links.highRisk")} tone={riskLinks.length > 0 ? "danger" : "neutral"} value={String(riskLinks.length)} />
        <LinkSummaryMetric icon="clock" label={t("links.expiringSoon")} tone={expiringSoonLinks.length > 0 ? "warning" : "neutral"} value={String(expiringSoonLinks.length)} />
        <LinkSummaryMetric icon="lock_keyhole" label={t("links.protected")} tone={protectedLinks.length > 0 ? "success" : "neutral"} value={String(protectedLinks.length)} />
      </div>

      <section className="drive-links-board" data-has-risk={hasSideStack ? "true" : "false"}>
        <div className="drive-module-panel">
          <ModulePanelHeader icon="link" title={t("links.title")} trailing={<StatusPill palette={palette}>{links.length}</StatusPill>} />

          {error ? (
            <div className="drive-module-error">
              <StatusPill palette={palette} tone="risk">
                {error}
              </StatusPill>
            </div>
          ) : null}

          <MotionList key="links" aria-label={t("links.title")} className="drive-module-table drive-link-table" role={links.length > 0 ? "table" : undefined}>
            {links.length === 0 && !error ? <EmptyModuleState icon="link" title={t("links.emptyTitle")} hint={t("links.emptyHint")} /> : null}
            {links.length > 0 ? (
              <div role="rowgroup">
                <div className="drive-module-table-head" role="row">
                  <span role="columnheader">{t("files.name")}</span>
                  <span role="columnheader">{t("links.permission")}</span>
                  <span role="columnheader">{t("links.visits")}</span>
                  <span role="columnheader">{t("links.expires")}</span>
                  <span role="columnheader">{t("actions.more")}</span>
                </div>
              </div>
            ) : null}
            {links.length > 0 ? (
              <div role="rowgroup">
                {links.map((link) => {
                  const item = findDriveItem(link.rootItemIds[0] ?? "", sourceItems);
                  const itemName = item?.name ?? link.title;
                  const status = link.status ?? (link.revokedAt ? "revoked" : "active");
                  const isActive = status === "active";
                  const statusTone = link.riskLevel === "high" ? "risk" : isActive ? "secure" : "neutral";

                  return (
                    <div key={link.token} data-motion-row className="drive-module-table-row drive-link-row" role="row">
                      <div className="drive-link-name-cell" role="cell">
                        <span className="drive-module-row-icon" data-tone={item ? undefined : "blue"} aria-hidden="true">
                          {item ? <ItemIcon item={item} palette={palette} size={18} /> : <LocalIcon name="link" size={18} />}
                        </span>
                        <div className="drive-module-row-copy">
                          <span className="drive-module-row-title icedr-truncate">{itemName}</span>
                          <div className="drive-module-row-meta">
                            <StatusPill palette={palette} tone={statusTone}>
                              {link.riskLevel === "high" ? t("links.highRisk") : t(`links.status.${status}`)}
                            </StatusPill>
                            <MetaIcon icon="calendar">{formatAbsoluteDate(link.createdAt, locale, timeZone)}</MetaIcon>
                          </div>
                        </div>
                      </div>

                      <div className="drive-link-policy-cell" role="cell">
                        <MetaIcon icon={link.allowDownload ? "download" : link.allowPreview ? "visible" : "file"}>
                          {link.allowDownload
                            ? t("links.allowDownload")
                            : link.allowPreview
                              ? t("links.previewOnly")
                              : t("links.listOnly")}
                        </MetaIcon>
                        {protectedTokens.has(link.token) ? (
                          <StatusPill palette={palette} tone="secure" className="drive-module-protected-pill">
                            {t("links.protectedLink")}
                          </StatusPill>
                        ) : null}
                      </div>

                      <div className="drive-link-metric-cell" role="cell">
                        <span>{t("links.visitsValue", { count: String(link.visitCount ?? 0) })}</span>
                        <span>{t("links.downloadsValue", { count: String(link.downloadCount ?? 0) })}</span>
                      </div>

                      <div className="drive-link-date-cell" role="cell">
                        <MetaIcon icon="clock">{link.expiresDays > 0 ? t("links.daysValue", { count: link.expiresDays }) : t("links.never")}</MetaIcon>
                        {link.lastAccessAt ? <MetaIcon icon="restore">{t("links.lastAccessValue", { value: formatAbsoluteDate(link.lastAccessAt, locale, timeZone) })}</MetaIcon> : null}
                      </div>

                      <div className="drive-module-row-actions" role="cell">
                        <ToolButton showLabel size="sm" visual="surface" label={t("links.viewDetails")} palette={palette} onClick={() => setFocusedLinkToken(link.token)}>
                          <LocalIcon name="info" size={16} />
                        </ToolButton>
                        <ToolButton showLabel size="sm" visual="surface" disabled={!isActive} label={t("actions.copyLink")} palette={palette} onClick={() => onCopyLink(link.token)}>
                          <LocalIcon name="link" size={16} />
                        </ToolButton>
                        <ToolButton
                          disabled={!isActive}
                          label={t("links.closeLink")}
                          palette={palette}
                          showLabel
                          size="sm"
                          tone={isActive ? "danger" : "neutral"}
                          visual="surface"
                          onClick={() => setPendingCloseLink({ name: itemName, token: link.token })}
                        >
                          <LocalIcon name="link_off" size={16} />
                        </ToolButton>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </MotionList>
        </div>

        {focusedLink ? (
          <div className="drive-module-side-stack drive-links-side-stack">
            <ShareDetailsPanel
              onClose={() => setFocusedLinkToken(null)}
              palette={palette}
              token={focusedLink.token}
            />
          </div>
        ) : riskLinks.length > 0 ? (
          <aside className="drive-module-side-stack drive-links-side-stack">
            <MotionList key="risk-links" className="drive-risk-grid">
              {riskLinks.slice(0, 2).map((link) => {
                const item = findDriveItem(link.rootItemIds[0] ?? "", sourceItems);
                const itemName = item?.name ?? link.title;
                const isActive = (link.status ?? (link.revokedAt ? "revoked" : "active")) === "active";
                return (
                  <article key={`risk-${link.token}`} data-motion-row className="drive-risk-card">
                    <div className="drive-risk-title">
                      <LocalIcon name="exclamation" size={17} />
                      <span className="icedr-truncate">{itemName}</span>
                      <StatusPill palette={palette} tone="risk">
                        {t("links.highRisk")}
                      </StatusPill>
                    </div>
                    <span className="drive-risk-copy">{t("links.riskSignal")}</span>
                    <div className="drive-risk-meta">
                      <MetaIcon icon="clock">{link.expiresDays > 0 ? t("links.daysValue", { count: link.expiresDays }) : t("links.never")}</MetaIcon>
                      <span>{t("links.visitsValue", { count: String(link.visitCount ?? 0) })}</span>
                      <span>{t("links.downloadsValue", { count: String(link.downloadCount ?? 0) })}</span>
                    </div>
                    <div className="drive-risk-actions">
                      <ToolButton
                        disabled={!isActive}
                        label={t("links.disableLink")}
                        onClick={() => setPendingCloseLink({ name: itemName, token: link.token })}
                        palette={palette}
                        showLabel
                        size="sm"
                        tone={isActive ? "danger" : "neutral"}
                        visual="surface"
                      >
                        <LocalIcon name="link_off" size={16} />
                      </ToolButton>
                    </div>
                  </article>
                );
              })}
            </MotionList>
          </aside>
        ) : null}
      </section>
      <ConfirmationDialog
        confirmLabel={t("links.closeLink")}
        description={t("links.closeConfirmDescription", { name: pendingCloseLink?.name ?? "" })}
        icon="link_off"
        onClose={() => setPendingCloseLink(null)}
        onConfirm={() => {
          if (!pendingCloseLink) return;
          const token = pendingCloseLink.token;
          setPendingCloseLink(null);
          onCloseLink(token);
        }}
        open={Boolean(pendingCloseLink)}
        palette={palette}
        title={t("links.closeConfirmTitle")}
        tone="danger"
      />
    </div>
  );
}

export { TransfersModule, type TransfersModuleProps } from "./drive-transfers";

function isLinkExpiringSoon(link: RegisteredShare, nowMs = Date.now()) {
  if (link.expiresDays <= 0) return false;
  const createdMs = Date.parse(link.createdAt);
  if (!Number.isFinite(createdMs)) {
    return link.expiresDays <= 7;
  }
  const durationMs =
    link.policy.expiresUnit === "hours" && link.policy.expiresValue > 0
      ? link.policy.expiresValue * 60 * 60 * 1000
      : link.expiresDays * 24 * 60 * 60 * 1000;
  const remainingMs = createdMs + durationMs - nowMs;
  return remainingMs > 0 && remainingMs <= 7 * 24 * 60 * 60 * 1000;
}

function LinkSummaryMetric({
  icon,
  label,
  tone = "neutral",
  value,
}: {
  icon: LocalIconName;
  label: string;
  tone?: "blue" | "danger" | "neutral" | "success" | "warning";
  value: string;
}) {
  return (
    <div className="drive-kpi-item drive-links-summary-item" data-tone={tone} role="listitem">
      <span className="drive-kpi-icon drive-links-summary-icon" aria-hidden="true">
        <LocalIcon name={icon} size={16} />
      </span>
      <span className="drive-kpi-copy drive-links-summary-copy">
        <strong>{value}</strong>
        <span>{label}</span>
      </span>
    </div>
  );
}

function ModulePanelHeader({
  compact = false,
  icon,
  title,
  trailing,
}: {
  compact?: boolean;
  icon: LocalIconName;
  title: string;
  trailing?: React.ReactNode;
}) {
  return (
    <header className="drive-module-panel-header" data-compact={compact ? "true" : undefined}>
      <div>
        <LocalIcon name={icon} size={16} />
        <span className="icedr-truncate">{title}</span>
      </div>
      {trailing ? <div className="drive-module-panel-header-trailing">{trailing}</div> : null}
    </header>
  );
}

function MetaIcon({ children, icon }: { children: ReactNode; icon: LocalIconName }) {
  return (
    <span className="drive-module-meta-icon">
      <LocalIcon name={icon} size={13} />
      <span className="icedr-truncate">{children}</span>
    </span>
  );
}

function EmptyModuleState({
  compact = false,
  hint,
  icon,
  title,
}: {
  compact?: boolean;
  hint: string;
  icon: LocalIconName;
  title: string;
}) {
  return (
    <div className="drive-module-empty" data-compact={compact ? "true" : undefined}>
      <span className="drive-module-empty-icon">
        <LocalIcon name={icon} size={24} />
      </span>
      <span>{title}</span>
      <span>{hint}</span>
    </div>
  );
}

const failedAuditActions = new Set([
  "share.access_code_failed",
  "share.access_code_locked",
  "share.access_denied",
  "share.rate_limited",
]);

export function getAuditResult(row: AuditEventResponse) {
  if (failedAuditActions.has(row.action)) return "failed";
  const value = row.metadata.result;
  const status = row.metadata.status;
  const values = [value, status, row.action]
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.toLowerCase());
  return values.some((item) => item.includes("fail")) ? "failed" : "success";
}
