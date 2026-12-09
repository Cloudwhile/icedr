"use client";

import { useId, useState, type FormEvent } from "react";
import { ActionButton } from "@/components/ui/action-button";
import {
  AppDialogBody,
  AppDialogFooter,
  AppDialogHeader,
  AppDialogHeaderBadge,
  AppDialogShell,
  AppDialogTitle,
} from "@/components/ui/app-dialog-shell";
import type { Palette, ThemeMode } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import type { FileTagColor, FileTagItem } from "@/lib/drive-api";
import { LocalIcon, ToolButton } from "@/views/drive/drive-primitives";
import { FILE_TAG_COLORS } from "./file-tag-colors";

export type FileTagManageDialogProps = {
  canCreateTags?: boolean;
  canManageTags?: boolean;
  onClose: () => void;
  onCreateTag: (input: { color: FileTagColor; name: string }) => Promise<boolean>;
  onDeleteTag: (tagId: string) => Promise<boolean>;
  onMergeTag: (sourceTagId: string, targetTagId: string) => Promise<boolean>;
  onUpdateTag: (
    tagId: string,
    input: { color: FileTagColor; name: string },
  ) => Promise<boolean>;
  open: boolean;
  palette: Palette;
  tags: FileTagItem[];
  themeMode?: ThemeMode;
};

export function FileTagManageDialog({
  canCreateTags = true,
  canManageTags = true,
  onClose,
  onCreateTag,
  onDeleteTag,
  onMergeTag,
  onUpdateTag,
  open,
  palette,
  tags,
  themeMode,
}: FileTagManageDialogProps) {
  const t = useTranslations();
  const titleId = useId();
  const subtitleId = useId();
  const createInputId = useId();
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<FileTagColor>("blue");
  const [creating, setCreating] = useState(false);

  const [editingTag, setEditingTag] = useState<{
    color: FileTagColor;
    id: string;
    name: string;
  } | null>(null);
  const [mergingTag, setMergingTag] = useState<{
    sourceId: string;
    targetId: string;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyTagId, setBusyTagId] = useState<string | null>(null);

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    try {
      const ok = await onCreateTag({ color: newColor, name: trimmed });
      if (ok) {
        setNewName("");
        setNewColor("blue");
      }
    } finally {
      setCreating(false);
    }
  };

  const handleSaveEdit = async (tagId: string) => {
    if (!editingTag || editingTag.id !== tagId || busyTagId) return;
    const trimmed = editingTag.name.trim();
    if (!trimmed) return;
    setBusyTagId(tagId);
    try {
      const ok = await onUpdateTag(tagId, {
        color: editingTag.color,
        name: trimmed,
      });
      if (ok) {
        setEditingTag((current) => (current?.id === tagId ? null : current));
      }
    } finally {
      setBusyTagId((current) => (current === tagId ? null : current));
    }
  };

  const handleConfirmMerge = async (sourceTagId: string) => {
    if (
      !mergingTag ||
      mergingTag.sourceId !== sourceTagId ||
      !mergingTag.targetId ||
      busyTagId
    ) {
      return;
    }
    setBusyTagId(sourceTagId);
    try {
      const ok = await onMergeTag(sourceTagId, mergingTag.targetId);
      if (ok) {
        setMergingTag((current) =>
          current?.sourceId === sourceTagId ? null : current,
        );
      }
    } finally {
      setBusyTagId((current) => (current === sourceTagId ? null : current));
    }
  };

  const handleConfirmDelete = async (tagId: string) => {
    if (busyTagId) return;
    setBusyTagId(tagId);
    try {
      const ok = await onDeleteTag(tagId);
      if (ok) {
        setConfirmDeleteId((current) => (current === tagId ? null : current));
      }
    } finally {
      setBusyTagId((current) => (current === tagId ? null : current));
    }
  };

  return (
    <AppDialogShell
      aria-describedby={subtitleId}
      aria-labelledby={titleId}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      open={open}
      palette={palette}
      scroll="inside"
      size="md"
      themeMode={themeMode}
    >
      <AppDialogHeader>
        <div style={{ alignItems: "center", display: "flex", gap: 10 }}>
          <AppDialogHeaderBadge tone="accent">
            <LocalIcon name="tag" size={16} />
          </AppDialogHeaderBadge>
          <div>
            <AppDialogTitle id={titleId}>
              {t("tags.manageTitle")}
            </AppDialogTitle>
            <p className="drive-tag-dialog-subtitle" id={subtitleId}>
              {t("tags.manageSubtitle")}
            </p>
          </div>
        </div>
        <ToolButton label={t("actions.close")} onClick={onClose} palette={palette}>
          <LocalIcon name="cross" size={16} />
        </ToolButton>
      </AppDialogHeader>

      <AppDialogBody className="drive-tag-dialog-body">
        {canCreateTags ? (
          <form className="drive-tag-create-form" onSubmit={(event) => void handleCreate(event)}>
            <div className="drive-tag-create-row">
              <input
                aria-label={t("tags.create")}
                className="drive-tag-text-input"
                id={createInputId}
                maxLength={40}
                onChange={(event) => setNewName(event.target.value)}
                placeholder={t("tags.namePlaceholder")}
                type="text"
                value={newName}
              />
              <ActionButton
                disabled={creating || !newName.trim()}
                icon={<LocalIcon name="plus" size={15} />}
                palette={palette}
                tone="primary"
                type="submit"
              >
                {t("tags.create")}
              </ActionButton>
            </div>
            <TagColorPicker
              label={t("tags.colorLabel")}
              onChange={setNewColor}
              value={newColor}
            />
          </form>
        ) : null}

        {tags.length === 0 ? (
          <p className="drive-tags-bar-empty">{t("tags.empty")}</p>
        ) : (
          <div className="drive-tag-manage-list">
            {tags.map((tag) => {
              const isEditing = editingTag?.id === tag.id;
              const isMerging = mergingTag?.sourceId === tag.id;
              const isConfirmingDelete = confirmDeleteId === tag.id;
              const isBusy = busyTagId === tag.id;
              const hasBusyOperation = busyTagId !== null;
              const mergeTargets = tags.filter((candidate) => candidate.id !== tag.id);

              return (
                <div
                  className="drive-tag-manage-row"
                  data-tag-color={tag.color}
                  key={tag.id}
                >
                  <div className="drive-tag-manage-main">
                    <div className="drive-tag-manage-identity">
                      <span aria-hidden="true" className="drive-tag-dot" />
                      <strong className="icedr-truncate">{tag.name}</strong>
                      <span className="drive-tag-manage-count">
                        {t("tags.itemCount", { count: tag.itemCount })}
                      </span>
                    </div>

                    {canManageTags ? (
                      <div className="drive-tag-manage-actions">
                        <ToolButton
                          aria-label={t("tags.editAria", { name: tag.name })}
                          disabled={hasBusyOperation}
                          label={t("actions.edit")}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            setMergingTag(null);
                            setEditingTag(
                              isEditing
                                ? null
                                : {
                                    color: tag.color,
                                    id: tag.id,
                                    name: tag.name,
                                  },
                            );
                          }}
                          palette={palette}
                          showLabel
                          size="sm"
                          visual="surface"
                        >
                          <LocalIcon name="pencil" size={14} />
                        </ToolButton>

                        {mergeTargets.length > 0 ? (
                          <ToolButton
                            aria-label={t("tags.mergeAria", { name: tag.name })}
                            disabled={hasBusyOperation}
                            label={t("tags.merge")}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setEditingTag(null);
                              setMergingTag(
                                isMerging
                                  ? null
                                  : {
                                      sourceId: tag.id,
                                      targetId: mergeTargets[0]?.id ?? "",
                                    },
                              );
                            }}
                            palette={palette}
                            showLabel
                            size="sm"
                            visual="surface"
                          >
                            <LocalIcon name="transfer" size={14} />
                          </ToolButton>
                        ) : null}

                        {isConfirmingDelete ? (
                          <>
                            <ToolButton
                              disabled={hasBusyOperation}
                              isPending={isBusy}
                              label={t("tags.deleteConfirm")}
                              onClick={() => void handleConfirmDelete(tag.id)}
                              palette={palette}
                              showLabel
                              size="sm"
                              tone="danger"
                              visual="solid"
                            >
                              <LocalIcon name="trash" size={14} />
                            </ToolButton>
                            <ToolButton
                              disabled={hasBusyOperation}
                              label={t("actions.cancel")}
                              onClick={() => setConfirmDeleteId(null)}
                              palette={palette}
                              showLabel
                              size="sm"
                              visual="surface"
                            >
                              <LocalIcon name="cross" size={14} />
                            </ToolButton>
                          </>
                        ) : (
                          <ToolButton
                            aria-label={t("tags.deleteAria", { name: tag.name })}
                            disabled={hasBusyOperation}
                            label={t("actions.delete")}
                            onClick={() => {
                              setEditingTag(null);
                              setMergingTag(null);
                              setConfirmDeleteId(tag.id);
                            }}
                            palette={palette}
                            showLabel
                            size="sm"
                            tone="danger"
                            visual="surface"
                          >
                            <LocalIcon name="trash" size={14} />
                          </ToolButton>
                        )}
                      </div>
                    ) : null}
                  </div>

                  {isEditing && editingTag ? (
                    <div className="drive-tag-manage-subpanel">
                      <div className="drive-tag-create-row">
                        <input
                          aria-label={t("tags.editAria", { name: tag.name })}
                          className="drive-tag-text-input"
                          maxLength={40}
                          onChange={(event) =>
                            setEditingTag((current) =>
                              current
                                ? { ...current, name: event.target.value }
                                : current,
                            )
                          }
                          type="text"
                          value={editingTag.name}
                        />
                        <div style={{ display: "flex", gap: 6 }}>
                          <ToolButton
                            disabled={isBusy || !editingTag.name.trim()}
                            isPending={isBusy}
                            label={t("actions.save")}
                            onClick={() => void handleSaveEdit(tag.id)}
                            palette={palette}
                            showLabel
                            size="sm"
                            tone="accent"
                            visual="solid"
                          >
                            <LocalIcon name="tick" size={14} />
                          </ToolButton>
                          <ToolButton
                            disabled={isBusy}
                            label={t("actions.cancel")}
                            onClick={() => setEditingTag(null)}
                            palette={palette}
                            showLabel
                            size="sm"
                            visual="surface"
                          >
                            <LocalIcon name="cross" size={14} />
                          </ToolButton>
                        </div>
                      </div>
                      <TagColorPicker
                        label={t("tags.colorLabel")}
                        onChange={(color) =>
                          setEditingTag((current) =>
                            current ? { ...current, color } : current,
                          )
                        }
                        value={editingTag.color}
                      />
                    </div>
                  ) : null}

                  {isMerging && mergingTag ? (
                    <div className="drive-tag-manage-subpanel">
                      <span className="drive-node-tags-caption">
                        {t("tags.mergeHint", { source: tag.name })}
                      </span>
                      <div className="drive-tag-merge-controls">
                        <select
                          aria-label={t("tags.mergeInto")}
                          className="drive-tag-select"
                          onChange={(event) =>
                            setMergingTag((current) =>
                              current
                                ? { ...current, targetId: event.target.value }
                                : current,
                            )
                          }
                          value={mergingTag.targetId}
                        >
                          {mergeTargets.map((candidate) => (
                            <option key={candidate.id} value={candidate.id}>
                              {candidate.name} ({candidate.itemCount})
                            </option>
                          ))}
                        </select>
                        <ToolButton
                          disabled={isBusy || !mergingTag.targetId}
                          isPending={isBusy}
                          label={t("tags.mergeConfirm")}
                          onClick={() => void handleConfirmMerge(tag.id)}
                          palette={palette}
                          showLabel
                          size="sm"
                          tone="accent"
                          visual="solid"
                        >
                          <LocalIcon name="tick" size={14} />
                        </ToolButton>
                        <ToolButton
                          disabled={isBusy}
                          label={t("actions.cancel")}
                          onClick={() => setMergingTag(null)}
                          palette={palette}
                          showLabel
                          size="sm"
                          visual="surface"
                        >
                          <LocalIcon name="cross" size={14} />
                        </ToolButton>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </AppDialogBody>

      <AppDialogFooter>
        <ActionButton onClick={onClose} palette={palette} tone="surface">
          {t("actions.close")}
        </ActionButton>
      </AppDialogFooter>
    </AppDialogShell>
  );
}

function TagColorPicker({
  label,
  onChange,
  value,
}: {
  label: string;
  onChange: (color: FileTagColor) => void;
  value: FileTagColor;
}) {
  const t = useTranslations();
  return (
    <div aria-label={label} className="drive-tag-color-picker" role="group">
      {FILE_TAG_COLORS.map((color) => (
        <button
          aria-label={t(`tags.color.${color}`)}
          aria-pressed={value === color}
          className="drive-tag-color-swatch"
          data-tag-color={color}
          key={color}
          onClick={() => onChange(color)}
          type="button"
        >
          <span aria-hidden="true" className="drive-tag-dot" />
        </button>
      ))}
    </div>
  );
}
