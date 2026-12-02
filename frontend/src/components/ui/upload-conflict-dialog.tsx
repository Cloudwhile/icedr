"use client";

import { useId, type CSSProperties } from "react";
import { AppDialogShell } from "./app-dialog-shell";
import { LocalIcon } from "./app-icon";
import { ToolButton } from "./tool-button";
import { useTranslations } from "@/i18n/react";
import type { UploadConflictStrategy } from "@/features/file/actions";
import type { LocalIconName, Palette } from "@/features/file/model";

export type UploadConflictDialogProps = {
  conflictCount: number;
  discardConfirmation?: {
    confirmLabel: string;
    description: string;
    onCancel: () => void;
    onConfirm: () => void;
    title: string;
  };
  fileNames: string[];
  onClose: () => void;
  onSelect: (strategy: UploadConflictStrategy) => void;
  open: boolean;
  palette: Palette;
};

const conflictOptions: Array<{
  icon: LocalIconName;
  key: UploadConflictStrategy;
  recommended?: boolean;
  tone?: "danger" | "neutral" | "success";
}> = [
  { icon: "file_plus", key: "rename", recommended: true, tone: "neutral" },
  { icon: "restore", key: "version", tone: "neutral" },
  { icon: "arrow_right", key: "skip", tone: "neutral" },
  { icon: "file_up", key: "overwrite", tone: "neutral" },
];

export function UploadConflictDialog({
  conflictCount,
  discardConfirmation,
  fileNames,
  onClose,
  onSelect,
  open,
  palette,
}: UploadConflictDialogProps) {
  const t = useTranslations();
  const titleId = useId();
  const descriptionId = useId();
  const visibleNames = fileNames.slice(0, 4);
  const hiddenCount = Math.max(0, fileNames.length - visibleNames.length);

  return (
    <AppDialogShell
      aria-describedby={discardConfirmation ? descriptionId : undefined}
      aria-labelledby={titleId}
      className="icedr-upload-conflict-dialog"
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          if (discardConfirmation) discardConfirmation.onCancel();
          else onClose();
        }
      }}
      open={open}
      palette={palette}
      role={discardConfirmation ? "alertdialog" : "dialog"}
      size="md"
      style={{
        "--upload-conflict-border": palette.hairline,
        "--upload-conflict-focus": palette.focusOutline ?? "var(--ui-focus-outline)",
        "--upload-conflict-hover": palette.surface2,
        "--upload-conflict-muted": palette.subtle,
      } as CSSProperties}
    >
      {discardConfirmation ? (
        <div className="icedr-confirmation-frame" data-tone="warning">
          <header className="icedr-confirmation-header">
            <span className="icedr-confirmation-icon" aria-hidden="true">
              <LocalIcon name="exclamation" size={18} />
            </span>
            <div>
              <h2 id={titleId}>{discardConfirmation.title}</h2>
              <p id={descriptionId}>{discardConfirmation.description}</p>
            </div>
            <ToolButton
              label={t("actions.close")}
              palette={palette}
              onClick={discardConfirmation.onCancel}
            >
              <LocalIcon name="cross" size={16} />
            </ToolButton>
          </header>
          <footer className="icedr-confirmation-actions">
            <button onClick={discardConfirmation.onCancel} type="button">
              <span>{t("actions.cancel")}</span>
            </button>
            <button data-tone="warning" onClick={discardConfirmation.onConfirm} type="button">
              <LocalIcon name="exclamation" size={15} />
              <span>{discardConfirmation.confirmLabel}</span>
            </button>
          </footer>
        </div>
      ) : <div className="icedr-upload-conflict-frame">
        <header className="icedr-upload-conflict-header">
          <div className="icedr-upload-conflict-title">
            <LocalIcon name="upload" size={18} color={palette.primaryText ?? palette.primaryHover} />
            <h2 id={titleId} style={{ fontSize: "inherit", fontWeight: "inherit", margin: 0 }}>{t("upload.conflictTitle", { count: conflictCount })}</h2>
          </div>
          <ToolButton label={t("app.close")} palette={palette} onClick={onClose}>
            <LocalIcon name="cross" size={17} />
          </ToolButton>
        </header>

        <div className="icedr-upload-conflict-files" role="group" aria-label={t("upload.conflictFiles")}>
          {visibleNames.map((name) => (
            <span className="icedr-truncate" key={name}>{name}</span>
          ))}
          {hiddenCount > 0 ? <span>{t("upload.conflictMore", { count: hiddenCount })}</span> : null}
        </div>

        <div className="icedr-upload-conflict-options">
          {conflictOptions.map((option) => (
            <button
              className="icedr-upload-conflict-option"
              data-recommended={option.recommended ? "true" : undefined}
              data-tone={option.tone}
              key={option.key}
              onClick={() => onSelect(option.key)}
              type="button"
            >
              <LocalIcon name={option.icon} size={17} />
              <span>{t(`upload.conflict.${option.key}`)}</span>
            </button>
          ))}
        </div>
      </div>}
    </AppDialogShell>
  );
}
