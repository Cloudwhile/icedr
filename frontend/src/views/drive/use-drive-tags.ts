"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { mapFileNodeToDriveItem } from "@/features/file/mappers";
import type { DriveItem } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import {
  createFileTag,
  deleteFileTag,
  fetchFileTags,
  mergeFileTag,
  updateFileNodeTags,
  updateFileTag,
  type DriveSpaceScope,
  type FileTagColor,
  type FileTagItem,
} from "@/lib/drive-api";
import type { WorkspaceNotificationTone } from "@/components/ui/workspace-notification-store";

export function useDriveTagSelection(
  workspaceId: string | null,
  spaceScope: DriveSpaceScope,
) {
  const [selection, setSelection] = useState<{
    scopeKey: string;
    tagId: string | null;
  }>({
    scopeKey: "",
    tagId: null,
  });
  const currentScopeKey = `${workspaceId ?? ""}:${spaceScope}`;
  const selectedTagId =
    selection.scopeKey === currentScopeKey ? selection.tagId : null;
  const setActiveTagId = useCallback(
    (tagId: string | null) => {
      setSelection({
        scopeKey: currentScopeKey,
        tagId,
      });
    },
    [currentScopeKey],
  );
  return { selectedTagId, setActiveTagId };
}

type UseDriveTagsOptions = {
  driveItems: DriveItem[];
  getApiFeedback: (
    error: unknown,
    fallbackKey?: string,
    scope?: "form" | "global" | "share",
  ) => string;
  refreshDriveItems: () => Promise<unknown>;
  retrySearch: () => void;
  selectedTagId: string | null;
  serverSearchActive: boolean;
  setActiveTagId: (tagId: string | null) => void;
  setDriveItems: Dispatch<SetStateAction<DriveItem[]>>;
  showFeedback: (message: string, tone: WorkspaceNotificationTone) => void;
  spaceScope: DriveSpaceScope;
  workspaceId: string | null;
};

export function useDriveTags({
  driveItems,
  getApiFeedback,
  refreshDriveItems,
  retrySearch,
  selectedTagId,
  serverSearchActive,
  setActiveTagId,
  setDriveItems,
  showFeedback,
  spaceScope,
  workspaceId,
}: UseDriveTagsOptions) {
  const t = useTranslations();
  const [fileTags, setFileTags] = useState<FileTagItem[]>([]);
  const [tagManageOpen, setTagManageOpen] = useState(false);

  const activeTagId =
    selectedTagId && fileTags.some((tag) => tag.id === selectedTagId)
      ? selectedTagId
      : null;

  const allTaggedCount = useMemo(
    () => driveItems.filter((item) => (item.tags?.length ?? 0) > 0).length,
    [driveItems],
  );

  const refreshFileTags = useCallback(
    async (
      targetWorkspaceId = workspaceId,
      targetSpaceScope = spaceScope,
    ) => {
      if (!targetWorkspaceId) {
        setFileTags([]);
        return [];
      }
      try {
        const nextTags = await fetchFileTags({
          spaceScope: targetSpaceScope,
          workspaceId: targetWorkspaceId,
        });
        setFileTags(nextTags);
        return nextTags;
      } catch {
        return [];
      }
    },
    [spaceScope, workspaceId],
  );

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    void fetchFileTags({ spaceScope, workspaceId })
      .then((nextTags) => {
        if (cancelled) return;
        setFileTags(nextTags);
        if (
          selectedTagId &&
          !nextTags.some((tag) => tag.id === selectedTagId)
        ) {
          setActiveTagId(null);
        }
      })
      .catch(() => {
        if (!cancelled) setFileTags([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTagId, setActiveTagId, spaceScope, workspaceId]);

  const handleCreateTag = useCallback(
    async (input: { color: FileTagColor; name: string }): Promise<boolean> => {
      if (!workspaceId) return false;
      try {
        await createFileTag({
          color: input.color,
          name: input.name,
          spaceScope,
          workspaceId,
        });
        await refreshFileTags();
        showFeedback(t("tags.created"), "success");
        return true;
      } catch (error) {
        showFeedback(getApiFeedback(error, "errors.unknown", "form"), "error");
        return false;
      }
    },
    [getApiFeedback, refreshFileTags, showFeedback, spaceScope, t, workspaceId],
  );

  const handleUpdateTag = useCallback(
    async (
      tagId: string,
      input: { color: FileTagColor; name: string },
    ): Promise<boolean> => {
      try {
        await updateFileTag(tagId, input);
        await Promise.all([refreshFileTags(), refreshDriveItems()]);
        showFeedback(t("tags.updated"), "success");
        return true;
      } catch (error) {
        showFeedback(getApiFeedback(error, "errors.unknown", "form"), "error");
        return false;
      }
    },
    [getApiFeedback, refreshDriveItems, refreshFileTags, showFeedback, t],
  );

  const handleDeleteTag = useCallback(
    async (tagId: string): Promise<boolean> => {
      try {
        await deleteFileTag(tagId);
        if (selectedTagId === tagId) {
          setActiveTagId(null);
        }
        await Promise.all([refreshFileTags(), refreshDriveItems()]);
        showFeedback(t("tags.deleted"), "success");
        return true;
      } catch (error) {
        showFeedback(getApiFeedback(error), "error");
        return false;
      }
    },
    [
      getApiFeedback,
      refreshDriveItems,
      refreshFileTags,
      selectedTagId,
      setActiveTagId,
      showFeedback,
      t,
    ],
  );

  const handleMergeTag = useCallback(
    async (sourceTagId: string, targetTagId: string): Promise<boolean> => {
      try {
        await mergeFileTag(sourceTagId, targetTagId);
        if (selectedTagId === sourceTagId) {
          setActiveTagId(targetTagId);
        }
        await Promise.all([refreshFileTags(), refreshDriveItems()]);
        showFeedback(t("tags.merged"), "success");
        return true;
      } catch (error) {
        showFeedback(getApiFeedback(error, "errors.unknown", "form"), "error");
        return false;
      }
    },
    [
      getApiFeedback,
      refreshDriveItems,
      refreshFileTags,
      selectedTagId,
      setActiveTagId,
      showFeedback,
      t,
    ],
  );

  const applyUpdatedNode = useCallback(
    (updatedItem: DriveItem, previousShared: boolean) => {
      setDriveItems((current) =>
        current.map((candidate) =>
          candidate.id === updatedItem.id
            ? { ...updatedItem, shared: previousShared }
            : candidate,
        ),
      );
      if (serverSearchActive) {
        retrySearch();
      }
    },
    [retrySearch, serverSearchActive, setDriveItems],
  );

  const handleUpdateItemTags = useCallback(
    async (item: DriveItem, tagIds: string[]): Promise<boolean> => {
      try {
        const updatedNode = await updateFileNodeTags(item.id, tagIds);
        const mapped = mapFileNodeToDriveItem(updatedNode);
        applyUpdatedNode(
          {
            ...mapped,
            tags: updatedNode.tags ?? [],
          },
          item.shared,
        );
        await refreshFileTags();
        showFeedback(t("tags.itemUpdated"), "success");
        return true;
      } catch (error) {
        showFeedback(getApiFeedback(error), "error");
        return false;
      }
    },
    [applyUpdatedNode, getApiFeedback, refreshFileTags, showFeedback, t],
  );

  const handleCreateAndAssignTag = useCallback(
    async (
      item: DriveItem,
      input: { color?: FileTagColor; name: string },
    ): Promise<boolean> => {
      if (!workspaceId) return false;
      try {
        const created = await createFileTag({
          color: input.color ?? "blue",
          name: input.name,
          spaceScope,
          workspaceId,
        });
        const currentIds = (item.tags ?? []).map((tag) => tag.id);
        const nextIds = [...new Set([...currentIds, created.id])];
        const updatedNode = await updateFileNodeTags(item.id, nextIds);
        const mapped = mapFileNodeToDriveItem(updatedNode);
        applyUpdatedNode(
          {
            ...mapped,
            tags: updatedNode.tags ?? [],
          },
          item.shared,
        );
        await refreshFileTags();
        showFeedback(t("tags.itemUpdated"), "success");
        return true;
      } catch (error) {
        showFeedback(getApiFeedback(error, "errors.unknown", "form"), "error");
        return false;
      }
    },
    [
      applyUpdatedNode,
      getApiFeedback,
      refreshFileTags,
      showFeedback,
      spaceScope,
      t,
      workspaceId,
    ],
  );

  return {
    activeTagId,
    allTaggedCount,
    fileTags,
    handleCreateAndAssignTag,
    handleCreateTag,
    handleDeleteTag,
    handleMergeTag,
    handleUpdateItemTags,
    handleUpdateTag,
    refreshFileTags,
    setActiveTagId,
    setTagManageOpen,
    tagManageOpen,
  };
}
