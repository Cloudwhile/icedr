import { useCallback, useRef, type Dispatch, type SetStateAction } from "react";
import { useOperationContext } from "@/components/drive/use-operation-context";
import type { WorkspaceNotificationTone } from "@/components/ui/workspace-notification-store";
import type { DriveItem } from "@/features/file/model";
import { updateFileNodeState } from "@/lib/drive-api";

type StarUpdate = {
  confirmed: boolean;
  desired: boolean;
  apply: (starred: boolean) => void;
  isCurrent: () => boolean;
};

export function useDriveStar({
  contextKey,
  getApiFeedback,
  items,
  setArchivedItems,
  setDriveItems,
  showFeedback,
}: {
  contextKey: string;
  getApiFeedback: (
    error: unknown,
    fallbackKey: string,
    scope: "form",
  ) => string;
  items: DriveItem[];
  setArchivedItems: Dispatch<SetStateAction<DriveItem[]>>;
  setDriveItems: Dispatch<SetStateAction<DriveItem[]>>;
  showFeedback: (message: string, tone: WorkspaceNotificationTone) => void;
}) {
  const pending = useRef(new Map<string, StarUpdate>());
  const isCurrent = useOperationContext(contextKey);
  return useCallback(
    (id: string) => {
      const item = items.find((item) => item.id === id);
      if (!item) return;
      const apply = (starred: boolean) => {
        if (!isCurrent()) return;
        const update = (current: DriveItem[]) =>
          current.map((candidate) =>
            candidate.id === id ? { ...candidate, starred } : candidate,
          );
        setDriveItems(update);
        setArchivedItems(update);
      };
      const existing = pending.current.get(id);
      const desired = !(existing?.isCurrent()
        ? existing.desired
        : item.starred);
      apply(desired);
      if (existing) {
        existing.desired = desired;
        existing.apply = apply;
        existing.isCurrent = isCurrent;
        return;
      }
      const update: StarUpdate = {
        apply,
        confirmed: item.starred,
        desired,
        isCurrent,
      };
      pending.current.set(id, update);
      void (async () => {
        try {
          while (update.confirmed !== update.desired) {
            const target = update.desired;
            try {
              await updateFileNodeState(id, { starred: target });
              update.confirmed = target;
            } catch (error) {
              if (update.desired === target) {
                update.desired = update.confirmed;
                showFeedback(
                  getApiFeedback(error, "app.favoriteFailed", "form"),
                  "error",
                );
              }
            }
            update.apply(update.desired);
          }
        } finally {
          pending.current.delete(id);
        }
      })();
    },
    [
      getApiFeedback,
      isCurrent,
      items,
      setArchivedItems,
      setDriveItems,
      showFeedback,
    ],
  );
}
