"use client";

import { useEffect, useId, useState } from "react";
import { downloadWorkspaceFileVersion } from "@/features/file/actions";
import {
  formatDriveItemModified,
  formatFileSize,
  getIntlLocale,
  getItemExtension,
  getItemKind,
  type DriveItem,
  type Locale,
  type Palette,
} from "@/features/file/model";
import type { FileOpenWithApp } from "@/features/file/open-with";
import { useTranslations } from "@/i18n/react";
import { fetchFileVersions, restoreFileVersion, type FileVersionResponse } from "@/lib/drive-api";
import { AppTabs } from "./app-tabs";
import { showAppToast } from "./app-toast-store";
import { ItemIcon, LocalIcon } from "./app-icon";
import { ConfirmationDialog } from "./confirmation-dialog";
import { ToolButton } from "./tool-button";

export type PreviewMediaMetadata = {
  aspectRatio?: string;
  duration?: string;
  height?: number;
  width?: number;
};

type DrivePreviewMetadataPanelProps = {
  canRestoreVersion?: boolean;
  closeable?: boolean;
  item: DriveItem;
  locale: Locale;
  mediaMetadata: PreviewMediaMetadata;
  onClose: () => void;
  onVersionRestored?: () => void;
  openWith: FileOpenWithApp;
  palette: Palette;
  timeZone?: string;
};

export function DrivePreviewMetadataPanel({
  canRestoreVersion = true,
  closeable = true,
  item,
  locale,
  mediaMetadata,
  onClose,
  onVersionRestored,
  openWith,
  palette,
  timeZone,
}: DrivePreviewMetadataPanelProps) {
  const t = useTranslations();
  const extension = getItemExtension(item);
  const kind = getItemKind(item);
  const tags = getPreviewTags(item, openWith, t);
  const [versionState, setVersionState] = useState<{ error: string | null; itemId: string | null; versions: FileVersionResponse[] }>({
    error: null,
    itemId: null,
    versions: [],
  });
  const [activeTab, setActiveTab] = useState<"details" | "versions">("details");
  const [restoringVersionId, setRestoringVersionId] = useState<string | null>(null);
  const [pendingRestoreVersion, setPendingRestoreVersion] = useState<FileVersionResponse | null>(null);
  const tabsId = useId();
  const canLoadVersions = Boolean(item.hasContent && !item.archivedAt);
  const versions = versionState.itemId === item.id ? versionState.versions : [];
  const versionError = versionState.itemId === item.id ? versionState.error : null;
  const showDimensions = openWith === "image" || openWith === "video";
  const showDuration = openWith === "video" || openWith === "audio";
  const rows = [
    { label: t("files.name"), value: item.name },
    { label: t("files.type"), value: t(`files.kind.${kind}`) },
    { label: t("preview.mimeType"), value: item.mimeType || "--" },
    { label: t("preview.extension"), value: extension ? extension.toUpperCase() : "--" },
    { label: t("files.size"), value: formatFileSize(item.sizeBytes, locale) },
    {
      label: t("preview.sizeBytes"),
      value: typeof item.sizeBytes === "number" ? new Intl.NumberFormat(getIntlLocale(locale)).format(item.sizeBytes) : "--",
    },
    { label: t("files.owner"), value: item.owner || "--" },
    showDimensions
      ? {
          label: t("preview.dimensions"),
          value: mediaMetadata.width && mediaMetadata.height ? `${mediaMetadata.width} x ${mediaMetadata.height}` : "--",
        }
      : null,
    showDimensions ? { label: t("preview.aspectRatio"), value: mediaMetadata.aspectRatio ?? "--" } : null,
    showDuration ? { label: t("preview.duration"), value: mediaMetadata.duration ?? "--" } : null,
    { label: t("files.modified"), value: formatDriveItemModified(item, locale, timeZone) },
    { label: t("preview.createdAt"), value: formatOptionalDate(item.createdAt, locale, timeZone) },
  ].filter(Boolean) as Array<{ label: string; value: string }>;

  const loadVersions = (itemId: string, isCancelled: () => boolean = () => false) => {
    void fetchFileVersions(itemId)
      .then((items) => {
        if (!isCancelled()) setVersionState({ error: null, itemId, versions: items });
      })
      .catch(() => {
        if (!isCancelled()) setVersionState({ error: t("files.versionsLoadFailed"), itemId, versions: [] });
      });
  };

  useEffect(() => {
    if (!canLoadVersions) return;
    let cancelled = false;
    void fetchFileVersions(item.id)
      .then((items) => {
        if (!cancelled) setVersionState({ error: null, itemId: item.id, versions: items });
      })
      .catch(() => {
        if (!cancelled) setVersionState({ error: t("files.versionsLoadFailed"), itemId: item.id, versions: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [canLoadVersions, item.id, t]);

  const downloadVersion = (version: FileVersionResponse) => {
    void downloadWorkspaceFileVersion(item, version.id).catch(() => {
      setVersionState((current) => ({ ...current, error: t("share.downloadFailed") }));
    });
  };

  const restoreVersion = (version: FileVersionResponse) => {
    if (restoringVersionId) return;
    setRestoringVersionId(version.id);
    void restoreFileVersion(item.id, version.id)
      .then(() => {
        showAppToast({ title: t("audit.actions.file.version_restored"), tone: "success" });
        onVersionRestored?.();
        loadVersions(item.id);
      })
      .catch(() => {
        setVersionState((current) => ({ ...current, error: t("files.restoreVersionFailed") }));
      })
      .finally(() => {
        setRestoringVersionId(null);
      });
  };

  return (
    <aside className="icedr-preview-metadata-panel" aria-label={t("app.details")}>
      <div className="icedr-preview-metadata-panel-top">
        <div className="icedr-preview-metadata-heading">
          <div className="icedr-preview-metadata-title">
            <ItemIcon item={item} palette={palette} size={26} />
            <div>
              <span className="icedr-truncate">{item.name}</span>
              <strong className="icedr-truncate">{formatFileSize(item.sizeBytes, locale)} / {t(`files.kind.${kind}`)}</strong>
            </div>
          </div>
          {closeable ? (
            <ToolButton label={t("app.close")} palette={palette} onClick={onClose} visual="quiet">
              <LocalIcon name="cross" size={16} />
            </ToolButton>
          ) : null}
        </div>
        <AppTabs
          className="icedr-preview-metadata-tabs"
          id={tabsId}
          label={t("app.details")}
          onChange={setActiveTab}
          tabs={[
            { label: t("app.details"), value: "details" },
            { label: t("files.versions"), value: "versions" },
          ]}
          value={activeTab}
        />
      </div>
      <div
        aria-labelledby={`${tabsId}-tab-${activeTab}`}
        className="icedr-preview-metadata-tabpanel"
        id={`${tabsId}-panel-${activeTab}`}
        role="tabpanel"
      >
        {activeTab === "details" ? (
          <>
            <section className="icedr-preview-metadata-card" data-motion-row>
              <div className="icedr-preview-metadata-list">
                {rows.slice(2).map((row) => (
                  <div className="icedr-preview-metadata-row" key={row.label}>
                    <span>{row.label}</span>
                    <strong title={row.value}>{row.value}</strong>
                  </div>
                ))}
              </div>
            </section>

            <section className="icedr-preview-tags-card" data-motion-row>
              <div className="icedr-preview-tags-heading">
                <span>{t("preview.tags")}</span>
              </div>
              <div className="icedr-preview-tags-list">
                {tags.map((tag) => (
                  <span key={tag}>{tag}</span>
                ))}
              </div>
            </section>

            <section className="icedr-preview-version-card icedr-preview-version-card-compact" data-motion-row>
              <div className="icedr-preview-version-heading">
                <span>{t("files.versions")}</span>
                <strong>{versions.length}</strong>
              </div>
              {versionError ? <span className="icedr-preview-version-error" role="alert">{versionError}</span> : null}
              {versions.length === 0 && !versionError ? <span className="icedr-preview-version-empty">{t("files.noVersions")}</span> : null}
              <div className="icedr-preview-version-list">
                {versions.slice(0, 2).map((version, index) => (
                  <div className="icedr-preview-version-row" data-current={index === 0 ? "true" : undefined} key={version.id}>
                    <div className="icedr-preview-version-dot" aria-hidden="true" />
                    <div className="icedr-preview-version-copy">
                      <span>{t("files.versionNumber", { number: version.versionNumber })}</span>
                      <strong>
                        {formatFileSize(version.sizeBytes, locale)} / {formatOptionalDate(version.createdAt, locale, timeZone)}
                      </strong>
                      {version.remark ? <strong>{version.remark}</strong> : null}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        ) : null}

        {activeTab === "versions" ? (
          <section className="icedr-preview-version-card" data-motion-row>
            <div className="icedr-preview-version-heading">
              <span>{t("files.versions")}</span>
              <strong>{versions.length}</strong>
            </div>
            {versionError ? <span className="icedr-preview-version-error" role="alert">{versionError}</span> : null}
            {versions.length === 0 && !versionError ? <span className="icedr-preview-version-empty">{t("files.noVersions")}</span> : null}
            <div className="icedr-preview-version-list">
              {versions.map((version, index) => (
                <div className="icedr-preview-version-row" data-current={index === 0 ? "true" : undefined} key={version.id}>
                  <div className="icedr-preview-version-dot" aria-hidden="true" />
                  <div className="icedr-preview-version-copy">
                    <span>{t("files.versionNumber", { number: version.versionNumber })}</span>
                    <strong>
                      {formatFileSize(version.sizeBytes, locale)} / {formatOptionalDate(version.createdAt, locale, timeZone)}
                    </strong>
                    {version.uploadedBy ? <strong>{version.uploadedBy}</strong> : null}
                    {version.remark ? <strong>{version.remark}</strong> : null}
                  </div>
                  <div className="icedr-preview-version-actions">
                    <ToolButton label={t("actions.download")} palette={palette} size="sm" onClick={() => downloadVersion(version)}>
                      <LocalIcon name="download" size={15} />
                    </ToolButton>
                    {canRestoreVersion ? (
                      <ToolButton
                        showLabel
                        disabled={Boolean(restoringVersionId)}
                        isPending={restoringVersionId === version.id}
                        label={t("actions.restore")}
                        palette={palette}
                        size="sm"
                        visual="surface"
                        onClick={() => setPendingRestoreVersion(version)}
                      >
                        <LocalIcon name="restore" size={15} />
                      </ToolButton>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>
      <ConfirmationDialog
        confirmLabel={t("actions.restore")}
        description={t("files.restoreVersionConfirmDescription", {
          name: item.name,
          number: pendingRestoreVersion?.versionNumber ?? 1,
        })}
        icon="restore"
        isPending={Boolean(restoringVersionId)}
        onClose={() => setPendingRestoreVersion(null)}
        onConfirm={() => {
          if (!pendingRestoreVersion) return;
          const target = pendingRestoreVersion;
          setPendingRestoreVersion(null);
          restoreVersion(target);
        }}
        open={Boolean(pendingRestoreVersion)}
        palette={palette}
        title={t("files.restoreVersionConfirmTitle")}
        tone="warning"
      />
    </aside>
  );
}

function getPreviewTags(
  item: DriveItem,
  openWith: FileOpenWithApp,
  t: ReturnType<typeof useTranslations>,
) {
  const extension = getItemExtension(item);
  const tags = new Set<string>();
  if (extension) tags.add(extension.toUpperCase());
  if (openWith === "video") tags.add(t("files.kind.video"));
  if (openWith === "audio") tags.add(t("preview.audio"));
  if (openWith === "image") tags.add(t("files.kind.image"));
  if (openWith === "office") tags.add(t("files.kind.doc"));
  if (openWith === "markdown") tags.add(t("preview.markdown"));
  if (openWith === "text") tags.add(t("preview.plainText"));
  if (item.starred) tags.add(t("nav.starred"));
  return Array.from(tags).slice(0, 4);
}

function formatOptionalDate(value: string | null | undefined, locale: Locale, timeZone?: string) {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  return new Intl.DateTimeFormat(getIntlLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}
