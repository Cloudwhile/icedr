"use client";

import { Modal } from "@heroui/react";
import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { cn } from "./cn";
import type { Palette, ThemeMode } from "@/features/file/model";

export type AppDialogShellProps = {
  "aria-describedby"?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  children: ReactNode;
  className?: string;
  containerClassName?: string;
  isDismissable?: boolean;
  isKeyboardDismissDisabled?: boolean;
  onOpenChange?: (open: boolean) => void;
  open: boolean;
  palette: Palette;
  placement?: "auto" | "top" | "center" | "bottom";
  role?: "dialog" | "alertdialog";
  scroll?: "inside" | "outside";
  size?: "xs" | "sm" | "md" | "lg" | "cover" | "full";
  style?: CSSProperties;
  themeMode?: ThemeMode;
};

export function AppDialogShell({
  "aria-describedby": ariaDescribedBy,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  children,
  className,
  containerClassName,
  isDismissable = true,
  isKeyboardDismissDisabled = false,
  onOpenChange,
  open,
  palette,
  placement = "center",
  role = "dialog",
  scroll,
  size,
  style,
  themeMode,
}: AppDialogShellProps) {
  return (
    <Modal.Backdrop
      className="icedr-dialog-backdrop drive-portal-theme"
      isDismissable={isDismissable}
      isKeyboardDismissDisabled={isKeyboardDismissDisabled}
      isOpen={open}
      onOpenChange={onOpenChange}
      style={{ "--dialog-backdrop": palette.backdrop } as CSSProperties}
    >
      <Modal.Container
        className={cn("icedr-dialog-container", containerClassName)}
        placement={placement}
        scroll={scroll}
        size={size}
      >
        <Modal.Dialog
          aria-describedby={ariaDescribedBy}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          className={cn("icedr-dialog", className)}
          data-theme={themeMode}
          role={role}
          style={{
            "--dialog-bg": palette.overlay,
            "--dialog-border": palette.hairlineStrong,
            "--dialog-color": palette.ink,
            "--dialog-shadow": palette.shadowDialog,
            ...style,
          } as CSSProperties}
        >
          {children}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

export function AppDialogHeader({
  className,
  ...props
}: ComponentProps<typeof Modal.Header>) {
  return <Modal.Header className={cn("icedr-dialog-header", className)} {...props} />;
}

export function AppDialogBody({
  className,
  ...props
}: ComponentProps<typeof Modal.Body>) {
  return <Modal.Body className={cn("icedr-dialog-body", className)} {...props} />;
}

export function AppDialogFooter({
  className,
  ...props
}: ComponentProps<typeof Modal.Footer>) {
  return <Modal.Footer className={cn("icedr-dialog-footer", className)} {...props} />;
}

export function AppDialogTitle({
  className,
  ...props
}: ComponentProps<typeof Modal.Heading>) {
  return <Modal.Heading className={cn("icedr-dialog-title", className)} {...props} />;
}

export type AppDialogBadgeTone = "accent" | "danger" | "neutral" | "success" | "warning";

export function AppDialogHeaderBadge({
  children,
  className,
  tone = "accent",
}: {
  children: ReactNode;
  className?: string;
  tone?: AppDialogBadgeTone;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("icedr-dialog-header-badge", className)}
      data-tone={tone}
    >
      {children}
    </span>
  );
}
