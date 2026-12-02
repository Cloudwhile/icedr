import { createElement, useCallback, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { BatchOperationFailureDescription } from "@/components/drive/batch-operation-feedback";
import { useOperationContext } from "@/components/drive/use-operation-context";
import { getBatchOperationTone } from "@/components/drive/batch-operation-feedback-model";
import { showWorkspaceNotification, type WorkspaceNotificationTone } from "@/components/ui/workspace-notification-store";
import { createDownloadPreparationKey, prepareDownload } from "@/components/ui/download-preparation-store";
import {
  copyTextToClipboard,
  createPreviewUrl,
  downloadWorkspaceDriveItem,
  downloadWorkspaceDriveItems,
} from "@/features/file/actions";
import type { DriveItem, DriveUserNav } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import {
  batchMoveFileNodes,
  copyFileNode,
  moveFileNode,
  type DriveSpaceScope,
  type FileNodeResponse,
} from "@/lib/drive-api";
import { isFolderWithinItems, type DriveClipboardState } from "./drive-workbench-helpers";
import { useDriveDestructiveActions } from "./use-drive-destructive-actions";

type UseDriveFileActionsOptions = {
  activeItem?: DriveItem;
  activeNav: DriveUserNav;
  contextKey?: string;
  currentFolderId: string | null;
  driveItems: DriveItem[];
  getApiFeedback: (error: unknown, fallbackKey?: string, scope?: "form" | "global" | "share") => string;
  refreshDriveItems: () => Promise<unknown>;
  refreshStorageUsage: () => Promise<unknown>;
  setSelected: Dispatch<SetStateAction<string[]>>;
  showFeedback: (message: string, tone: WorkspaceNotificationTone) => void;
  spaceScope: DriveSpaceScope;
  workspaceId: string | null;
};

export function useDriveFileActions({
  activeItem,
  activeNav,
  contextKey = "",
  currentFolderId,
  driveItems,
  getApiFeedback,
  refreshDriveItems,
  refreshStorageUsage,
  setSelected,
  showFeedback,
  spaceScope,
  workspaceId,
}: UseDriveFileActionsOptions) {
  const t = useTranslations();
  const [driveClipboard, setDriveClipboard] = useState<DriveClipboardState | null>(null);
  const [mutationPending, setMutationPending] = useState(false);
  const fileMutationLock = useRef(false);
  const operationContextKey = JSON.stringify([workspaceId, spaceScope, activeNav, currentFolderId, contextKey]);
  const isCurrentContext = useOperationContext(operationContextKey);
  const canPasteClipboard = useMemo(() => {
    if (mutationPending || !driveClipboard || activeNav !== "drive") return false;
    if (driveClipboard.workspaceId !== workspaceId || driveClipboard.spaceScope !== spaceScope) return false;
    if (currentFolderId && isFolderWithinItems(currentFolderId, driveClipboard.items, driveItems)) return false;
    if (driveClipboard.mode === "move" && driveClipboard.items.every((item) => item.parentId === currentFolderId)) return false;
    return driveClipboard.items.length > 0;
  }, [activeNav, currentFolderId, driveClipboard, driveItems, mutationPending, spaceScope, workspaceId]);

  const showBatchResult = useCallback((
    summary: { failed: number; requested: number; succeeded: number },
    failed: Array<{ id: string; message: string }>,
    sourceItems: DriveItem[],
  ) => {
    showWorkspaceNotification({
      description: failed.length > 0
        ? createElement(BatchOperationFailureDescription, { failures: failed, items: sourceItems })
        : undefined,
      title: t("files.batchResult", summary),
      tone: getBatchOperationTone(summary),
    });
  }, [t]);
  const getActionItems = (items: DriveItem[]) => items.length > 0 ? items : activeItem ? [activeItem] : [];
  const destructiveActions = useDriveDestructiveActions({
    contextKey: operationContextKey,
    activeItem,
    getApiFeedback,
    refreshDriveItems,
    refreshStorageUsage,
    setSelected,
    showFeedback,
  });
  const copyItemsLink = async (items: DriveItem[]) => {
    const actionItems = getActionItems(items);
    if (actionItems.length === 0) {
      showFeedback(t("app.noSelection"), "warning");
      return;
    }
    await copyTextToClipboard(actionItems.map((item) => createPreviewUrl(item.id)).join("\n"));
    showFeedback(t("app.copied"), "success");
  };
  const downloadItems = (items: DriveItem[]) => {
    const actionItems = getActionItems(items).filter((item) => !item.archivedAt);
    if (actionItems.length === 0) {
      showFeedback(t("app.noSelection"), "warning");
      return;
    }
    const preparation = {
      key: createDownloadPreparationKey("workspace", actionItems.map((item) => item.id)),
      label: actionItems.length > 1
        ? t("app.preparingDownloads", { count: actionItems.length })
        : t("app.preparingDownload", { name: actionItems[0].name }),
    };
    if (actionItems.length > 1) {
      const pending = prepareDownload({
        ...preparation,
        lockKeys: actionItems.map((item) => createDownloadPreparationKey("workspace", [item.id])),
      }, () => downloadWorkspaceDriveItems(actionItems));
      if (!pending) return;
      void pending
        .then((result) => showBatchResult(result.summary, result.failed, actionItems))
        .catch((error) => showFeedback(getApiFeedback(error, "share.downloadFailed"), "error"));
      return;
    }
    const pending = prepareDownload(preparation, () => downloadWorkspaceDriveItem(actionItems[0], workspaceId ?? undefined));
    if (!pending) return;
    void pending
      .then(() => showFeedback(t("app.downloaded"), "success"))
      .catch((error) => showFeedback(getApiFeedback(error, "share.downloadFailed"), "error"));
  };
  const setClipboardItems = (items: DriveItem[], mode: DriveClipboardState["mode"]) => {
    const actionItems = getActionItems(items).filter((item) => !item.archivedAt);
    if (actionItems.length === 0) {
      showFeedback(t("app.noSelection"), "warning");
      return;
    }
    setDriveClipboard({ items: actionItems, mode, spaceScope, workspaceId });
    showFeedback(mode === "copy" ? t("app.copied") : t("app.cut"), "success");
  };
  const pasteClipboard = () => {
    if (fileMutationLock.current) return;
    if (!driveClipboard || !canPasteClipboard) {
      showFeedback(t("app.pasteUnavailable"), "neutral");
      return;
    }
    const targetFolderId = currentFolderId;
    const { items, mode } = driveClipboard;
    fileMutationLock.current = true;
    setMutationPending(true);
    const action = mode === "copy"
      ? Promise.allSettled(items.map((item) => copyFileNode(item.id, { parentNodeId: targetFolderId }))).then((results) => {
        const succeeded = results
          .filter((result): result is PromiseFulfilledResult<FileNodeResponse> => result.status === "fulfilled")
          .map((result) => result.value);
        const failed = results
          .map((result, index) => ({ item: items[index], result }))
          .filter((entry): entry is { item: DriveItem; result: PromiseRejectedResult } => entry.result.status === "rejected")
          .map(({ item, result }) => ({
            id: item.id,
            message: result.reason instanceof Error ? result.reason.message : t("app.copyFailed"),
          }));
        return Promise.allSettled([refreshDriveItems(), refreshStorageUsage()]).then(() => {
          if (failed.length > 0) {
            const failedIds = new Set(failed.map((item) => item.id));
            setDriveClipboard((current) => current === driveClipboard
              ? { ...current, items: current.items.filter((item) => failedIds.has(item.id)) }
              : current);
          }
          if (isCurrentContext() && succeeded.length > 0) setSelected(succeeded.map((node) => node.id));
          return {
            failed,
            succeeded,
            summary: { failed: failed.length, requested: items.length, succeeded: succeeded.length },
          };
        });
      })
      : items.length === 1
        ? moveFileNode(items[0].id, targetFolderId).then((node) => refreshDriveItems().then(() => {
          if (isCurrentContext()) setSelected((current) => current.filter((id) => id !== items[0].id));
          setDriveClipboard((current) => current === driveClipboard ? null : current);
          return {
            failed: [],
            succeeded: [node],
            summary: { failed: 0, requested: 1, succeeded: 1 },
          };
        }))
        : batchMoveFileNodes(items.map((item) => item.id), targetFolderId).then((result) => refreshDriveItems().then(() => {
          const movedIds = new Set(result.succeeded.map((item) => item.id));
          if (isCurrentContext()) setSelected((current) => current.filter((id) => !movedIds.has(id)));
          if (result.summary.failed === 0) setDriveClipboard((current) => current === driveClipboard ? null : current);
          else {
            const failedIds = new Set(result.failed.map((item) => item.id));
            setDriveClipboard((current) => current === driveClipboard
              ? { ...current, items: current.items.filter((item) => failedIds.has(item.id)) }
              : current);
          }
          return result;
        }));

    void action
      .then((result) => {
        if (result.summary.requested === 1 && result.summary.failed === 0) {
          showFeedback(mode === "copy" ? t("app.duplicated") : t("app.moved"), "success");
          return;
        }
        showBatchResult(result.summary, result.failed, items);
      })
      .catch((error) => showFeedback(
        getApiFeedback(error, mode === "copy" ? "app.copyFailed" : "app.moveFailed", "form"),
        "error",
      ))
      .finally(() => {
        fileMutationLock.current = false;
        setMutationPending(false);
      });
  };

  const moveItemsToFolder = async (items: DriveItem[], folderId: string | null) => {
    if (fileMutationLock.current || activeNav !== "drive" || !items.length) return;
    if (items.some((item) => item.workspaceId !== workspaceId || item.spaceScope !== spaceScope)) return;
    if (items.some((item) => item.archivedAt) || (folderId && isFolderWithinItems(folderId, items, driveItems))) { showFeedback(t("files.invalidMoveTarget"), "warning"); return; }
    const movable = items.filter((item) => item.parentId !== folderId);
    if (!movable.length) return;
    fileMutationLock.current = true;
    setMutationPending(true);
    try {
      const result = await batchMoveFileNodes(movable.map((item) => item.id), folderId);
      await refreshDriveItems();
      const moved = new Set(result.succeeded.map((item) => item.id));
      if (isCurrentContext()) setSelected((current) => current.filter((id) => !moved.has(id)));
      showBatchResult(result.summary, result.failed, movable);
    } catch (error) { showFeedback(getApiFeedback(error, "app.moveFailed", "form"), "error"); }
    finally { fileMutationLock.current = false; setMutationPending(false); }
  };

  return {
    moveItemsToFolder,
    canPasteClipboard,
    copyItem: (item: DriveItem) => setClipboardItems([item], "copy"),
    copyItems: (items: DriveItem[]) => setClipboardItems(items, "copy"),
    copyItemsLink,
    cutItems: (items: DriveItem[]) => setClipboardItems(items, "move"),
    downloadItems,
    getActionItems,
    moveItem: (item: DriveItem) => setClipboardItems([item], "move"),
    pasteClipboard,
    fileMutationPending: mutationPending,
    ...destructiveActions,
  };
}
