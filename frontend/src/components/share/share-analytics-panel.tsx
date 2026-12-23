"use client";

/* Refactoring UI constraint brief:
 * - Hierarchy:
 *   1. Primary: Conversion funnel (Views -> Previews -> Downloads + conversion %) and quota exhaustion bars.
 *   2. Secondary: Authentication tier breakdown (Account / Email OTP / Passcode / Anonymous) and security risk alerts.
 *   3. Tertiary: 7-day daily activity micro-bars and active protection policy chips.
 * - Tokens: Uses --ui-surface*, --ui-border-*, --ui-text-*, --ui-accent*, --ui-warning*, --ui-danger*, and tabular-nums.
 */

import { useEffect, useMemo, useState } from "react";
import type { Palette } from "@/features/file/model";
import * as shareRegistry from "@/features/share/registry";
import type { RegisteredShare } from "@/features/share/registry";
import { useTranslations } from "@/i18n/react";
import type { ShareAnalyticsResponse } from "@/lib/drive-api";
import { LocalIcon, StatusPill } from "@/views/drive/drive-primitives";

export function ShareAnalyticsPanel({
  palette,
  refreshKey = 0,
  share,
}: {
  palette: Palette;
  refreshKey?: number;
  share: RegisteredShare;
}) {
  const t = useTranslations();
  const [analyticsState, setAnalyticsState] = useState<{
    data: ShareAnalyticsResponse | null;
    key: string;
  }>({ data: null, key: "" });

  const targetKey = `${share.token}:${refreshKey}`;

  useEffect(() => {
    let fetchAnalytics:
      | typeof shareRegistry.fetchRegisteredShareAnalytics
      | undefined;
    try {
      fetchAnalytics = shareRegistry.fetchRegisteredShareAnalytics;
    } catch {
      fetchAnalytics = undefined;
    }
    if (typeof fetchAnalytics !== "function") return;
    let cancelled = false;
    void fetchAnalytics(share.token)
      .then((data) => {
        if (!cancelled) {
          setAnalyticsState({ data, key: targetKey });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAnalyticsState({ data: null, key: targetKey });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [share.token, targetKey]);

  const analytics = useMemo<ShareAnalyticsResponse>(() => {
    if (analyticsState.key === targetKey && analyticsState.data) {
      return analyticsState.data;
    }
    const views = share.visitCount ?? 0;
    const downloads = share.downloadCount ?? 0;
    const maxViews = share.policy.maxViews ?? 0;
    const maxDownloads =
      share.downloadPolicy?.maxDownloads ?? share.policy.maxDownloads ?? 0;
    return {
      dailyActivity: [],
      funnel: {
        conversionRatePercent:
          views > 0 ? Math.min(100, Math.round((downloads / views) * 1000) / 10) : 0,
        downloads,
        previews: 0,
        sessionsCreated: 0,
        views,
      },
      generatedAt: share.createdAt,
      identityBreakdown: {
        anonymous: 0,
        email: 0,
        ica: 0,
        passcode: 0,
      },
      protections: {
        allowedDomains: share.policy.allowedDomain ? [share.policy.allowedDomain] : [],
        hasSpeedLimit: share.policy.speedValue > 0,
        requiresAuthenticatedAccount: Boolean(
          share.downloadPolicy?.requiresAuthenticatedAccount ||
            share.policy.requiresAuthenticatedAccount,
        ),
        requiresEmailVerification: Boolean(
          share.downloadPolicy?.requiresEmailVerification ||
            share.policy.requireEmailVerification ||
            share.policy.allowedDomain,
        ),
        requiresPasscode: Boolean(
          share.downloadPolicy?.requiresPasscode || share.policy.requirePasscode,
        ),
        waitSeconds:
          share.policy.waitUnit === "minutes"
            ? share.policy.waitValue * 60
            : share.policy.waitValue,
      },
      quotas: {
        maxDownloads,
        maxViews,
        remainingDownloads:
          maxDownloads > 0 ? Math.max(0, maxDownloads - downloads) : null,
        remainingViews: maxViews > 0 ? Math.max(0, maxViews - views) : null,
        usedDownloads: downloads,
        usedViews: views,
      },
      security: {
        codeFailedCount: 0,
        deniedCount: 0,
        rateLimitedCount: 0,
        riskLevel: share.riskLevel ?? "normal",
      },
      token: share.token,
    };
  }, [analyticsState.data, analyticsState.key, share, targetKey]);

  const totalIdentitySessions =
    analytics.identityBreakdown.ica +
    analytics.identityBreakdown.email +
    analytics.identityBreakdown.passcode +
    analytics.identityBreakdown.anonymous;
  const totalSecurityIncidents =
    analytics.security.deniedCount +
    analytics.security.codeFailedCount +
    analytics.security.rateLimitedCount;
  const maxDailyTotal = useMemo(
    () =>
      Math.max(
        1,
        ...analytics.dailyActivity.map(
          (day) => day.views + day.previews + day.downloads,
        ),
      ),
    [analytics.dailyActivity],
  );

  const authSchemeLabel = analytics.protections.requiresAuthenticatedAccount
    ? t("share.authScheme.account")
    : analytics.protections.requiresPasscode
      ? t("share.authScheme.passcode")
      : analytics.protections.requiresEmailVerification
        ? t("share.authScheme.email")
        : t("share.authScheme.open");

  return (
    <section
      aria-label={t("share.analyticsTitle")}
      className="share-analytics-section"
    >
      <div className="share-analytics-header">
        <span className="share-analytics-title">
          <LocalIcon name="activity" size={15} />
          <span>{t("share.analyticsTitle")}</span>
        </span>
        <StatusPill
          palette={palette}
          tone={
            analytics.security.riskLevel === "high"
              ? "risk"
              : analytics.protections.requiresPasscode ||
                  analytics.protections.requiresEmailVerification ||
                  analytics.protections.requiresAuthenticatedAccount
                ? "secure"
                : "neutral"
          }
        >
          {authSchemeLabel}
        </StatusPill>
      </div>

      <div className="share-analytics-funnel">
        <div className="share-analytics-funnel-step">
          <span>{t("links.visits")}</span>
          <strong>{analytics.funnel.views}</strong>
        </div>
        <div className="share-analytics-funnel-step">
          <span>{t("preview.title")}</span>
          <strong>{analytics.funnel.previews}</strong>
        </div>
        <div className="share-analytics-funnel-step">
          <span>{t("links.downloads")}</span>
          <strong>{analytics.funnel.downloads}</strong>
        </div>
        <div className="share-analytics-funnel-step">
          <span>{t("share.analyticsConversion")}</span>
          <strong>{analytics.funnel.conversionRatePercent}%</strong>
        </div>
      </div>

      {analytics.quotas.maxDownloads > 0 || analytics.quotas.maxViews > 0 ? (
        <div className="share-analytics-quotas">
          {analytics.quotas.maxDownloads > 0 ? (
            <QuotaMeter
              label={t("links.downloads")}
              max={analytics.quotas.maxDownloads}
              used={analytics.quotas.usedDownloads}
            />
          ) : null}
          {analytics.quotas.maxViews > 0 ? (
            <QuotaMeter
              label={t("links.visits")}
              max={analytics.quotas.maxViews}
              used={analytics.quotas.usedViews}
            />
          ) : null}
        </div>
      ) : null}

      {totalIdentitySessions > 0 ? (
        <div className="share-analytics-identities">
          <span className="share-analytics-subhead">
            {t("share.analyticsIdentityMix")}
          </span>
          <div className="share-analytics-identity-chips">
            {analytics.identityBreakdown.ica > 0 ? (
              <span>
                {t("share.visitor.icaUser")}: {analytics.identityBreakdown.ica}
              </span>
            ) : null}
            {analytics.identityBreakdown.email > 0 ? (
              <span>
                {t("share.visitor.emailVerified")}: {analytics.identityBreakdown.email}
              </span>
            ) : null}
            {analytics.identityBreakdown.passcode > 0 ? (
              <span>
                {t("share.visitor.passcodeVerified")}:{" "}
                {analytics.identityBreakdown.passcode}
              </span>
            ) : null}
            {analytics.identityBreakdown.anonymous > 0 ? (
              <span>
                {t("share.visitor.anonymous")}:{" "}
                {analytics.identityBreakdown.anonymous}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {analytics.dailyActivity.length > 0 ? (
        <div className="share-analytics-trend">
          <span className="share-analytics-subhead">
            {t("share.analytics7dTrend")}
          </span>
          <div className="share-analytics-bars">
            {analytics.dailyActivity.map((day) => {
              const sum = day.views + day.previews + day.downloads;
              const pct = sum > 0 ? Math.max(14, Math.round((sum / maxDailyTotal) * 100)) : 6;
              return (
                <div
                  className="share-analytics-bar-col"
                  key={day.date}
                  title={`${day.date}: ${day.views} / ${day.previews} / ${day.downloads}`}
                >
                  <span
                    className="share-analytics-bar-fill"
                    data-active={sum > 0 ? "true" : undefined}
                    style={{ height: `${pct}%` }}
                  />
                  <span className="share-analytics-bar-date">
                    {day.date.slice(5)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {totalSecurityIncidents > 0 ? (
        <div className="share-analytics-security" role="status">
          <LocalIcon name="shield" size={14} />
          <span>
            {t("share.analyticsBlockedEvents", {
              count: totalSecurityIncidents,
            })}
          </span>
        </div>
      ) : null}
    </section>
  );
}

function QuotaMeter({
  label,
  max,
  used,
}: {
  label: string;
  max: number;
  used: number;
}) {
  const ratio = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return (
    <div className="share-analytics-quota-row">
      <div className="share-analytics-quota-head">
        <span>{label}</span>
        <span>
          {used} / {max}
        </span>
      </div>
      <div className="share-analytics-quota-track">
        <span
          className="share-analytics-quota-fill"
          data-high={ratio >= 85 ? "true" : undefined}
          style={{ width: `${ratio}%` }}
        />
      </div>
    </div>
  );
}
