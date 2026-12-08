"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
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
  const currentScopeKey = `${workspaceId ?? ""}:${spaceScope}`;
  const [tagState, setTagState] = useState<{
    scopeKey: string;
    tags: FileTagItem[];
  }>({
    scopeKey: "",
    tags: [],
  });
  const [tagManageOpen, setTagManageOpen] = useState(false);

  const latestScopeKeyRef = useRef(currentScopeKey);
  const selectedTagIdRef = useRef(selectedTagId);
  const setActiveTagIdRef = useRef(setActiveTagId);
  const requestIdRef = useRef(0);
  const inFlightRef = useRef<{
    promise: Promise<FileTagItem[]>;
    requestId: number;
    scopeKey: string;
  } | null>(null);

  useEffect(() => {
    latestScopeKeyRef.current = currentScopeKey;
  }, [currentScopeKey]);

  useEffect(() => {
    selectedTagIdRef.current = selectedTagId;
  }, [selectedTagId]);

  useEffect(() => {
    setActiveTagIdRef.current = setActiveTagId;
  }, [setActiveTagId]);

  const fileTags = useMemo(
    () => (tagState.scopeKey === currentScopeKey ? tagState.tags : []),
    [currentScopeKey, tagState],
  );

  // Keep DriveTagsBar and useDriveSearch aligned on the exact same activeTagId
  const activeTagId = selectedTagId;

  const allTaggedCount = useMemo(
    () => driveItems.filter((item) => (item.tags?.length ?? 0) > 0).length,
    [driveItems],
  );

  const refreshFileTags = useCallback(
    async (
      targetWorkspaceId: string | null = workspaceId,
      targetSpaceScope: DriveSpaceScope = spaceScope,
      options: { dedupeInFlight?: boolean; throwOnError?: boolean } = {},
    ) => {
      const targetScopeKey = `${targetWorkspaceId ?? ""}:${targetSpaceScope}`;
      if (!targetWorkspaceId) {
        if (targetScopeKey === latestScopeKeyRef.current) {
          setTagState({ scopeKey: targetScopeKey, tags: [] });
        }
        return [];
      }
      if (
        options.dedupeInFlight &&
        inFlightRef.current?.scopeKey === targetScopeKey
      ) {
        return inFlightRef.current.promise;
      }
      const requestId = ++requestIdRef.current;
      const run = (async () => {
        try {
          const nextTags = await fetchFileTags({
            spaceScope: targetSpaceScope,
            workspaceId: targetWorkspaceId,
          });
          if (
            requestId !== requestIdRef.current ||
            targetScopeKey !== latestScopeKeyRef.current
          ) {
            return nextTags;
          }
          setTagState({ scopeKey: targetScopeKey, tags: nextTags });
          if (
            selectedTagIdRef.current &&
            !nextTags.some((tag) => tag.id === selectedTagIdRef.current)
          ) {
            setActiveTagIdRef.current(null);
          }
          return nextTags;
        } catch (error) {
          if (options.throwOnError) {
            throw error;
          }
          return [];
        } finally {
          if (inFlightRef.current?.requestId === requestId) {
            inFlightRef.current = null;
          }
        }
      })();
      inFlightRef.current = {
        promise: run,
        requestId,
        scopeKey: targetScopeKey,
      };
      return run;
    },
    [spaceScope, workspaceId],
  );

  useEffect(() => {
    if (!workspaceId) return;
    latestScopeKeyRef.current = `${workspaceId}:${spaceScope}`;
    void refreshFileTags(workspaceId, spaceScope, { dedupeInFlight: true });
  }, [refreshFileTags, spaceScope, workspaceId]);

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

  const applyUpdatedNodeTags = useCallback(
    (nodeId: string, tags: DriveItem["tags"], updatedAt?: string) => {
      setDriveItems((current) =>
        current.map((candidate) =>
          candidate.id === nodeId
            ? {
                ...candidate,
                ...(updatedAt ? { modifiedAt: updatedAt } : {}),
                tags: tags ?? [],
              }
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
        applyUpdatedNodeTags(
          updatedNode.id,
          updatedNode.tags ?? [],
          updatedNode.updatedAt,
        );
        await refreshFileTags();
        showFeedback(t("tags.itemUpdated"), "success");
        return true;
      } catch (error) {
        showFeedback(getApiFeedback(error), "error");
        return false;
      }
    },
    [applyUpdatedNodeTags, getApiFeedback, refreshFileTags, showFeedback, t],
  );

  const handleCreateAndAssignTag = useCallback(
    async (
      item: DriveItem,
      input: { color?: FileTagColor; name: string },
    ): Promise<boolean> => {
      if (!workspaceId) return false;
      let createdTag = false;
      try {
        const created = await createFileTag({
          color: input.color ?? "blue",
          name: input.name,
          spaceScope,
          workspaceId,
        });
        createdTag = true;
        const currentIds = (item.tags ?? []).map((tag) => tag.id);
        const nextIds = [...new Set([...currentIds, created.id])];
        const updatedNode = await updateFileNodeTags(item.id, nextIds);
        applyUpdatedNodeTags(
          updatedNode.id,
          updatedNode.tags ?? [],
          updatedNode.updatedAt,
        );
        await refreshFileTags();
        showFeedback(t("tags.itemUpdated"), "success");
        return true;
      } catch (error) {
        if (createdTag) {
          await refreshFileTags();
        }
        showFeedback(getApiFeedback(error, "errors.unknown", "form"), "error");
        return false;
      }
    },
    [
      applyUpdatedNodeTags,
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
    loadedTagsScopeKey: tagState.scopeKey,
    refreshFileTags,
    setActiveTagId,
    setTagManageOpen,
    tagManageOpen,
  };
}
