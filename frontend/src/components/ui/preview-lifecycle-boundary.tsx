import type { ReactNode } from "react";
import { LoadingSpinner } from "@/components/common/ui/loading-state";
import { useTranslations } from "@/i18n/react";
import type { Palette } from "@/features/file/model";
import type { PreviewIntentResponse } from "@/features/file/actions";
import {
  canExecuteTaskRetry,
  resolveTaskLifecycleStatus,
} from "@/features/file/task-lifecycle";
import {
  getPreviewStatusMessageKey,
  getPreviewTitleMessageKey,
} from "@/features/file/preview-status";
import { getDriveApiErrorMessage } from "@/lib/drive-api";
import { LocalIcon } from "./app-icon";
import { ToolButton } from "./tool-button";

type PreviewLifecycleBoundaryProps = {
  children: ReactNode;
  error?: unknown;
  intent: PreviewIntentResponse | null;
  loading: boolean;
  onDownload?: () => void;
  onRetry?: () => void;
  optimisticReady?: boolean;
  palette: Palette;
};

export function PreviewLifecycleBoundary({
  children,
  error,
  intent,
  loading,
  onDownload,
  onRetry,
  optimisticReady = false,
  palette,
}: PreviewLifecycleBoundaryProps) {
  const t = useTranslations();
  const status = intent ? resolveTaskLifecycleStatus(intent) : null;
  const failed = status === "failed" || status === "expired";
  const unsupported = intent?.capability.supported === false;
  const previewReady =
    (status === "completed" && !unsupported) ||
    (optimisticReady && !error && !failed && !unsupported);

  if (previewReady) return children;
  const title = error
    ? t("preview.loadFailedTitle")
    : intent
      ? failed || unsupported
        ? t(getPreviewTitleMessageKey(intent, intent.capability))
        : t("preview.title")
      : t("preview.title");
  const message = error
    ? getDriveApiErrorMessage(error, t, { fallbackKey: "preview.contentLoadFailed" })
    : intent
      ? t(getPreviewStatusMessageKey(intent, intent.capability))
      : t("app.loading");
  const polling = loading || status === "pending" || status === "running";
  const canRetry = Boolean(
    (error && onRetry) || (intent && canExecuteTaskRetry(intent, Boolean(onRetry))),
  );
  const showDownload = Boolean(!polling && onDownload && (failed || unsupported || Boolean(error)));

  return (
    <div
      aria-live="polite"
      className="icedr-preview-lifecycle"
      data-status={status ?? (error ? "failed" : "pending")}
      role={failed || error ? "alert" : "status"}
    >
      <span className="icedr-preview-lifecycle-icon" aria-hidden="true">
        {polling ? (
          <LoadingSpinner palette={palette} size={28} />
        ) : (
          <LocalIcon
            color={failed || error ? palette.danger : palette.primaryHover}
            name={failed || error ? "exclamation" : "visible"}
            size={30}
          />
        )}
      </span>
      <strong>{title}</strong>
      <span>{message}</span>
      {canRetry || showDownload ? (
        <div className="icedr-preview-lifecycle-actions">
          {canRetry ? (
            <ToolButton
              label={t("transfers.retry")}
              onClick={onRetry}
              palette={palette}
              showLabel
              tone={showDownload ? "neutral" : "accent"}
              visual={showDownload ? "surface" : "solid"}
            >
              <LocalIcon name="refresh" size={17} />
            </ToolButton>
          ) : null}
          {showDownload ? (
            <ToolButton
              label={t("actions.download")}
              onClick={onDownload}
              palette={palette}
              showLabel
              tone="accent"
              visual="solid"
            >
              <LocalIcon name="download" size={17} />
            </ToolButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
