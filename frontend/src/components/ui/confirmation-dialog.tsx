"use client";

import { useId, useState, type ReactNode } from "react";
import type { LocalIconName, Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import { AppInput } from "./app-input";
import { AppDialogShell } from "./app-dialog-shell";
import { LocalIcon } from "./app-icon";
import { ToolButton } from "./tool-button";

export type ConfirmationDialogProps = {
  confirmationValue?: string;
  description: string;
  icon?: LocalIconName;
  isPending?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  open: boolean;
  palette: Palette;
  supportingContent?: ReactNode;
  title: string;
  confirmLabel: string;
  tone?: "accent" | "danger" | "warning";
};

export function ConfirmationDialog({
  confirmationValue,
  confirmLabel,
  description,
  icon,
  isPending = false,
  onClose,
  onConfirm,
  open,
  palette,
  supportingContent,
  title,
  tone = "danger",
}: ConfirmationDialogProps) {
  const t = useTranslations();
  const descriptionId = useId();
  const titleId = useId();
  const [confirmation, setConfirmation] = useState("");
  const requiresConfirmation = Boolean(confirmationValue);
  const confirmed = !requiresConfirmation || confirmation === confirmationValue;

  const closeDialog = () => {
    if (isPending) return;
    setConfirmation("");
    onClose();
  };

  const confirmAction = () => {
    if (!confirmed || isPending) return;
    setConfirmation("");
    onConfirm();
  };

  return (
    <AppDialogShell
      aria-describedby={descriptionId}
      aria-labelledby={titleId}
      className="icedr-confirmation-dialog"
      isDismissable={!isPending}
      isKeyboardDismissDisabled={isPending}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isPending) closeDialog();
      }}
      open={open}
      palette={palette}
      role="alertdialog"
      size="sm"
    >
      <div className="icedr-confirmation-frame" data-tone={tone}>
        <div className="icedr-confirmation-main">
          <header className="icedr-confirmation-header">
            <span className="icedr-confirmation-icon" aria-hidden="true">
              <LocalIcon name={icon ?? "exclamation"} size={18} />
            </span>
            <div className="icedr-confirmation-copy">
              <h2 id={titleId}>{title}</h2>
              <p id={descriptionId}>{description}</p>
            </div>
            <ToolButton
              disabled={isPending}
              label={t("actions.close")}
              palette={palette}
              size="sm"
              visual="quiet"
              onClick={closeDialog}
            >
              <LocalIcon name="cross" size={16} />
            </ToolButton>
          </header>

          {supportingContent ? (
            <div className="icedr-confirmation-supporting-content">
              {supportingContent}
            </div>
          ) : null}

          {confirmationValue ? (
            <label className="icedr-confirmation-field">
              <span>{t("admin.confirmName", { name: confirmationValue })}</span>
              <AppInput
                autoComplete="off"
                autoFocus
                palette={palette}
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </label>
          ) : null}
        </div>

        <footer className="icedr-confirmation-actions">
          <button
            autoFocus={!requiresConfirmation}
            className="icedr-btn"
            data-labeled="true"
            data-size="md"
            data-tone="neutral"
            data-visual="surface"
            disabled={isPending}
            onClick={closeDialog}
            type="button"
          >
            <span className="icedr-btn-label">{t("actions.cancel")}</span>
          </button>
          <button
            className="icedr-btn"
            data-labeled="true"
            data-size="md"
            data-tone={tone}
            data-visual="solid"
            disabled={!confirmed || isPending}
            onClick={confirmAction}
            type="button"
          >
            <LocalIcon name={icon ?? (tone === "danger" ? "trash" : "exclamation")} size={15} />
            <span className="icedr-btn-label">{confirmLabel}</span>
          </button>
        </footer>
      </div>
    </AppDialogShell>
  );
}
