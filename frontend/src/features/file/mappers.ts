import type { FileNodeResponse } from "@/lib/drive-api";
import type { DriveItem } from "./model";

export function mapFileNodeToDriveItem(node: FileNodeResponse): DriveItem {
  return {
    id: node.id,
    name: node.name,
    kind: node.kind,
    workspaceId: node.workspaceId,
    spaceScope: node.spaceScope,
    parentId: node.parentNodeId,
    owner: node.owner,
    ownerUserId: node.ownerUserId,
    createdAt: node.createdAt,
    modifiedAt: node.updatedAt,
    mimeType: node.mimeType,
    hasContent: node.hasContent,
    sizeBytes: node.sizeBytes,
    shared: false,
    starred: node.starred,
    ...(node.tags && node.tags.length > 0 ? { tags: node.tags } : {}),
    archivedAt: node.archivedAt,
    archivedBy: node.archivedBy,
    originalParentNodeId: node.originalParentNodeId,
    originalPath: node.originalPath,
    searchPath: "path" in node && typeof node.path === "string" ? node.path : null,
    ...(node.storagePolicyId ? { storagePolicyId: node.storagePolicyId } : {}),
    ...(node.mountedStoragePolicyId
      ? { mountedStoragePolicyId: node.mountedStoragePolicyId }
      : {}),
    previewCapability: node.previewCapability,
    colorKey: node.kind === "sheet" ? "success" : node.kind === "image" || node.kind === "video" ? "secure" : node.kind === "archive" ? "tertiary" : "primary",
  };
}
