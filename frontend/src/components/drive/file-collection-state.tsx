"use client";

import { ActionButton } from "@/components/ui/action-button";
import type { LocalIconName, Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import { LocalIcon } from "@/views/drive/drive-primitives";
import type { DriveFileCollectionState } from "./file-collection-state-model";
import { DriveFileCollectionSkeleton } from "./file-collection-skeleton";

export type DriveFileCollectionStateAction = {
  icon: LocalIconName;
  label: string;
  onClick: () => void;
  primary?: boolean;
  tone?: "accent" | "danger" | "neutral" | "success";
};

export function DriveFileCollectionStateView({
  actions,
  error,
  kind,
  palette,
  viewMode,
}: {
  actions: DriveFileCollectionStateAction[];
  error?: string | null;
  kind: Exclude<DriveFileCollectionState, "ready">;
  palette: Palette;
  viewMode?: "list" | "grid";
}) {
  const t = useTranslations();
  if (kind === "search-loading") return <DriveFileCollectionSkeleton palette={palette} viewMode={viewMode} />;
  const icon = getStateIcon(kind);
  const primary = kind === "root-empty" || kind === "folder-empty";
  const title = kind === "error"
    ? error || t("files.loadFailed")
    : kind === "search-empty"
        ? t("files.emptySearchTitle")
        : kind === "trash-empty"
          ? t("files.emptyTrashTitle")
          : kind === "folder-empty"
            ? t("files.emptyFolderTitle")
            : kind === "root-empty"
              ? t("files.emptyRootTitle")
              : t("files.emptyTitle");

  return (
    <div
      className="drive-empty-state"
      data-state={kind}
    >
      <span className="drive-empty-state-icon" data-primary={primary ? "true" : undefined}>
        <LocalIcon name={icon} size={24} color={kind === "error" ? palette.danger : primary ? palette.primary : palette.subtle} />
      </span>
      <span
        aria-atomic="true"
        aria-live={kind === "error" ? "assertive" : "polite"}
        className="drive-empty-state-title"
        role={kind === "error" ? "alert" : "status"}
      >
        {title}
      </span>
      {actions.length > 0 ? (
        <div className="drive-empty-state-actions" aria-label={title}>
          {actions.map((action, index) => {
            const isPrimary = action.primary ?? (
              action.tone === "accent"
              || (index === 0 && (kind === "error" || kind === "root-empty" || kind === "folder-empty" || kind === "search-empty"))
            );
            return (
              <ActionButton
                className="drive-empty-state-action-button"
                icon={<LocalIcon name={action.icon} size={17} />}
                key={`${action.icon}-${action.label}`}
                onClick={action.onClick}
                palette={palette}
                tone={isPrimary ? "primary" : "surface"}
              >
                {action.label}
              </ActionButton>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function getStateIcon(kind: Exclude<DriveFileCollectionState, "ready">): LocalIconName {
  if (kind === "error") return "exclamation";
  if (kind === "search-empty") return "search";
  if (kind === "search-loading") return "refresh";
  if (kind === "trash-empty") return "trash";
  if (kind === "folder-empty" || kind === "root-empty") return "folder";
  return "file";
}
