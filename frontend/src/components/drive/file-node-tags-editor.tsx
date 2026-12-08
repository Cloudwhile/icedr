"use client";

import { useState, type FormEvent } from "react";
import type { DriveItem, Palette } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import type { FileTagColor, FileTagItem, FileTagSummary } from "@/lib/drive-api";
import { LocalIcon, ToolButton } from "@/views/drive/drive-primitives";

export type FileNodeTagsEditorProps = {
  availableTags: FileTagItem[];
  item: DriveItem;
  onCreateAndAssignTag?: (
    item: DriveItem,
    input: { color?: FileTagColor; name: string },
  ) => Promise<boolean>;
  onUpdateItemTags?: (item: DriveItem, tagIds: string[]) => Promise<boolean>;
  palette: Palette;
};

export function FileNodeTagsEditor({
  availableTags,
  item,
  onCreateAndAssignTag,
  onUpdateItemTags,
  palette,
}: FileNodeTagsEditorProps) {
  const t = useTranslations();
  const [draftName, setDraftName] = useState("");
  const [saving, setSaving] = useState(false);

  const assignedTags: FileTagSummary[] = item.tags ?? [];
  const assignedIdSet = new Set(assignedTags.map((tag) => tag.id));
  const unassignedTags = availableTags.filter((tag) => !assignedIdSet.has(tag.id));

  const handleAssignExisting = async (tagId: string) => {
    if (!onUpdateItemTags || saving) return;
    setSaving(true);
    try {
      await onUpdateItemTags(item, [...assignedTags.map((tag) => tag.id), tagId]);
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveTag = async (tagId: string) => {
    if (!onUpdateItemTags || saving) return;
    setSaving(true);
    try {
      await onUpdateItemTags(
        item,
        assignedTags.filter((tag) => tag.id !== tagId).map((tag) => tag.id),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleQuickAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed || saving) return;

    const normalizedKey = trimmed.normalize("NFC").toLowerCase();
    const existing = availableTags.find(
      (tag) => tag.name.normalize("NFC").trim().toLowerCase() === normalizedKey,
    );
    if (existing) {
      if (assignedIdSet.has(existing.id)) {
        setDraftName("");
        return;
      }
      setSaving(true);
      try {
        const ok = await onUpdateItemTags?.(item, [
          ...assignedTags.map((tag) => tag.id),
          existing.id,
        ]);
        if (ok) setDraftName("");
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!onCreateAndAssignTag) return;
    setSaving(true);
    try {
      const ok = await onCreateAndAssignTag(item, { name: trimmed });
      if (ok) {
        setDraftName("");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="drive-node-tags-box">
      <div className="drive-node-tags-assigned">
        {assignedTags.length === 0 ? (
          <span className="drive-node-tags-empty">{t("tags.itemNoTags")}</span>
        ) : (
          assignedTags.map((tag) => (
            <span
              className="drive-tag-chip"
              data-tag-color={tag.color}
              key={tag.id}
            >
              <span aria-hidden="true" className="drive-tag-dot" />
              <span className="icedr-truncate">{tag.name}</span>
              {onUpdateItemTags ? (
                <button
                  aria-label={t("tags.removeFromItemAria", {
                    item: item.name,
                    tag: tag.name,
                  })}
                  className="drive-tag-chip-remove"
                  disabled={saving}
                  onClick={() => void handleRemoveTag(tag.id)}
                  type="button"
                >
                  <LocalIcon name="cross" size={12} />
                </button>
              ) : null}
            </span>
          ))
        )}
      </div>

      {unassignedTags.length > 0 && onUpdateItemTags ? (
        <div className="drive-node-tags-available">
          <span className="drive-node-tags-caption">
            {t("tags.availableToAssign")}
          </span>
          <div className="drive-node-tags-available-list">
            {unassignedTags.map((tag) => (
              <button
                aria-label={t("tags.assignToItemAria", {
                  item: item.name,
                  tag: tag.name,
                })}
                className="drive-tag-assign-pill"
                data-tag-color={tag.color}
                disabled={saving}
                key={tag.id}
                onClick={() => void handleAssignExisting(tag.id)}
                type="button"
              >
                <span aria-hidden="true" className="drive-tag-dot" />
                <span className="icedr-truncate">+ {tag.name}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {onCreateAndAssignTag || onUpdateItemTags ? (
        <form
          className="drive-node-tags-quick-form"
          onSubmit={(event) => void handleQuickAdd(event)}
        >
          <input
            aria-label={t("tags.quickAddPlaceholder")}
            className="drive-tag-text-input"
            disabled={saving}
            maxLength={40}
            onChange={(event) => setDraftName(event.target.value)}
            placeholder={t("tags.quickAddPlaceholder")}
            type="text"
            value={draftName}
          />
          <ToolButton
            disabled={saving || !draftName.trim()}
            isPending={saving}
            label={t("tags.add")}
            palette={palette}
            showLabel
            size="sm"
            tone="accent"
            type="submit"
            visual="solid"
          >
            <LocalIcon name="plus" size={14} />
          </ToolButton>
        </form>
      ) : null}
    </div>
  );
}
