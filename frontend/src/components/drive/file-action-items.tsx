import type { AppMenuItem } from "@/components/ui/app-menu";
import { LocalIcon } from "@/components/ui/app-icon";
import { getItemKind, type DriveItem, type Palette } from "@/features/file/model";
import { isTextEditableFile } from "@/features/file/open-with";
import type { useTranslations } from "@/i18n/react";

type FileAction = (item: DriveItem) => void;

export type FileActionPermissions = {
  canCopy?: boolean;
  canDeletePermanent?: boolean;
  canEdit?: boolean;
  canModify?: boolean;
  canShare?: boolean;
};

export function buildFileActionItems({
  destructivePending,
  item,
  onArchive,
  onCopy,
  onCopyNode,
  onDeletePermanently,
  onDownload,
  onEdit,
  onOpen,
  onCut,
  onRename,
  onRestore,
  onShare,
  onShowDetails,
  onToggleStar,
  palette,
  permissions,
  t,
}: {
  destructivePending?: { archive: boolean; delete: boolean; restore: boolean };
  item: DriveItem;
  onArchive: FileAction;
  onCopy: FileAction;
  onCopyNode: FileAction;
  onDeletePermanently: FileAction;
  onDownload: FileAction;
  onEdit: FileAction;
  onOpen: FileAction;
  onCut: FileAction;
  onRename: FileAction;
  onRestore: FileAction;
  onShare: FileAction;
  onShowDetails: FileAction;
  onToggleStar: () => void;
  palette: Palette;
  permissions?: FileActionPermissions;
  t: ReturnType<typeof useTranslations>;
}): AppMenuItem[] {
  const isFolder = getItemKind(item) === "folder";
  const editable = isTextEditableFile(item);
  const canEdit = permissions?.canEdit ?? true;
  const canShare = permissions?.canShare ?? true;
  const canModify = permissions?.canModify ?? true;
  const canCopy = permissions?.canCopy ?? true;
  const canDeletePermanent = permissions?.canDeletePermanent ?? true;

  if (item.archivedAt) {
    return [
      { icon: <LocalIcon name="info" size={15} />, label: t("app.details"), onClick: () => onShowDetails(item), value: "details" },
      canModify
        ? { icon: <LocalIcon name="restore" size={15} />, label: t("actions.restore"), onClick: () => onRestore(item), disabled: destructivePending?.restore, separatorBefore: true, value: "restore" }
        : null,
      canDeletePermanent
        ? { icon: <LocalIcon name="trash" size={15} />, label: t("actions.deletePermanently"), onClick: () => onDeletePermanently(item), disabled: destructivePending?.delete, separatorBefore: !canModify, tone: "danger" as const, value: "delete-permanently" }
        : null,
    ].filter(Boolean) as AppMenuItem[];
  }
  const actionItems: AppMenuItem[] = [
    { icon: <LocalIcon name={isFolder ? "folder_open" : "visible"} size={15} />, label: t("actions.open"), onClick: () => onOpen(item), value: "open" },
    editable && canEdit ? { icon: <LocalIcon name="pencil" size={15} />, label: t("actions.edit"), onClick: () => onEdit(item), value: "edit" } : null,
    canShare ? { icon: <LocalIcon name="share2" size={15} />, label: t("actions.share"), onClick: () => onShare(item), separatorBefore: true, value: "share" } : null,
    { icon: <LocalIcon name="link" size={15} />, label: t("actions.copyLink"), onClick: () => onCopy(item), separatorBefore: !canShare, value: "copy-link" },
    !isFolder ? { icon: <LocalIcon name="download" size={15} />, label: t("actions.download"), onClick: () => onDownload(item), value: "download" } : null,
    canModify ? { icon: <LocalIcon name="pencil" size={15} />, label: t("actions.rename"), onClick: () => onRename(item), separatorBefore: true, value: "rename" } : null,
    canCopy ? { icon: <LocalIcon name="copy" size={15} />, label: t("actions.copy"), onClick: () => onCopyNode(item), separatorBefore: !canModify, value: "copy-node" } : null,
    canModify ? { icon: <LocalIcon name="cut" size={15} />, label: t("actions.cut"), onClick: () => onCut(item), value: "cut-node" } : null,
    { icon: <LocalIcon name="info" size={15} />, label: t("app.details"), onClick: () => onShowDetails(item), separatorBefore: true, value: "details" },
    {
      icon: <LocalIcon filled={item.starred} name="star" size={15} color={item.starred ? palette.primaryHover : "currentColor"} />,
      label: item.starred ? t("actions.unstar") : t("actions.star"),
      onClick: onToggleStar,
      value: "star",
    },
    canModify
      ? { icon: <LocalIcon name="trash" size={15} />, label: t("actions.archive"), onClick: () => onArchive(item), disabled: destructivePending?.archive, separatorBefore: true, tone: "danger" as const, value: "archive" }
      : null,
  ].filter(Boolean) as AppMenuItem[];

  return actionItems;
}
