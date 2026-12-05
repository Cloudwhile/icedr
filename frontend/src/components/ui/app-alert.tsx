"use client";

import type { HTMLAttributes, ReactNode } from "react";
import type { LocalIconName } from "@/features/file/model";
import { LocalIcon } from "./app-icon";
import { cn } from "./cn";

export type AppAlertTone = "neutral" | "info" | "success" | "warning" | "danger";

export type AppAlertProps = Omit<HTMLAttributes<HTMLDivElement>, "title"> & {
  actions?: ReactNode;
  children?: ReactNode;
  compact?: boolean;
  icon?: LocalIconName;
  title?: ReactNode;
  tone?: AppAlertTone;
};

function getAlertIcon(tone: AppAlertTone): LocalIconName {
  if (tone === "success") return "tick";
  if (tone === "warning" || tone === "danger") return "exclamation";
  return "info";
}

export function AppAlert({
  actions,
  children,
  className,
  compact = false,
  icon,
  role,
  title,
  tone = "info",
  ...props
}: AppAlertProps) {
  const resolvedRole = role ?? (tone === "danger" ? "alert" : "status");

  return (
    <div
      className={cn("icedr-alert", className)}
      data-compact={compact ? "true" : undefined}
      data-tone={tone}
      role={resolvedRole}
      {...props}
    >
      <span className="icedr-alert-icon" aria-hidden="true">
        <LocalIcon name={icon ?? getAlertIcon(tone)} size={16} />
      </span>
      <div className="icedr-alert-content">
        {title ? <div className="icedr-alert-title">{title}</div> : null}
        {children ? (
          <div className={title ? "icedr-alert-body" : "icedr-alert-body-solo"}>
            {children}
          </div>
        ) : null}
      </div>
      {actions ? <div className="icedr-alert-actions">{actions}</div> : null}
    </div>
  );
}
