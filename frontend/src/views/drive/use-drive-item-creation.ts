import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useOperationContext } from "@/components/drive/use-operation-context";
import type { WorkspaceNotificationTone } from "@/components/ui/workspace-notification-store";
import {
  createGeneratedFileTemplate,
  type GeneratedFileKind,
} from "@/features/file/generated-files";
import type { DriveItem } from "@/features/file/model";
import { useTranslations } from "@/i18n/react";
import { createFolderNode, type DriveSpaceScope } from "@/lib/drive-api";
import { createUniqueDriveName } from "./drive-workbench-helpers";
import {
  isStorageCapacityError,
  type useDriveTransfers,
} from "./use-drive-transfers";

type CreationOptions = {
  activateNav: (nav: "drive") => void;
  contextKey: string;
  currentDirectoryItems: DriveItem[];
  currentFolderId: string | null;
  disabled: boolean;
  getApiFeedback: (
    error: unknown,
    fallbackKey: string,
    scope: "form",
  ) => string;
  refreshDriveItems: () => Promise<unknown>;
  refreshStorageUsage: () => Promise<unknown>;
  setFocusedItemId: Dispatch<SetStateAction<string | null>>;
  setRenamingItemId: Dispatch<SetStateAction<string | null>>;
  setSelected: Dispatch<SetStateAction<string[]>>;
  showFeedback: (message: string, tone: WorkspaceNotificationTone) => void;
  showStorageInsufficient: () => void;
  spaceScope: DriveSpaceScope;
  startUploadFile: ReturnType<typeof useDriveTransfers>["startUploadFile"];
  uploadActor?: string;
  workspaceId: string | null;
};

export function useDriveItemCreation({
  activateNav,
  contextKey,
  currentDirectoryItems,
  currentFolderId,
  disabled,
  getApiFeedback,
  refreshDriveItems,
  refreshStorageUsage,
  setFocusedItemId,
  setRenamingItemId,
  setSelected,
  showFeedback,
  showStorageInsufficient,
  spaceScope,
  startUploadFile,
  uploadActor,
  workspaceId,
}: CreationOptions) {
  const t = useTranslations();
  const [creatingFolder, setCreatingFolder] = useState(false);
  const folderPending = useRef(false);
  const isCurrentContext = useOperationContext(contextKey);
  const selectCreatedItem = (id: string) => {
    if (!isCurrentContext()) return;
    setSelected([id]);
    setFocusedItemId(null);
    setRenamingItemId(id);
  };
  const createFolder = async () => {
    if (disabled || folderPending.current) return;
    if (!workspaceId) {
      showFeedback(t("app.folderCreateFailed"), "error");
      return;
    }
    const name = createUniqueDriveName(
      t("actions.newFolder"),
      currentDirectoryItems,
    );
    activateNav("drive");
    folderPending.current = true;
    setCreatingFolder(true);
    try {
      const created = await createFolderNode({
        name,
        owner: uploadActor,
        parentNodeId: currentFolderId,
        spaceScope,
        workspaceId,
      });
      await Promise.allSettled([refreshDriveItems(), refreshStorageUsage()]);
      selectCreatedItem(created.id);
      showFeedback(t("app.folderCreated"), "success");
    } catch (error) {
      showFeedback(
        getApiFeedback(error, "app.folderCreateFailed", "form"),
        "error",
      );
    } finally {
      folderPending.current = false;
      setCreatingFolder(false);
    }
  };
  const createGeneratedFile = (kind: GeneratedFileKind) => {
    if (disabled) return;
    if (!workspaceId) {
      showFeedback(t("app.uploadFailed"), "error");
      return;
    }
    const template = createGeneratedFileTemplate(kind);
    const name = createUniqueDriveName(
      template.defaultName,
      currentDirectoryItems,
    );
    const file = new File(template.content, name, { type: template.mimeType });
    void startUploadFile(
      file,
      {
        onCompleted: (created) => {
          selectCreatedItem(created.id);
          showFeedback(t("app.fileCreated"), "success");
        },
        onFailed: (error) => {
          if (isStorageCapacityError(error)) {
            showStorageInsufficient();
            void refreshStorageUsage();
          } else
            showFeedback(
              getApiFeedback(error, "app.uploadFailed", "form"),
              "error",
            );
        },
      },
      "drive",
    );
  };
  return { createFolder, createGeneratedFile, creatingFolder };
}
