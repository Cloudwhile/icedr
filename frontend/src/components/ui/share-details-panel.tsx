"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { formatFileSize, type Locale, type Palette } from "@/features/file/model";
import { createUiThemeVariables } from "@/features/file/theme-tokens";
import {
  fetchRegisteredShareManagement,
  type RegisteredShare,
  type RegisteredShareItem,
} from "@/features/share/registry";
import { useLocale, useTimeZone, useTranslations } from "@/i18n/react";
import { formatAbsoluteDateTime } from "@/views/drive/drive-formatters";
import { LocalIcon, StatusPill, ToolButton } from "@/views/drive/drive-primitives";
import { LoadingSpinner } from "@/components/common/ui/loading-state";
import { ShareAnalyticsPanel } from "@/components/share/share-analytics-panel";
import "@/styles/share-details-panel.css";

const memberPageSize = 100;

export function ShareDetailsPanel({
  onClose,
  onRenew,
  onRevoke,
  palette,
  refreshKey = 0,
  token,
}: {
  onClose: () => void;
  onRenew?: (share: RegisteredShare) => void;
  onRevoke?: (share: RegisteredShare) => void;
  palette: Palette;
  refreshKey?: number;
  token: string;
}) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const timeZone = useTimeZone();
  const [reloadNonce, setReloadNonce] = useState(0);
  const [state, setState] = useState<{
    error: boolean;
    nonce: number;
    share: RegisteredShare | null;
    token: string;
  }>({ error: false, nonce: 0, share: null, token: "" });
  const [memberLimit, setMemberLimit] = useState({
    count: memberPageSize,
    token: "",
  });
  const effectiveNonce = reloadNonce + refreshKey;
  const loading = state.token !== token || state.nonce !== effectiveNonce;
  const share = loading ? null : state.share;
  const visibleMemberCount =
    memberLimit.token === token ? memberLimit.count : memberPageSize;
  const members = share?.items ?? [];
  const visibleMembers = members.slice(0, visibleMemberCount);
  const remainingMemberCount = Math.max(
    0,
    members.length - visibleMembers.length,
  );

  useEffect(() => {
    let cancelled = false;
    void fetchRegisteredShareManagement(token)
      .then((result) => {
        if (!cancelled) {
          setState({ error: !result, nonce: effectiveNonce, share: result ?? null, token });
        }
      })
      .catch(() => {
        if (!cancelled) setState({ error: true, nonce: effectiveNonce, share: null, token });
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveNonce, token]);

  return (
    <aside
      className="share-details-panel"
      aria-label={t("links.viewDetails")}
      style={createUiThemeVariables(palette) as CSSProperties}
    >
      <header className="share-details-header">
        <span className="share-details-heading">
          <LocalIcon name="link" size={17} />
          <span className="icedr-truncate">{share?.title ?? t("links.viewDetails")}</span>
        </span>
        <ToolButton label={t("app.close")} onClick={onClose} palette={palette}>
          <LocalIcon name="cross" size={16} />
        </ToolButton>
      </header>

      {loading ? (
        <div aria-label={t("app.loading")} aria-live="polite" className="share-details-state" role="status">
          <LoadingSpinner palette={palette} size={18} />
        </div>
      ) : state.error || !share ? (
        <div className="share-details-state" role="alert">
          <StatusPill palette={palette} tone="risk">
            {t("share.detailsLoadFailed")}
          </StatusPill>
          <ToolButton
            label={t("transfers.retry")}
            onClick={() => setReloadNonce((current) => current + 1)}
            palette={palette}
            showLabel
            size="sm"
            visual="surface"
          >
            <LocalIcon name="refresh" size={15} />
          </ToolButton>
        </div>
      ) : (
        <div className="share-details-body">
          <section className="share-details-summary" aria-label={t("share.quickFacts")}>
            <DetailMetric label={t("settings.fileCount")} value={String(share.contentSummary?.fileCount ?? 0)} />
            <DetailMetric label={t("settings.folderCount")} value={String(share.contentSummary?.folderCount ?? 0)} />
            <DetailMetric
              label={t("share.totalSize")}
              value={formatFileSize(share.contentSummary?.totalSizeBytes ?? null, locale)}
            />
            <DetailMetric label={t("share.unavailableItems")} value={String(share.contentSummary?.unavailableCount ?? 0)} />
          </section>

          <ShareAnalyticsPanel
            palette={palette}
            refreshKey={effectiveNonce}
            share={share}
          />

          <div className="share-details-scope-row">
            <span>{t("links.creator")}</span>
            <strong>{share.creatorName?.trim() || share.owner}</strong>
          </div>

          <div className="share-details-scope-row">
            <span>{t("links.remainingValidity")}</span>
            <StatusPill
              palette={palette}
              tone={getShareValidityTone(share)}
            >
              {formatShareRemainingLabel(share, t)}
            </StatusPill>
          </div>

          {share.expiresAt ? (
            <div className="share-details-scope-row">
              <span>{t("share.expires")}</span>
              <span>{formatAbsoluteDateTime(share.expiresAt, locale, timeZone)}</span>
            </div>
          ) : null}

          {share.lastAccessAt ? (
            <div className="share-details-scope-row">
              <span>{t("links.lastAccessValue", { value: formatAbsoluteDateTime(share.lastAccessAt, locale, timeZone) })}</span>
            </div>
          ) : null}

          <div className="share-details-scope-row">
            <span>{t("share.visibleScope")}</span>
            <StatusPill palette={palette} tone="accent">
              {t(`share.scopeMode.${share.scopeMode ?? "legacy"}`)}
            </StatusPill>
          </div>

          {onRenew || onRevoke ? (
            <div className="share-details-actions">
              {onRenew && (share.status ?? (share.revokedAt ? "revoked" : "active")) !== "revoked" ? (
                <ToolButton
                  label={t("links.renew")}
                  onClick={() => onRenew(share)}
                  palette={palette}
                  showLabel
                  size="sm"
                  visual="surface"
                >
                  <LocalIcon name="clock" size={15} />
                </ToolButton>
              ) : null}
              {onRevoke && (share.status ?? (share.revokedAt ? "revoked" : "active")) === "active" ? (
                <ToolButton
                  label={t("links.closeLink")}
                  onClick={() => onRevoke(share)}
                  palette={palette}
                  showLabel
                  size="sm"
                  tone="danger"
                  visual="surface"
                >
                  <LocalIcon name="link_off" size={15} />
                </ToolButton>
              ) : null}
            </div>
          ) : null}

          <section className="share-details-members" aria-label={t("share.collection")}>
            {visibleMembers.length > 0 ? (
              visibleMembers.map((item) => (
                <ShareMemberRow item={item} key={item.id} palette={palette} />
              ))
            ) : (
              <span className="share-details-empty">
                {t("share.emptyCollection")}
              </span>
            )}
            {remainingMemberCount > 0 ? (
              <div className="share-details-members-more">
                <ToolButton showLabel
                  label={t("share.showMoreItems", {
                    count: remainingMemberCount,
                  })}
                  onClick={() =>
                    setMemberLimit({
                      count: visibleMemberCount + memberPageSize,
                      token,
                    })
                  }
                  palette={palette}
                >
                  <LocalIcon name="arrow_down" size={16} />
                </ToolButton>
              </div>
            ) : null}
          </section>
        </div>
      )}
    </aside>
  );
}

function DetailMetric({ label, value }: { label: string; value: string }) {
  return (
    <span className="share-details-metric">
      <span>{label}</span>
      <strong className="icedr-truncate">{value}</strong>
    </span>
  );
}

function resolveShareExpiryMs(share: RegisteredShare): number | null {
  if (share.expiresDays <= 0) return null;
  if (share.expiresAt) {
    const parsed = Date.parse(share.expiresAt);
    if (Number.isFinite(parsed)) return parsed;
  }
  const createdMs = Date.parse(share.createdAt);
  if (!Number.isFinite(createdMs)) return null;
  const durationMs =
    share.policy.expiresUnit === "hours" && share.policy.expiresValue > 0
      ? share.policy.expiresValue * 3_600_000
      : share.expiresDays * 86_400_000;
  return createdMs + durationMs;
}

function formatShareRemainingLabel(
  share: RegisteredShare,
  t: ReturnType<typeof useTranslations>,
  nowMs = Date.now(),
) {
  const status = share.status ?? (share.revokedAt ? "revoked" : "active");
  if (status === "revoked") return t("links.status.revoked");
  if (status === "expired") return t("links.status.expired");
  if (share.expiresDays <= 0) return t("links.never");
  const expiresMs = resolveShareExpiryMs(share);
  if (expiresMs === null) return t("links.daysValue", { count: share.expiresDays });
  const remainingMs = expiresMs - nowMs;
  if (remainingMs <= 0) return t("links.status.expired");
  const remainingHours = Math.max(1, Math.ceil(remainingMs / 3_600_000));
  if (remainingHours < 24) {
    return t("links.remainingHours", { count: remainingHours });
  }
  return t("links.remainingDays", {
    count: Math.max(1, Math.ceil(remainingMs / 86_400_000)),
  });
}

function getShareValidityTone(share: RegisteredShare, nowMs = Date.now()) {
  const status = share.status ?? (share.revokedAt ? "revoked" : "active");
  if (status === "revoked" || status === "expired") return "risk" as const;
  const expiresMs = resolveShareExpiryMs(share);
  if (expiresMs !== null && expiresMs - nowMs <= 7 * 86_400_000) {
    return "risk" as const;
  }
  return "secure" as const;
}

function ShareMemberRow({
  item,
  palette,
}: {
  item: RegisteredShareItem;
  palette: Palette;
}) {
  const t = useTranslations();
  const changed = item.changes.length > 0;
  const available = item.availability === "available";
  const statusLabel = available
    ? changed
      ? item.changes.map((change) => t(`share.memberChange.${change}`)).join(" / ")
      : t("share.memberStatus.available")
    : t(`share.memberStatus.${item.availability}`);
  return (
    <div className="share-details-member">
      <span className="share-details-member-icon" aria-hidden="true">
        <LocalIcon name={item.kind === "folder" ? "folder" : "file"} size={16} />
      </span>
      <span className="share-details-member-copy">
        <span className="icedr-truncate">{item.name || t("share.unavailable")}</span>
        {item.snapshotName && item.snapshotName !== item.name ? (
          <span className="icedr-truncate">
            {t("share.originalName", { name: item.snapshotName })}
          </span>
        ) : null}
      </span>
      <StatusPill palette={palette} tone={available ? (changed ? "accent" : "neutral") : "risk"}>
        {statusLabel}
      </StatusPill>
    </div>
  );
}
