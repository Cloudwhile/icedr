"use client";

import { useLocale, useTimeZone, useTranslations } from "@/i18n/react";
import { formatFileSize, type DriveItem, type Locale } from "@/features/file/model";
import type { RegisteredShare } from "@/features/share/registry";
import { formatAbsoluteDate } from "./drive-formatters";
import { LocalIcon } from "./drive-primitives";

type AccessPolicySummary = {
  hasSpeedLimit: boolean;
  label: string;
  sessionLabel: string;
  speedLabel: string;
  waitSeconds: number;
};

export function ExternalShareSidePanel({
  collectionItems,
  experience,
  expiresLabel,
  registeredShare,
  totalItems: _totalItems,
  totalSize,
}: {
  collectionItems: DriveItem[];
  experience: AccessPolicySummary;
  expiresLabel: string;
  registeredShare: RegisteredShare;
  totalItems: number;
  totalSize: string;
}) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const timeZone = useTimeZone();
  const rootSize = formatFileSize(collectionItems.reduce((sum, item) => sum + (item.sizeBytes ?? 0), 0) || null, locale);
  const createdAt = formatAbsoluteDate(registeredShare.createdAt, locale, timeZone);
  const lastAccessAt = registeredShare.lastAccessAt ? formatAbsoluteDate(registeredShare.lastAccessAt, locale, timeZone) : "--";
  const formattedSessionLabel = formatSessionLimitLabel(experience.sessionLabel, t);
  const requiresPasscode = Boolean(
    registeredShare.downloadPolicy?.requiresPasscode ||
      registeredShare.policy.requirePasscode,
  );
  const requiresAccount = Boolean(
    registeredShare.downloadPolicy?.requiresAuthenticatedAccount ||
      registeredShare.policy.requiresAuthenticatedAccount,
  );
  const identityChipIcon = requiresAccount
    ? "user_check"
    : requiresPasscode
      ? "key"
      : "mail";

  return (
    <aside className="external-share-side-panel">
      <section className="external-share-side-card">
        <div className="external-share-side-card-heading">
          <LocalIcon name="lock_keyhole" size={17} />
          <h2>{t("share.visitorPolicy")}</h2>
        </div>
        <div className="external-share-policy-grid">
          <InfoChip icon={identityChipIcon} label={experience.label} />
          <InfoChip icon="clock" label={t("admin.waitValue", { seconds: experience.waitSeconds })} />
          <InfoChip icon="download" label={formattedSessionLabel} />
          <InfoChip icon="activity" label={experience.hasSpeedLimit ? experience.speedLabel : t("share.unlimited")} />
          <InfoChip icon="visible" label={registeredShare.allowPreview ? t("share.allowPreview") : t("share.previewBlocked")} />
          <InfoChip icon={registeredShare.allowDownload ? "tick" : "ban"} label={registeredShare.allowDownload ? t("share.allowDownload") : t("share.downloadBlocked")} />
        </div>
      </section>

      <section className="external-share-side-card">
        <div className="external-share-side-card-heading">
          <LocalIcon name="user_group" size={17} />
          <h2>{t("share.shareInformation")}</h2>
        </div>
        <div className="external-share-fact-list">
          {registeredShare.contentSummary ? (
            <>
              <FactRow label={t("settings.fileCount")} value={String(registeredShare.contentSummary.fileCount)} />
              <FactRow label={t("settings.folderCount")} value={String(registeredShare.contentSummary.folderCount)} />
              <FactRow label={t("share.totalSize")} value={totalSize === "--" ? rootSize : totalSize} />
              {registeredShare.contentSummary.unavailableCount ? (
                <FactRow label={t("share.unavailableItems")} value={String(registeredShare.contentSummary.unavailableCount)} />
              ) : null}
              {registeredShare.contentSummary.changedCount ? (
                <FactRow label={t("share.changedItems")} value={String(registeredShare.contentSummary.changedCount)} />
              ) : null}
            </>
          ) : (
            <FactRow label={t("share.contentPreview")} value={t("share.lockedContentSummary")} />
          )}
          <FactRow label={t("share.expires")} value={expiresLabel} />
          <FactRow label={t("preview.createdAt")} value={createdAt} />
          {typeof registeredShare.visitCount === "number" ? (
            <FactRow label={t("share.visits")} value={String(registeredShare.visitCount)} />
          ) : null}
          {typeof registeredShare.downloadCount === "number" ? (
            <FactRow label={t("share.downloads")} value={String(registeredShare.downloadCount)} />
          ) : null}
          {registeredShare.lastAccessAt !== undefined ? (
            <FactRow label={t("share.lastAccess")} value={lastAccessAt} />
          ) : null}
        </div>
      </section>
    </aside>
  );
}

function InfoChip({ icon, label }: { icon: "activity" | "ban" | "clock" | "download" | "key" | "mail" | "tick" | "user_check" | "visible"; label: string }) {
  return (
    <span className="external-share-info-chip">
      <LocalIcon name={icon} size={14} />
      <span className="icedr-truncate">{label}</span>
    </span>
  );
}

function FactRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="external-share-fact-row">
      <span>{label}</span>
      <span className="icedr-truncate">{value || "--"}</span>
    </div>
  );
}

function formatSessionLimitLabel(
  sessionLabel: string,
  t: ReturnType<typeof useTranslations>,
) {
  const trimmed = sessionLabel.trim();
  if (!trimmed) return t("share.noDownloadLimit");
  if (/^\d+$/.test(trimmed)) {
    const count = Number(trimmed);
    return count > 0
      ? t("share.downloadLimitValue", { count })
      : t("share.noDownloadLimit");
  }
  return trimmed;
}
