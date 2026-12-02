"use client";

import { useId, type CSSProperties } from "react";
import type { Palette } from "@/features/file/model";
import {
  AppDialogBody,
  AppDialogFooter,
  AppDialogHeader,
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
      size="sm"
      style={
        {
          "--admin-unsaved-danger": palette.dangerText ?? palette.danger,
          "--admin-unsaved-error-bg": `color-mix(in srgb, ${palette.danger} 9%, ${palette.overlay})`,
          "--admin-unsaved-hairline": palette.hairline,
          "--admin-unsaved-muted": palette.subtle,
          "--admin-unsaved-warning": palette.warningText ?? palette.warning,
          "--admin-unsaved-warning-bg": `color-mix(in srgb, ${palette.warning} 11%, ${palette.overlay})`,
        } as CSSProperties
      }
    >
      <div className="admin-unsaved-changes-frame">
        <AppDialogHeader className="admin-unsaved-changes-header">
          <span className="admin-unsaved-changes-symbol" aria-hidden="true">
            <LocalIcon name="exclamation" size={18} />
          </span>
          <AppDialogTitle className="admin-unsaved-changes-title" id={titleId}>
            {labels.title}
          </AppDialogTitle>
        </AppDialogHeader>

        <AppDialogBody className="admin-unsaved-changes-body">
          <p id={descriptionId}>{labels.description}</p>
          {error ? (
            <p className="admin-unsaved-changes-error" role="alert">
              <LocalIcon name="exclamation" size={15} />
              <span>{error}</span>
            </p>
          ) : null}
        </AppDialogBody>

        <AppDialogFooter className="admin-unsaved-changes-actions">
          <ToolButton showLabel
            disabled={isPending}
            label={labels.cancel}
            onClick={onCancel}
            palette={palette}
            visual="surface"
          />
          <span className="admin-unsaved-changes-primary-actions">
            <ToolButton showLabel
              disabled={isPending}
              isPending={pendingAction === "discard"}
              label={labels.discard}
              onClick={onDiscard}
              palette={palette}
              tone="danger"
              visual="surface"
            >
              <LocalIcon name="undo" size={17} />
            </ToolButton>
            <ToolButton showLabel
              disabled={isPending}
              isPending={pendingAction === "save"}
              label={labels.save}
              onClick={onSave}
              palette={palette}
              tone="accent"
              visual="solid"
            >
              <LocalIcon name="tick" size={17} />
            </ToolButton>
          </span>
        </AppDialogFooter>
      </div>
    </AppDialogShell>
  );
}
