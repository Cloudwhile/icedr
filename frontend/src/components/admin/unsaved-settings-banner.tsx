"use client";

import { useEffect, useState } from "react";
import type { Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import { AppAlert } from "@/components/ui/app-alert";
import { LocalIcon } from "@/components/ui/app-icon";
import { ToolButton } from "@/components/ui/tool-button";

type UnsavedSettingsBannerProps = {
  dirty: boolean;
  sections: ReadonlyArray<{ id: string; labelKey: string }>;
  dirtySections: Readonly<Record<string, boolean>>;
  onDiscard: () => void;
  onSave: () => Promise<void>;
  palette: Palette;
  pending: boolean;
};

export function UnsavedSettingsBanner({
  dirty,
  sections,
  dirtySections,
  onDiscard,
  onSave,
  palette,
  pending,
}: UnsavedSettingsBannerProps) {
  const t = useTranslations();
  const message = t("admin.unsavedChangesHint", {
    sections: sections
      .filter((section) => dirtySections[section.id])
      .map((section) => t(section.labelKey))
      .join(" · "),
  });
  const [presence, setPresence] = useState({ mounted: dirty, message });

  useEffect(() => {
    const timer = window.setTimeout(
      () => setPresence({ mounted: dirty, message }),
      dirty ? 0 : 160,
    );
    return () => window.clearTimeout(timer);
  }, [dirty, message]);

  if (!dirty && !presence.mounted) return null;

  return (
    <div
      aria-hidden={!dirty || undefined}
      className="drive-platform-unsaved-wrap"
      data-exiting={!dirty || undefined}
      inert={!dirty || undefined}
    >
      <AppAlert
        actions={
          <>
            <ToolButton
              showLabel
              disabled={pending || !dirty}
              label={t("admin.discardAllChanges")}
              onClick={onDiscard}
              palette={palette}
              size="sm"
              visual="surface"
            >
              <LocalIcon name="undo" size={14} />
            </ToolButton>
            <ToolButton
              showLabel
              disabled={pending || !dirty}
              isPending={pending}
              label={t("admin.saveAllChanges")}
              onClick={() => void onSave().catch(() => undefined)}
              palette={palette}
              size="sm"
              tone="accent"
              visual="solid"
            >
              <LocalIcon name="tick" size={14} />
            </ToolButton>
          </>
        }
        compact
        tone="warning"
      >
        {dirty ? message : presence.message}
      </AppAlert>
    </div>
  );
}
