"use client";

import { ActionButton } from "@/components/ui/action-button";
import type { Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import type { FileTagItem } from "@/lib/drive-api";
import { LocalIcon } from "@/views/drive/drive-primitives";

export type DriveTagsBarProps = {
  activeTagId: string | null;
  allTaggedCount: number;
  canCreateTags?: boolean;
  canManageTags?: boolean;
  onOpenCreate: () => void;
  onOpenManage: () => void;
  onSelectTag: (tagId: string | null) => void;
  palette: Palette;
  tags: FileTagItem[];
};

export function DriveTagsBar({
  activeTagId,
  allTaggedCount,
  canCreateTags = true,
  canManageTags = true,
  onOpenCreate,
  onOpenManage,
  onSelectTag,
  palette,
  tags,
}: DriveTagsBarProps) {
  const t = useTranslations();

  return (
    <section
      aria-label={t("tags.sectionTitle")}
      className="drive-tags-bar"
    >
      <div className="drive-tags-bar-pills">
        <button
          aria-pressed={activeTagId === null}
          className="drive-tag-filter-pill"
          onClick={() => onSelectTag(null)}
          type="button"
        >
          <LocalIcon name="tag" size={13} />
          <span className="icedr-truncate">{t("tags.allTagged")}</span>
          <span className="drive-tag-filter-count">{allTaggedCount}</span>
        </button>

        {tags.length === 0 ? (
          <span className="drive-tags-bar-empty">{t("tags.empty")}</span>
        ) : (
          tags.map((tag) => {
            const active = activeTagId === tag.id;
            return (
              <button
                aria-pressed={active}
                className="drive-tag-filter-pill"
                data-tag-color={tag.color}
                key={tag.id}
                onClick={() => onSelectTag(active ? null : tag.id)}
                type="button"
              >
                <span aria-hidden="true" className="drive-tag-dot" />
                <span className="icedr-truncate">{tag.name}</span>
                <span className="drive-tag-filter-count">{tag.itemCount}</span>
              </button>
            );
          })
        )}
      </div>

      {canCreateTags || canManageTags ? (
        <div className="drive-tags-bar-actions">
          {canCreateTags ? (
            <ActionButton
              icon={<LocalIcon name="plus" size={15} />}
              onClick={onOpenCreate}
              palette={palette}
              tone="primary"
            >
              {t("tags.create")}
            </ActionButton>
          ) : null}
          {canManageTags ? (
            <ActionButton
              icon={<LocalIcon name="slider" size={15} />}
              onClick={onOpenManage}
              palette={palette}
              tone="surface"
            >
              {t("tags.manage")}
            </ActionButton>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
