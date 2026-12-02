import { createElement, useCallback, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { BatchOperationFailureDescription } from "@/components/drive/batch-operation-feedback";
import { getBatchOperationTone } from "@/components/drive/batch-operation-feedback-model";
import {
  showWorkspaceNotification,
  type WorkspaceNotificationOptions,
  type WorkspaceNotificationTone,
} from "@/components/ui/workspace-notification-store";
import type { DriveItem } from "@/features/file/model";
import { useOperationContext } from "@/components/drive/use-operation-context";
import { useTranslations } from "@/i18n/react";
import {
  batchArchiveFileNodes,
  batchRestoreFileNodes,
  DriveApiError,
  permanentlyDeleteFileNode,
  restoreFileNode,
  updateFileNodeState,
  type BatchFileNodeOperationResponse,
} from "@/lib/drive-api";

type UseDriveDestructiveActionsOptions = {
  contextKey?: string;
  activeItem?: DriveItem;
  getApiFeedback: (error: unknown, fallbackKey?: string, scope?: "form" | "global" | "share") => string;
  refreshDriveItems: () => Promise<unknown>;
  refreshStorageUsage: () => Promise<unknown>;
  setSelected: Dispatch<SetStateAction<string[]>>;
  showFeedback: (message: string, tone: WorkspaceNotificationTone) => void;
};

type FileOperationResult = BatchFileNodeOperationResponse;

export function useDriveDestructiveActions({
  contextKey = "",
  activeItem,
  getApiFeedback,
  refreshDriveItems,
  refreshStorageUsage,
  setSelected,
  showFeedback,
}: UseDriveDestructiveActionsOptions) {
  const t = useTranslations();
  const isCurrentContext = useOperationContext(contextKey);
  const archiveLockRef = useRef(false);
  const restoreLockRef = useRef(false);
  const permanentDeleteLockRef = useRef(false);
  const archiveNotificationSequenceRef = useRef(0);
  const permanentDeleteItemsRef = useRef<DriveItem[]>([]);
  const restoreToRootItemsRef = useRef<Array<Pick<DriveItem, "id" | "name">>>([]);
  const [archivePending, setArchivePending] = useState(false);
  const [restorePending, setRestorePending] = useState(false);
  const [restoreToRootPending, setRestoreToRootPending] = useState(false);
  const [restoreToRootItems, setRestoreToRootItems] = useState<Array<Pick<DriveItem, "id" | "name">>>([]);
  const [permanentDeletePending, setPermanentDeletePending] = useState(false);
  const [permanentDeleteItems, setPermanentDeleteItems] = useState<DriveItem[]>([]);

  const resolveActionItems = useCallback((items: DriveItem[]) => (
    items.length > 0 ? items : activeItem ? [activeItem] : []
  ), [activeItem]);

  const refreshAfterMutation = useCallback(async () => {
    await Promise.allSettled([refreshDriveItems(), refreshStorageUsage()]);
  }, [refreshDriveItems, refreshStorageUsage]);

  const showBatchResult = useCallback((
    result: FileOperationResult,
    sourceItems: Array<Pick<DriveItem, "id" | "name">>,
    notificationExtras: Pick<
      WorkspaceNotificationOptions,
      "actionIcon" | "actionLabel" | "dedupeKey" | "onAction"
    > = {},
  ) => {
    const notification = {
      description: result.failed.length > 0
        ? createElement(BatchOperationFailureDescription, { failures: result.failed, items: sourceItems })
        : undefined,
      title: t("files.batchResult", result.summary),
      tone: getBatchOperationTone(result.summary),
      ...notificationExtras,
    };
    showWorkspaceNotification(notification);
  }, [t]);

  const restoreItemsByIdentity = useCallback(async (
    sourceItems: Array<Pick<DriveItem, "id" | "name">>,
  ) => {
    if (sourceItems.length === 0) return false;
    if (restoreLockRef.current) {
      showFeedback(t("app.actionInProgress"), "neutral");
      return false;
    }

    restoreLockRef.current = true;
    setRestorePending(true);
    try {
      const ids = sourceItems.map((item) => item.id);
      const result = ids.length === 1
        ? await restoreFileNode(ids[0]).then((node) => createSuccessfulResult([node]))
        : await batchRestoreFileNodes(ids);
      await refreshAfterMutation();
      const succeededIds = result.succeeded.map((item) => item.id);
      if (isCurrentContext()) setSelected((current) => current.filter((id) => !succeededIds.includes(id)));
      const parentUnavailableIds = new Set(
        result.failed
          .filter((entry) => /original parent folder|parent.*unavailable/i.test(entry.message))
          .map((entry) => entry.id),
      );
      if (parentUnavailableIds.size > 0) {
        const orphaned = sourceItems.filter((item) => parentUnavailableIds.has(item.id));
        if (orphaned.length > 0) {
          restoreToRootItemsRef.current = orphaned;
          setRestoreToRootItems(orphaned);
        }
        if (result.summary.succeeded > 0) {
          showFeedback(t("app.restored", { count: result.summary.succeeded }), "success");
        }
      } else if (ids.length === 1 && result.summary.failed === 0) {
        showFeedback(t("app.restored", { count: result.summary.succeeded }), "success");
      } else {
        showBatchResult(result, sourceItems);
      }
    } catch (error) {
      if (error instanceof DriveApiError && error.code === "FILE_RESTORE_PARENT_UNAVAILABLE") {
        restoreToRootItemsRef.current = [...sourceItems];
        setRestoreToRootItems([...sourceItems]);
        return false;
      }
      showFeedback(getApiFeedback(error, "app.restoreFailed", "form"), "error");
    } finally {
      restoreLockRef.current = false;
      setRestorePending(false);
    }
    return true;
  }, [getApiFeedback, isCurrentContext, refreshAfterMutation, setSelected, showBatchResult, showFeedback, t]);

  const cancelRestoreToRoot = useCallback(() => {
    if (restoreLockRef.current) return;
    restoreToRootItemsRef.current = [];
    setRestoreToRootItems([]);
  }, []);

  const confirmRestoreToRoot = useCallback(async () => {
    const actionItems = restoreToRootItemsRef.current;
    if (actionItems.length === 0 || restoreLockRef.current) return;

    restoreLockRef.current = true;
    setRestoreToRootPending(true);
    try {
      const settled = await Promise.allSettled(
        actionItems.map((item) => restoreFileNode(item.id, { parentNodeId: null })),
      );
      const succeededNodes = settled
        .filter((entry): entry is PromiseFulfilledResult<BatchFileNodeOperationResponse["succeeded"][number]> => (
          entry.status === "fulfilled"
        ))
        .map((entry) => entry.value);
      const succeededIds = succeededNodes.map((node) => node.id);
      const failed = actionItems
        .map((item, index) => ({ item, result: settled[index] }))
        .filter((entry): entry is { item: Pick<DriveItem, "id" | "name">; result: PromiseRejectedResult } => (
          entry.result.status === "rejected"
        ))
        .map(({ item, result }) => ({
          id: item.id,
          message: getApiFeedback(result.reason, "app.restoreFailed", "form"),
        }));
      await refreshAfterMutation();
      if (isCurrentContext()) setSelected((current) => current.filter((id) => !succeededIds.includes(id)));
      if (actionItems.length === 1 && failed.length === 0) {
        showFeedback(t("app.restored", { count: succeededNodes.length }), "success");
      } else {
        showBatchResult({
          failed,
          succeeded: succeededNodes,
          summary: {
            failed: failed.length,
            requested: actionItems.length,
            succeeded: succeededNodes.length,
          },
        }, actionItems);
      }
    } catch (error) {
      showFeedback(getApiFeedback(error, "app.restoreFailed", "form"), "error");
    } finally {
      restoreLockRef.current = false;
      restoreToRootItemsRef.current = [];
      setRestoreToRootItems([]);
      setRestoreToRootPending(false);
    }
  }, [getApiFeedback, isCurrentContext, refreshAfterMutation, setSelected, showBatchResult, showFeedback, t]);

  const archiveItems = useCallback(async (items: DriveItem[]) => {
    const actionItems = resolveActionItems(items);
    if (actionItems.length === 0) {
      showFeedback(t("app.noSelection"), "warning");
      return;
    }
    if (archiveLockRef.current) return;

    archiveLockRef.current = true;
    setArchivePending(true);
    try {
      const result = actionItems.length === 1
        ? await updateFileNodeState(actionItems[0].id, { archived: true })
          .then((node) => createSuccessfulResult([node]))
        : await batchArchiveFileNodes(actionItems.map((item) => item.id));
      await refreshAfterMutation();
      const succeededIds = result.succeeded.map((item) => item.id);
      if (isCurrentContext()) setSelected((current) => current.filter((id) => !succeededIds.includes(id)));

      const undoNotification = succeededIds.length > 0
        ? {
          actionIcon: "undo" as const,
          actionLabel: t("actions.undo"),
          dedupeKey: `drive-archive-${++archiveNotificationSequenceRef.current}-${[...succeededIds].sort().join("|")}`,
          onAction: () => restoreItemsByIdentity(
            actionItems.filter((item) => succeededIds.includes(item.id)),
          ),
        }
        : {};

      if (actionItems.length === 1 && result.summary.failed === 0) {
        const notification = {
          title: t("app.archived", { count: result.summary.succeeded }),
          tone: "success" as const,
          ...undoNotification,
        };
        showWorkspaceNotification(notification);
      } else {
        showBatchResult(result, actionItems, undoNotification);
      }
    } catch (error) {
      showFeedback(getApiFeedback(error, "app.archiveFailed", "form"), "error");
    } finally {
      archiveLockRef.current = false;
      setArchivePending(false);
    }
  }, [getApiFeedback, isCurrentContext, refreshAfterMutation, resolveActionItems, restoreItemsByIdentity, setSelected, showBatchResult, showFeedback, t]);

  const restoreItems = useCallback(async (items: DriveItem[]) => {
    const actionItems = resolveActionItems(items);
    if (actionItems.length === 0) {
      showFeedback(t("app.noSelection"), "warning");
      return;
    }
    await restoreItemsByIdentity(actionItems);
  }, [resolveActionItems, restoreItemsByIdentity, showFeedback, t]);

  const deletePermanentlyItems = useCallback((items: DriveItem[]) => {
    const actionItems = resolveActionItems(items);
    if (actionItems.length === 0) {
      showFeedback(t("app.noSelection"), "warning");
      return;
    }
    if (permanentDeleteLockRef.current || permanentDeleteItemsRef.current.length > 0) return;

    permanentDeleteItemsRef.current = [...actionItems];
    setPermanentDeleteItems([...actionItems]);
  }, [resolveActionItems, showFeedback, t]);

  const cancelPermanentDelete = useCallback(() => {
    if (permanentDeleteLockRef.current) return;
    permanentDeleteItemsRef.current = [];
    setPermanentDeleteItems([]);
  }, []);

  const confirmPermanentDelete = useCallback(async () => {
    const actionItems = permanentDeleteItemsRef.current;
    if (actionItems.length === 0 || permanentDeleteLockRef.current) return;

    permanentDeleteLockRef.current = true;
    setPermanentDeletePending(true);
    try {
      const settled = await Promise.allSettled(
        actionItems.map((item) => permanentlyDeleteFileNode(item.id)),
      );
      const succeededIds = actionItems
        .filter((_, index) => settled[index].status === "fulfilled")
        .map((item) => item.id);
      const failed = actionItems
        .map((item, index) => ({ item, result: settled[index] }))
        .filter((entry): entry is { item: DriveItem; result: PromiseRejectedResult } => (
          entry.result.status === "rejected"
        ))
        .map(({ item, result }) => ({
          id: item.id,
          message: result.reason instanceof Error ? result.reason.message : t("app.deleteFailed"),
        }));
      await refreshAfterMutation();
      if (isCurrentContext()) setSelected((current) => current.filter((id) => !succeededIds.includes(id)));
      showBatchResult({
        failed,
        succeeded: [],
        summary: {
          failed: failed.length,
          requested: actionItems.length,
          succeeded: succeededIds.length,
        },
      }, actionItems);
    } catch (error) {
      showFeedback(getApiFeedback(error, "app.deleteFailed", "form"), "error");
    } finally {
      permanentDeleteLockRef.current = false;
      permanentDeleteItemsRef.current = [];
      setPermanentDeleteItems([]);
      setPermanentDeletePending(false);
    }
  }, [getApiFeedback, isCurrentContext, refreshAfterMutation, setSelected, showBatchResult, showFeedback, t]);

  return {
    archiveItems,
    archivePending,
    cancelPermanentDelete,
    cancelRestoreToRoot,
    confirmPermanentDelete,
    confirmRestoreToRoot,
    deletePermanentlyItems,
    permanentDeleteItems,
    permanentDeleteOpen: permanentDeleteItems.length > 0,
    permanentDeletePending,
    restoreItems,
    restorePending,
    restoreToRootItems,
    restoreToRootOpen: restoreToRootItems.length > 0,
    restoreToRootPending,
  };
}

function createSuccessfulResult(succeeded: BatchFileNodeOperationResponse["succeeded"]): FileOperationResult {
  return {
    failed: [],
    succeeded,
    summary: {
      failed: 0,
      requested: succeeded.length,
      succeeded: succeeded.length,
    },
  };
}
