import { findDriveItem, getChildItems, getItemKind, type DriveItem, type DriveItemKind } from "@/features/file/model";
import {
  DriveApiError,
  requestDriveApi,
  type DriveApiAuthMode,
  type FilePreviewCapability,
  type ShareAnalyticsResponse,
  type ShareDownloadPolicy,
} from "@/lib/drive-api";

const apiUnavailableMessage = "Share API is unavailable";

export type RegisteredShareMode = "single-file" | "multi-file" | "folder";
export type RegisteredShareScopeMode = "legacy" | "items" | "entire-folder" | "selected-items";
export type ShareSelectionInput =
  | { type: "single-file"; itemId: string }
  | { type: "multi-item"; itemIds: string[] }
  | {
      type: "folder";
      folderId: string;
      visibility: "entire-folder" | "selected-items";
      selectedItemIds?: string[];
    };
export type RegisteredShareSpeedUnit = "KB/s" | "MB/s" | "KiB/s" | "MiB/s";
export type RegisteredShareTimeUnit = "seconds" | "minutes";
export type RegisteredShareExpiryUnit = "hours" | "days";

export type RegisteredSharePolicy = {
  waitValue: number;
  waitUnit: RegisteredShareTimeUnit;
  speedValue: number;
  speedUnit: RegisteredShareSpeedUnit;
  expiresValue: number;
  expiresUnit: RegisteredShareExpiryUnit;
  downloadLimit: string;
  allowedDomain: string;
  emailAllowlist?: string[];
  maxDownloads?: number;
  maxViews?: number;
  passcode?: string;
  requirePasscode?: boolean;
  requireEmailVerification?: boolean;
  requiresAuthenticatedAccount?: boolean;
  rateLimitProfile?: string;
};

export type RegisteredShareItem = {
  id: string;
  parentNodeId: string | null;
  name: string;
  kind: DriveItemKind;
  mimeType: string;
  sizeBytes: number | null;
  hasContent: boolean;
  previewCapability?: FilePreviewCapability;
  availability: "available" | "archived" | "missing" | "out-of-scope";
  changes: Array<"moved" | "renamed">;
  role: "root" | "selected" | "navigation" | "descendant";
  snapshotName?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type ShareContentSummary = {
  fileCount: number;
  folderCount: number;
  totalSizeBytes: number;
  unavailableCount: number;
  changedCount: number;
};

export type RegisteredShare = {
  token: string;
  workspaceId?: string;
  creatorUserId?: string | null;
  creatorName?: string;
  title: string;
  mode: RegisteredShareMode;
  owner: string;
  rootItemIds: string[];
  allowedItemIds: string[];
  dynamicRootId: string | null;
  allowDownload: boolean;
  allowPreview: boolean;
  expiresDays: number;
  expiresAt?: string | null;
  remark: string;
  policy: RegisteredSharePolicy;
  downloadPolicy?: ShareDownloadPolicy;
  scopeMode?: RegisteredShareScopeMode;
  contentSummary?: ShareContentSummary | null;
  selection?: ShareSelectionInput;
  createdAt: string;
  url?: string;
  revokedAt?: string | null;
  status?: "active" | "revoked" | "expired" | "exhausted";
  visitCount?: number;
  downloadCount?: number;
  lastAccessAt?: string | null;
  riskLevel?: "normal" | "attention" | "high";
  items?: RegisteredShareItem[];
  source?: "api";
};

type ShareApiResponse = RegisteredShare & {
  url: string;
  revokedAt: string | null;
  status?: "active" | "revoked" | "expired" | "exhausted";
  visitCount?: number;
  downloadCount?: number;
  lastAccessAt?: string | null;
  riskLevel?: "normal" | "attention" | "high";
  items?: RegisteredShareItem[];
};

function mapShareApiResponse(response: ShareApiResponse): RegisteredShare {
  return {
    token: response.token,
    workspaceId: response.workspaceId,
    creatorUserId: response.creatorUserId,
    creatorName: response.creatorName,
    title: response.title,
    mode: response.mode,
    owner: response.owner,
    rootItemIds: response.rootItemIds,
    allowedItemIds: response.allowedItemIds,
    dynamicRootId: response.dynamicRootId,
    allowDownload: response.allowDownload,
    allowPreview: response.allowPreview,
    expiresDays: response.expiresDays,
    expiresAt: response.expiresAt ?? null,
    remark: response.remark,
    policy: response.policy,
    downloadPolicy: response.downloadPolicy,
    scopeMode: response.scopeMode ?? "legacy",
    contentSummary: response.contentSummary,
    createdAt: response.createdAt,
    url: response.url,
    revokedAt: response.revokedAt,
    status: response.status,
    visitCount: response.visitCount,
    downloadCount: response.downloadCount,
    lastAccessAt: response.lastAccessAt,
    riskLevel: response.riskLevel,
    items: response.items,
    source: "api",
  };
}

function requestShareApi<T>(
  path: string,
  init?: RequestInit,
  auth: Extract<DriveApiAuthMode, "optional" | "required"> = "required",
): Promise<T> {
  return requestDriveApi<T>(path, init, {
    auth,
    fallbackMessage: apiUnavailableMessage,
    unauthorized: auth === "required" ? "session" : "local",
  });
}

export async function createRegisteredShare(record: RegisteredShare) {
  const response = await requestShareApi<ShareApiResponse>("/shares", {
    method: "POST",
    body: JSON.stringify(record.selection ? {
      workspaceId: record.workspaceId,
      selection: record.selection,
      allowDownload: record.allowDownload,
      allowPreview: record.allowPreview,
      expiresDays: record.expiresDays,
      remark: record.remark,
      policy: record.policy,
    } : {
      title: record.title,
      workspaceId: record.workspaceId,
      mode: record.mode,
      owner: record.owner,
      rootItemIds: record.rootItemIds,
      allowedItemIds: record.allowedItemIds,
      dynamicRootId: record.dynamicRootId,
      allowDownload: record.allowDownload,
      allowPreview: record.allowPreview,
      expiresDays: record.expiresDays,
      remark: record.remark,
      policy: record.policy,
    }),
  });
  return mapShareApiResponse(response);
}

export async function fetchRegisteredShare(token: string, accessSessionId?: string) {
  try {
    const response = await requestShareApi<ShareApiResponse>(
      `/shares/${encodeURIComponent(token)}`,
      accessSessionId
        ? {
            headers: {
              "x-share-access-session": accessSessionId,
            },
          }
        : undefined,
      "optional",
    );
    return mapShareApiResponse(response);
  } catch (error) {
    if (error instanceof DriveApiError && error.status === 404) return undefined;
    throw error;
  }
}

export async function fetchRegisteredShareManagement(token: string) {
  const response = await requestShareApi<ShareApiResponse>(
    `/shares/${encodeURIComponent(token)}/management`,
  );
  return mapShareApiResponse(response);
}

export function fetchRegisteredShareAnalytics(token: string) {
  return requestShareApi<ShareAnalyticsResponse>(
    `/shares/${encodeURIComponent(token)}/analytics`,
  );
}

export async function fetchRegisteredShares() {
  const response = await requestShareApi<ShareApiResponse[]>("/shares");
  return response.map(mapShareApiResponse);
}

export async function fetchRegisteredSharesForWorkspace(workspaceId: string) {
  const response = await requestShareApi<ShareApiResponse[]>(`/shares?workspaceId=${encodeURIComponent(workspaceId)}`);
  return response.map(mapShareApiResponse);
}

export async function revokeRegisteredShare(token: string) {
  const response = await requestShareApi<ShareApiResponse>(`/shares/${encodeURIComponent(token)}`, {
    method: "DELETE",
  });
  return mapShareApiResponse(response);
}

const BATCH_REVOKE_CHUNK_SIZE = 100;

export async function batchRevokeRegisteredShares(tokens: string[]) {
  const uniqueTokens = [
    ...new Set(tokens.map((token) => token.trim()).filter(Boolean)),
  ];
  if (uniqueTokens.length === 0) {
    return {
      failed: [] as string[],
      failedCount: 0,
      revoked: [] as RegisteredShare[],
      revokedCount: 0,
    };
  }

  const revoked: RegisteredShare[] = [];
  const failed: string[] = [];
  let hadSuccessfulChunk = false;

  for (
    let offset = 0;
    offset < uniqueTokens.length;
    offset += BATCH_REVOKE_CHUNK_SIZE
  ) {
    const chunk = uniqueTokens.slice(offset, offset + BATCH_REVOKE_CHUNK_SIZE);
    try {
      const response = await requestShareApi<{
        failed: string[];
        failedCount: number;
        revoked: ShareApiResponse[];
        revokedCount: number;
      }>("/shares/batch-revoke", {
        body: JSON.stringify({ tokens: chunk }),
        method: "POST",
      });
      hadSuccessfulChunk = true;
      revoked.push(...response.revoked.map(mapShareApiResponse));
      failed.push(...response.failed);
    } catch (error) {
      if (!hadSuccessfulChunk) {
        throw error;
      }
      failed.push(...uniqueTokens.slice(offset));
      break;
    }
  }

  return {
    failed,
    failedCount: failed.length,
    revoked,
    revokedCount: revoked.length,
  };
}

export async function renewRegisteredShare(token: string, extendDays: number) {
  const response = await requestShareApi<ShareApiResponse>(
    `/shares/${encodeURIComponent(token)}/renew`,
    {
      body: JSON.stringify({ extendDays }),
      method: "PATCH",
    },
  );
  return mapShareApiResponse(response);
}

export function getShareItems(record: RegisteredShare, sourceItems?: DriveItem[]) {
  const allowedIds = record.items === undefined
    ? record.allowedItemIds
    : record.items.map((item) => item.id);
  const allowed = new Set(allowedIds);
  const rootItems = record.rootItemIds.map((id) => findDriveItem(id, sourceItems)).filter((item): item is DriveItem => Boolean(item));
  const allowedItems = [...allowed].map((id) => findDriveItem(id, sourceItems)).filter((item): item is DriveItem => Boolean(item));

  return {
    allowed,
    allowedItems,
    rootItems,
  };
}

export function getVisibleRegisteredShareItems(record: RegisteredShare, folderId: string | null, sourceItems?: DriveItem[]) {
  const { allowed, rootItems } = getShareItems(record, sourceItems);
  if (!folderId) return rootItems;
  return getChildItems(folderId, sourceItems).filter((item) => allowed.has(item.id));
}

export function getRegisteredShareParent(record: RegisteredShare, folderId: string | null, sourceItems?: DriveItem[]) {
  if (!folderId) return null;
  if (record.rootItemIds.includes(folderId)) return null;
  const folder = findDriveItem(folderId, sourceItems);
  if (!folder?.parentId) return null;
  if (
    folder.parentId === record.dynamicRootId &&
    !record.rootItemIds.includes(record.dynamicRootId)
  ) {
    return null;
  }
  return getShareItems(record, sourceItems).allowed.has(folder.parentId) ? folder.parentId : null;
}

export function collectShareDescendants(item: DriveItem, sourceItems?: DriveItem[]) {
  const collected: DriveItem[] = [];
  const walk = (parentId: string) => {
    getChildItems(parentId, sourceItems).forEach((child) => {
      collected.push(child);
      if (getItemKind(child) === "folder") walk(child.id);
    });
  };

  if (getItemKind(item) === "folder") walk(item.id);
  return collected;
}
