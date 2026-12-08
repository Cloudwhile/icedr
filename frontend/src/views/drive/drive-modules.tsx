"use client";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useLocale, useTimeZone, useTranslations } from "@/i18n/react";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { ShareDetailsPanel } from "@/components/ui/share-details-panel";
import { MotionList } from "@/components/ui/motion";
import { findDriveItem, type DriveItem, type Locale, type LocalIconName, type Palette } from "@/features/file/model";
import type { AuditEventResponse } from "@/lib/drive-api";
import type { RegisteredShare } from "@/features/share/registry";
import { formatAbsoluteDate, formatAbsoluteDateTime } from "./drive-formatters";
import { ItemIcon, LocalIcon, StatusPill, ToolButton } from "./drive-primitives";

/* Refactoring UI brief:
 * - Hierarchy: Primary = shared resource name, lifecycle/expiry status, and expiring-soon reminder;
 *   Secondary = creator identity, remaining validity/expiry date, and tabular visit/download counts;
 *   Tertiary = filter controls, selection checkboxes, and secondary row actions.
 * - Tokens: Draw exclusively from --drive-ui-*, --ui-surface*, --ui-border-*, --text-ui-*.
 */

type LinkStatusFilter = "all" | "active" | "expiring" | "expired" | "revoked" | "exhausted";
type LinkTimeFilter = "all" | "today" | "7d" | "30d";

export type LinksModuleProps = {
  allowPermanent?: boolean;
  error: string | null;
  isAdmin?: boolean;
  links: RegisteredShare[];
  maxExpiresDays?: number;
  onBatchCloseLinks?: (tokens: string[]) => void | Promise<string[] | void>;
  onCloseLink: (id: string) => void | Promise<boolean | void>;
  onCopyLink: (id: string) => void;
  onRenewLink?: (id: string, extendDays: number) => void | Promise<boolean | void>;
  palette: Palette;
  sourceItems: DriveItem[];
};

export function LinksModule({
  allowPermanent = true,
  error,
  isAdmin = false,
  links,
  maxExpiresDays = 365,
  onBatchCloseLinks,
  onCloseLink,
  onCopyLink,
  onRenewLink,
  palette,
  sourceItems,
}: LinksModuleProps) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const timeZone = useTimeZone();
  const filterIdPrefix = useId();
  const [focusedLinkToken, setFocusedLinkToken] = useState<string | null>(null);
  const [pendingCloseLink, setPendingCloseLink] = useState<{ name: string; token: string } | null>(null);
  const [pendingBatchClose, setPendingBatchClose] = useState(false);
  const [pendingRenewLink, setPendingRenewLink] = useState<{ name: string; token: string } | null>(null);
  const [renewDays, setRenewDays] = useState(7);
  const [statusFilter, setStatusFilter] = useState<LinkStatusFilter>("all");
  const [creatorFilter, setCreatorFilter] = useState("all");
  const [timeFilter, setTimeFilter] = useState<LinkTimeFilter>("all");
  const [selectedTokens, setSelectedTokens] = useState<string[]>([]);
  const [detailsRefreshKey, setDetailsRefreshKey] = useState(0);

  const effectiveMaxDays = maxExpiresDays > 0 ? Math.min(365, maxExpiresDays) : 365;
  const defaultRenewDays = Math.min(7, effectiveMaxDays);

  const focusedLink = focusedLinkToken
    ? links.find((link) => link.token === focusedLinkToken) ?? null
    : null;
  const activeLinks = useMemo(
    () => links.filter((link) => resolveLinkStatus(link) === "active"),
    [links],
  );
  const activeTokenSet = useMemo(
    () => new Set(activeLinks.map((link) => link.token)),
    [activeLinks],
  );
  const validSelectedTokens = useMemo(
    () => selectedTokens.filter((token) => activeTokenSet.has(token)),
    [activeTokenSet, selectedTokens],
  );
  const riskLinks = links.filter(
    (link) => link.riskLevel === "high" && resolveLinkStatus(link) !== "revoked",
  );
  const expiringSoonLinks = useMemo(
    () => activeLinks.filter((link) => isLinkExpiringSoon(link)),
    [activeLinks],
  );
  const expiringTokenSet = useMemo(
    () => new Set(expiringSoonLinks.map((link) => link.token)),
    [expiringSoonLinks],
  );
  const protectedLinks = links.filter((link) => Boolean(link.policy.allowedDomain || link.policy.waitValue > 0));
  const protectedTokens = new Set(protectedLinks.map((link) => link.token));
  const totalVisits = links.reduce((sum, link) => sum + (link.visitCount ?? 0), 0);
  const totalDownloads = links.reduce((sum, link) => sum + (link.downloadCount ?? 0), 0);

  const creatorOptions = useMemo(() => {
    const creators = Array.from(
      new Set(
        links
          .map((link) => resolveShareCreator(link))
          .filter((creator): creator is string => Boolean(creator)),
      ),
    ).sort((left, right) => left.localeCompare(right));
    return creators;
  }, [links]);

  const filteredLinks = useMemo(
    () =>
      filterLinksByCriteria(links, {
        creatorFilter,
        expiringTokenSet,
        statusFilter,
        timeFilter,
        timeZone,
      }),
    [creatorFilter, expiringTokenSet, links, statusFilter, timeFilter, timeZone],
  );

  const visibleActiveTokens = useMemo(
    () =>
      filteredLinks
        .filter((link) => resolveLinkStatus(link) === "active")
        .map((link) => link.token),
    [filteredLinks],
  );
  const allVisibleActiveSelected =
    visibleActiveTokens.length > 0 &&
    visibleActiveTokens.every((token) => validSelectedTokens.includes(token));
  const hasActiveFilters =
    statusFilter !== "all" || creatorFilter !== "all" || timeFilter !== "all";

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

  const toggleSelectLink = (token: string, checked: boolean) => {
    setSelectedTokens((current) =>
      checked
        ? Array.from(new Set([...current, token]))
        : current.filter((item) => item !== token),
    );
  };

  const toggleSelectAllVisible = (checked: boolean) => {
    setSelectedTokens((current) => {
      if (checked) {
        return Array.from(new Set([...current, ...visibleActiveTokens]));
      }
      const visibleSet = new Set(visibleActiveTokens);
      return current.filter((token) => !visibleSet.has(token));
    });
  };

  const resetFilters = () => {
    setStatusFilter("all");
    setCreatorFilter("all");
    setTimeFilter("all");
  };

  const openRenewDialog = (token: string, name: string) => {
    setRenewDays(defaultRenewDays);
    setPendingRenewLink({ name, token });
  };

  const hasSideStack = Boolean(focusedLink) || riskLinks.length > 0;
  const renewPresets = [7, 30].filter((days) => days <= effectiveMaxDays);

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

      {expiringSoonLinks.length > 0 ? (
        <div className="drive-links-expiring-banner" role="status">
          <div className="drive-links-expiring-copy">
            <LocalIcon name="clock" size={16} />
            <span>{t("links.expiringBanner", { count: expiringSoonLinks.length })}</span>
          </div>
          <ToolButton
            label={t("links.filterExpiring")}
            onClick={() =>
              setStatusFilter((current) =>
                current === "expiring" ? "all" : "expiring",
              )
            }
            palette={palette}
            showLabel
            size="sm"
            visual="surface"
          >
            <LocalIcon name="filter" size={14} />
          </ToolButton>
        </div>
      ) : null}

      <section className="drive-links-board" data-has-risk={hasSideStack ? "true" : "false"}>
        <div className="drive-module-panel">
          <ModulePanelHeader
            icon="link"
            title={t("links.title")}
            trailing={
              <div className="drive-links-header-trailing">
                <StatusPill palette={palette} tone={isAdmin ? "accent" : "neutral"}>
                  {isAdmin ? t("links.adminScope") : t("links.memberScope")}
                </StatusPill>
                <StatusPill palette={palette}>{filteredLinks.length}</StatusPill>
              </div>
            }
          />

          {links.length > 0 ? (
            <div className="drive-links-toolbar">
              <div className="drive-links-filters">
                <label className="drive-links-filter-field" htmlFor={`${filterIdPrefix}-status`}>
                  <span>{t("links.filterStatus")}</span>
                  <select
                    className="drive-links-select"
                    id={`${filterIdPrefix}-status`}
                    value={statusFilter}
                    onChange={(event) =>
                      setStatusFilter(event.target.value as LinkStatusFilter)
                    }
                  >
                    <option value="all">{t("links.filterStatusAll")}</option>
                    <option value="active">{t("links.status.active")}</option>
                    <option value="expiring">{t("links.expiringSoon")}</option>
                    <option value="expired">{t("links.status.expired")}</option>
                    <option value="revoked">{t("links.status.revoked")}</option>
                    <option value="exhausted">{t("links.status.exhausted")}</option>
                  </select>
                </label>

                <label className="drive-links-filter-field" htmlFor={`${filterIdPrefix}-creator`}>
                  <span>{t("links.creator")}</span>
                  <select
                    className="drive-links-select"
                    id={`${filterIdPrefix}-creator`}
                    value={creatorFilter}
                    onChange={(event) => setCreatorFilter(event.target.value)}
                  >
                    <option value="all">{t("links.creatorAll")}</option>
                    {creatorOptions.map((owner) => (
                      <option key={owner} value={owner}>
                        {owner}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="drive-links-filter-field" htmlFor={`${filterIdPrefix}-time`}>
                  <span>{t("links.filterTime")}</span>
                  <select
                    className="drive-links-select"
                    id={`${filterIdPrefix}-time`}
                    value={timeFilter}
                    onChange={(event) =>
                      setTimeFilter(event.target.value as LinkTimeFilter)
                    }
                  >
                    <option value="all">{t("links.filterTimeAll")}</option>
                    <option value="today">{t("links.filterTimeToday")}</option>
                    <option value="7d">{t("links.filterTime7d")}</option>
                    <option value="30d">{t("links.filterTime30d")}</option>
                  </select>
                </label>

                {hasActiveFilters ? (
                  <ToolButton
                    label={t("links.filterReset")}
                    onClick={resetFilters}
                    palette={palette}
                    showLabel
                    size="sm"
                    visual="surface"
                  >
                    <LocalIcon name="undo" size={14} />
                  </ToolButton>
                ) : null}
              </div>

              {validSelectedTokens.length > 0 ? (
                <div className="drive-links-batch-bar">
                  <span className="drive-links-batch-count">
                    {t("links.selectedCount", { count: validSelectedTokens.length })}
                  </span>
                  <ToolButton
                    label={t("actions.clearSelection")}
                    onClick={() => setSelectedTokens([])}
                    palette={palette}
                    showLabel
                    size="sm"
                    visual="surface"
                  >
                    <LocalIcon name="cross" size={14} />
                  </ToolButton>
                  <ToolButton
                    label={t("links.batchClose")}
                    onClick={() => setPendingBatchClose(true)}
                    palette={palette}
                    showLabel
                    size="sm"
                    tone="danger"
                    visual="surface"
                  >
                    <LocalIcon name="link_off" size={15} />
                  </ToolButton>
                </div>
              ) : null}
            </div>
          ) : null}

          {error ? (
            <div className="drive-module-error">
              <StatusPill palette={palette} tone="risk">
                {error}
              </StatusPill>
            </div>
          ) : null}

          <MotionList key="links" aria-label={t("links.title")} className="drive-module-table drive-link-table" role={filteredLinks.length > 0 ? "table" : undefined}>
            {links.length === 0 && !error ? <EmptyModuleState icon="link" title={t("links.emptyTitle")} hint={t("links.emptyHint")} /> : null}
            {links.length > 0 && filteredLinks.length === 0 && !error ? (
              <EmptyModuleState icon="filter" title={t("links.noFilteredMatches")} hint={t("links.overviewHint")} />
            ) : null}
            {filteredLinks.length > 0 ? (
              <div role="rowgroup">
                <div className="drive-module-table-head" role="row">
                  <span className="drive-link-head-name" role="columnheader">
                    <input
                      aria-label={t("links.selectAll")}
                      checked={allVisibleActiveSelected}
                      className="drive-link-checkbox"
                      disabled={visibleActiveTokens.length === 0}
                      type="checkbox"
                      onChange={(event) => toggleSelectAllVisible(event.target.checked)}
                    />
                    <span>{t("files.name")}</span>
                  </span>
                  <span role="columnheader">{t("links.permission")}</span>
                  <span role="columnheader">{t("links.visits")}</span>
                  <span role="columnheader">{t("links.expires")}</span>
                  <span role="columnheader">{t("actions.more")}</span>
                </div>
              </div>
            ) : null}
            {filteredLinks.length > 0 ? (
              <div role="rowgroup">
                {filteredLinks.map((link) => {
                  const item = findDriveItem(link.rootItemIds[0] ?? "", sourceItems);
                  const itemName = item?.name ?? link.title;
                  const status = resolveLinkStatus(link);
                  const isActive = status === "active";
                  const canRenew = status !== "revoked";
                  const isExpiring = expiringTokenSet.has(link.token);
                  const statusTone =
                    link.riskLevel === "high" || status === "expired" || isExpiring
                      ? "risk"
                      : isActive
                        ? "secure"
                        : "neutral";
                  const checked = validSelectedTokens.includes(link.token);

                  return (
                    <div key={link.token} data-motion-row className="drive-module-table-row drive-link-row" role="row">
                      <div className="drive-link-name-cell" role="cell">
                        <input
                          aria-label={t("links.selectLink", { name: itemName })}
                          checked={checked}
                          className="drive-link-checkbox"
                          disabled={!isActive}
                          type="checkbox"
                          onChange={(event) => toggleSelectLink(link.token, event.target.checked)}
                        />
                        <span className="drive-module-row-icon" data-tone={item ? undefined : "blue"} aria-hidden="true">
                          {item ? <ItemIcon item={item} palette={palette} size={18} /> : <LocalIcon name="link" size={18} />}
                        </span>
                        <div className="drive-module-row-copy">
                          <span className="drive-module-row-title icedr-truncate">{itemName}</span>
                          <div className="drive-module-row-meta">
                            <StatusPill palette={palette} tone={statusTone}>
                              {link.riskLevel === "high"
                                ? t("links.highRisk")
                                : isExpiring
                                  ? t("links.expiringSoon")
                                  : t(`links.status.${status}`)}
                            </StatusPill>
                            <MetaIcon icon="user_avatar">{resolveShareCreator(link)}</MetaIcon>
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
                        <MetaIcon icon="clock">{formatRemainingValidity(link, t)}</MetaIcon>
                        {link.expiresAt ? (
                          <MetaIcon icon="calendar">{formatAbsoluteDateTime(link.expiresAt, locale, timeZone)}</MetaIcon>
                        ) : null}
                        {link.lastAccessAt ? <MetaIcon icon="restore">{t("links.lastAccessValue", { value: formatAbsoluteDateTime(link.lastAccessAt, locale, timeZone) })}</MetaIcon> : null}
                      </div>

                      <div className="drive-module-row-actions" role="cell">
                        <ToolButton showLabel size="sm" visual="surface" label={t("links.viewDetails")} palette={palette} onClick={() => setFocusedLinkToken(link.token)}>
                          <LocalIcon name="info" size={16} />
                        </ToolButton>
                        {onRenewLink ? (
                          <ToolButton
                            disabled={!canRenew}
                            label={t("links.renew")}
                            onClick={() => openRenewDialog(link.token, itemName)}
                            palette={palette}
                            showLabel
                            size="sm"
                            visual="surface"
                          >
                            <LocalIcon name="clock" size={16} />
                          </ToolButton>
                        ) : null}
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
              onRenew={
                onRenewLink
                  ? (share) => openRenewDialog(share.token, share.title)
                  : undefined
              }
              onRevoke={(share) =>
                setPendingCloseLink({ name: share.title, token: share.token })
              }
              palette={palette}
              refreshKey={detailsRefreshKey}
              token={focusedLink.token}
            />
          </div>
        ) : riskLinks.length > 0 ? (
          <aside className="drive-module-side-stack drive-links-side-stack">
            <MotionList key="risk-links" className="drive-risk-grid">
              {riskLinks.slice(0, 2).map((link) => {
                const item = findDriveItem(link.rootItemIds[0] ?? "", sourceItems);
                const itemName = item?.name ?? link.title;
                const isActive = resolveLinkStatus(link) === "active";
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
                      <MetaIcon icon="clock">{formatRemainingValidity(link, t)}</MetaIcon>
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
          const outcome = onCloseLink(token);
          if (outcome && typeof (outcome as Promise<unknown>).then === "function") {
            void Promise.resolve(outcome).then((ok) => {
              if (ok !== false) {
                setSelectedTokens((current) => current.filter((item) => item !== token));
                setDetailsRefreshKey((current) => current + 1);
              }
            });
          } else {
            setSelectedTokens((current) => current.filter((item) => item !== token));
            setDetailsRefreshKey((current) => current + 1);
          }
        }}
        open={Boolean(pendingCloseLink)}
        palette={palette}
        title={t("links.closeConfirmTitle")}
        tone="danger"
      />

      <ConfirmationDialog
        confirmLabel={t("links.batchClose")}
        description={t("links.batchCloseConfirmDescription", { count: validSelectedTokens.length })}
        icon="link_off"
        onClose={() => setPendingBatchClose(false)}
        onConfirm={() => {
          const tokensToClose = [...validSelectedTokens];
          setPendingBatchClose(false);
          if (tokensToClose.length === 0) return;
          if (onBatchCloseLinks) {
            const outcome = onBatchCloseLinks(tokensToClose);
            if (outcome && typeof (outcome as Promise<unknown>).then === "function") {
              void Promise.resolve(outcome).then((failedTokens) => {
                const attemptedSet = new Set(tokensToClose);
                const failedSet = new Set(
                  Array.isArray(failedTokens) ? failedTokens : [],
                );
                setSelectedTokens((current) => {
                  const next = current.filter(
                    (token) => !attemptedSet.has(token) || failedSet.has(token),
                  );
                  for (const failedToken of failedSet) {
                    if (!next.includes(failedToken)) {
                      next.push(failedToken);
                    }
                  }
                  return next;
                });
                setDetailsRefreshKey((current) => current + 1);
              });
              return;
            }
          } else {
            tokensToClose.forEach((token) => {
              void onCloseLink(token);
            });
          }
          setSelectedTokens([]);
          setDetailsRefreshKey((current) => current + 1);
        }}
        open={pendingBatchClose}
        palette={palette}
        title={t("links.batchCloseConfirmTitle")}
        tone="danger"
      />

      <ConfirmationDialog
        confirmLabel={t("links.renewConfirm")}
        description={t("links.renewDescription", { name: pendingRenewLink?.name ?? "" })}
        icon="clock"
        onClose={() => setPendingRenewLink(null)}
        onConfirm={() => {
          if (!pendingRenewLink || !onRenewLink) return;
          const token = pendingRenewLink.token;
          const normalizedDays =
            renewDays === 0 && allowPermanent
              ? 0
              : Math.min(effectiveMaxDays, Math.max(1, Math.trunc(renewDays) || defaultRenewDays));
          setPendingRenewLink(null);
          const outcome = onRenewLink(token, normalizedDays);
          if (outcome && typeof (outcome as Promise<unknown>).then === "function") {
            void Promise.resolve(outcome).then((ok) => {
              if (ok !== false) {
                setDetailsRefreshKey((current) => current + 1);
              }
            });
          } else {
            setDetailsRefreshKey((current) => current + 1);
          }
        }}
        open={Boolean(pendingRenewLink)}
        palette={palette}
        supportingContent={
          <div className="drive-links-renew-controls">
            <div className="drive-links-renew-presets">
              {renewPresets.map((days) => (
                <button
                  className="drive-links-renew-preset"
                  data-active={renewDays === days ? "true" : undefined}
                  key={days}
                  onClick={() => setRenewDays(days)}
                  type="button"
                >
                  {t("links.renewPresetDays", { count: days })}
                </button>
              ))}
              {allowPermanent ? (
                <button
                  className="drive-links-renew-preset"
                  data-active={renewDays === 0 ? "true" : undefined}
                  onClick={() => setRenewDays(0)}
                  type="button"
                >
                  {t("links.renewPermanent")}
                </button>
              ) : null}
            </div>
            {renewDays > 0 ? (
              <label className="drive-links-renew-input-field" htmlFor={`${filterIdPrefix}-renew-days`}>
                <span>{t("links.renewDaysLabel")}</span>
                <input
                  className="drive-links-renew-input"
                  id={`${filterIdPrefix}-renew-days`}
                  max={effectiveMaxDays}
                  min={1}
                  type="number"
                  value={renewDays}
                  onChange={(event) => {
                    const parsed = Number.parseInt(event.target.value, 10);
                    if (Number.isFinite(parsed)) {
                      setRenewDays(Math.min(effectiveMaxDays, Math.max(1, parsed)));
                    }
                  }}
                />
              </label>
            ) : null}
          </div>
        }
        title={t("links.renewTitle")}
        tone="accent"
      />
    </div>
  );
}

export { TransfersModule, type TransfersModuleProps } from "./drive-transfers";

function resolveLinkStatus(link: RegisteredShare) {
  return link.status ?? (link.revokedAt ? "revoked" : "active");
}

function resolveShareCreator(link: RegisteredShare) {
  return link.creatorName?.trim() || link.owner?.trim() || "";
}

function formatCalendarDayKey(timestampMs: number, timeZone?: string): string {
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      ...(timeZone ? { timeZone } : {}),
    }).formatToParts(date);
    const year = parts.find((part) => part.type === "year")?.value;
    const month = parts.find((part) => part.type === "month")?.value;
    const day = parts.find((part) => part.type === "day")?.value;
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    // Fallback to UTC ISO day when an invalid IANA timeZone is passed
  }
  return date.toISOString().slice(0, 10);
}

export function filterLinksByCriteria(
  links: RegisteredShare[],
  criteria: {
    creatorFilter: string;
    expiringTokenSet: ReadonlySet<string>;
    statusFilter: LinkStatusFilter;
    timeFilter: LinkTimeFilter;
    timeZone?: string;
  },
  nowMs = Date.now(),
) {
  const todayKey =
    criteria.timeFilter === "today"
      ? formatCalendarDayKey(nowMs, criteria.timeZone)
      : "";
  return links.filter((link) => {
    const status = resolveLinkStatus(link);
    if (criteria.statusFilter !== "all") {
      if (criteria.statusFilter === "expiring") {
        if (!criteria.expiringTokenSet.has(link.token)) return false;
      } else if (status !== criteria.statusFilter) {
        return false;
      }
    }
    if (criteria.creatorFilter !== "all" && resolveShareCreator(link) !== criteria.creatorFilter) {
      return false;
    }
    if (criteria.timeFilter !== "all") {
      const createdMs = Date.parse(link.createdAt);
      if (Number.isFinite(createdMs)) {
        if (criteria.timeFilter === "today") {
          if (formatCalendarDayKey(createdMs, criteria.timeZone) !== todayKey) {
            return false;
          }
        } else {
          const ageMs = nowMs - createdMs;
          if (criteria.timeFilter === "7d" && ageMs > 7 * 24 * 60 * 60 * 1000) return false;
          if (criteria.timeFilter === "30d" && ageMs > 30 * 24 * 60 * 60 * 1000) return false;
        }
      }
    }
    return true;
  });
}

function resolveLinkExpiresAtMs(link: RegisteredShare): number | null {
  if (link.expiresDays <= 0) return null;
  if (link.expiresAt) {
    const parsed = Date.parse(link.expiresAt);
    if (Number.isFinite(parsed)) return parsed;
  }
  const createdMs = Date.parse(link.createdAt);
  if (!Number.isFinite(createdMs)) return null;
  const durationMs =
    link.policy.expiresUnit === "hours" && link.policy.expiresValue > 0
      ? link.policy.expiresValue * 60 * 60 * 1000
      : link.expiresDays * 24 * 60 * 60 * 1000;
  return createdMs + durationMs;
}

function isLinkExpiringSoon(link: RegisteredShare, nowMs = Date.now()) {
  if (link.expiresDays <= 0) return false;
  const expiresAtMs = resolveLinkExpiresAtMs(link);
  if (expiresAtMs === null) {
    return link.expiresDays <= 7;
  }
  const remainingMs = expiresAtMs - nowMs;
  return remainingMs > 0 && remainingMs <= 7 * 24 * 60 * 60 * 1000;
}

function formatRemainingValidity(
  link: RegisteredShare,
  t: ReturnType<typeof useTranslations>,
  nowMs = Date.now(),
) {
  const status = resolveLinkStatus(link);
  if (status === "revoked") return t("links.status.revoked");
  if (status === "expired") return t("links.status.expired");
  if (link.expiresDays <= 0) return t("links.never");
  const expiresAtMs = resolveLinkExpiresAtMs(link);
  if (expiresAtMs === null) return t("links.daysValue", { count: link.expiresDays });
  const remainingMs = expiresAtMs - nowMs;
  if (remainingMs <= 0) return t("links.status.expired");
  const remainingHours = Math.max(1, Math.ceil(remainingMs / (60 * 60 * 1000)));
  if (remainingHours < 24) {
    return t("links.remainingHours", { count: remainingHours });
  }
  return t("links.remainingDays", {
    count: Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000))),
  });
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
