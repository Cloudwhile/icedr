"use client";

import { useId } from "react";
import type { Palette } from "@/features/file/model";
import { AppAlert } from "@/components/ui/app-alert";
import {
  AppDialogFooter,
  AppDialogShell,
  AppDialogTitle,
} from "@/components/ui/app-dialog-shell";
import { LocalIcon } from "@/components/ui/app-icon";
import { ToolButton } from "@/components/ui/tool-button";
import "./unsaved-changes-dialog.css";

export type UnsavedChangesDialogLabels = {
  cancel: string;
  description: string;
  discard: string;
  discardFailed?: string;
  save: string;
  saveFailed: string;
  title: string;
};

export type UnsavedChangesDialogAction = "discard" | "save";

export function UnsavedChangesDialog({
  error,
  labels,
  onCancel,
  onDiscard,
  onOpenChange,
  onSave,
  open,
  palette,
  pendingAction,
}: {
  error?: string | null;
  labels: UnsavedChangesDialogLabels;
  onCancel: () => void;
  onDiscard: () => void;
  onOpenChange?: (open: boolean) => void;
  onSave: () => void;
  open: boolean;
  palette: Palette;
  pendingAction: UnsavedChangesDialogAction | null;
}) {
  const isPending = pendingAction !== null;
  const titleId = useId();
  const descriptionId = useId();

  return (
    <AppDialogShell
      aria-describedby={descriptionId}
      aria-labelledby={titleId}
      className="admin-unsaved-changes-dialog"
      isDismissable={!isPending}
      isKeyboardDismissDisabled={isPending}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isPending) return;
        onOpenChange?.(nextOpen);
        if (!nextOpen && !isPending) onCancel();
      }}
      open={open}
      palette={palette}
      role="alertdialog"
      size="md"
    >
      <div className="admin-unsaved-changes-frame">
        <div className="admin-unsaved-changes-main">
          <div className="admin-unsaved-changes-header">
            <span className="admin-unsaved-changes-symbol" aria-hidden="true">
              <LocalIcon name="exclamation" size={18} />
            </span>
            <div className="admin-unsaved-changes-copy">
              <AppDialogTitle id={titleId}>{labels.title}</AppDialogTitle>
              <p id={descriptionId}>{labels.description}</p>
            </div>
          </div>

          {error ? (
            <div className="admin-unsaved-changes-error-wrap">
              <AppAlert compact tone="danger">
                {error}
              </AppAlert>
            </div>
          ) : null}
        </div>

        <AppDialogFooter className="icedr-dialog-footer-split admin-unsaved-changes-actions">
          <ToolButton
            autoFocus
            showLabel
            disabled={isPending}
            label={labels.cancel}
            onClick={onCancel}
            palette={palette}
            size="md"
            visual="surface"
          />
          <span className="icedr-dialog-footer-group admin-unsaved-changes-primary-actions">
            <ToolButton
              showLabel
              disabled={isPending}
              isPending={pendingAction === "discard"}
              label={labels.discard}
              onClick={onDiscard}
              palette={palette}
              size="md"
              tone="danger"
              visual="surface"
            >
              <LocalIcon name="undo" size={15} />
            </ToolButton>
            <ToolButton
              showLabel
              disabled={isPending}
              isPending={pendingAction === "save"}
              label={labels.save}
              onClick={onSave}
              palette={palette}
              size="md"
              tone="accent"
              visual="solid"
            >
              <LocalIcon name="tick" size={15} />
            </ToolButton>
          </span>
        </AppDialogFooter>
      </div>
    </AppDialogShell>
  );
}
