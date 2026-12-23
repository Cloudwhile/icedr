import { requestDriveApi } from "./drive-api-client";
import type {
  AuditEventsPageResponse,
  BatchDownloadIntentResponse,
  BatchFileNodeOperationResponse,
  DownloadIntentResponse,
  DriveSpaceScope,
  FileNodeContentResponse,
  FileNodeDocumentMetaResponse,
  FileNodeListState,
  FileNodeResponse,
  FileNodeSearchQuery,
  FileNodeSearchResultResponse,
  FileTagColor,
  FileTagItem,
  FileVersionResponse,
  ShareAccessSession,
} from "./drive-api-types";

export async function fetchAuditEvents(
  filters: {
    workspaceId?: string;
    shareToken?: string;
    nodeId?: string;
    action?: string;
    limit?: number;
    offset?: number;
  } = {},
) {
  const query = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "")
      query.set(key, String(value));
  });
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestDriveApi<AuditEventsPageResponse>(`/audit/events${suffix}`);
}

export async function fetchFileNodes(
  filters: {
    workspaceId?: string;
    parentNodeId?: string | null;
    spaceScope?: DriveSpaceScope;
  } = {},
) {
  const query = new URLSearchParams();
  if (filters.workspaceId) query.set("workspaceId", filters.workspaceId);
  if (filters.parentNodeId !== undefined && filters.parentNodeId !== null) {
    query.set("parentNodeId", filters.parentNodeId);
  }
  if (filters.spaceScope) query.set("spaceScope", filters.spaceScope);
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestDriveApi<FileNodeResponse[]>(`/file-nodes${suffix}`);
}

export async function fetchFileNodesByState(
  filters: {
    workspaceId?: string;
    parentNodeId?: string | null;
    state?: FileNodeListState;
    spaceScope?: DriveSpaceScope;
  } = {},
) {
  const query = new URLSearchParams();
  if (filters.workspaceId) query.set("workspaceId", filters.workspaceId);
  if (filters.parentNodeId !== undefined && filters.parentNodeId !== null) {
    query.set("parentNodeId", filters.parentNodeId);
  }
  if (filters.state) query.set("state", filters.state);
  if (filters.spaceScope) query.set("spaceScope", filters.spaceScope);
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestDriveApi<FileNodeResponse[]>(`/file-nodes${suffix}`);
}

export async function searchFileNodes(filters: FileNodeSearchQuery = {}) {
  const query = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (key === "parentNodeId" && value === null) {
      query.set(key, "");
      return;
    }
    if (value !== undefined && value !== null && value !== "")
      query.set(key, String(value));
  });
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestDriveApi<FileNodeSearchResultResponse>(
    `/file-nodes/search${suffix}`,
  );
}

export function fetchFileNode(id: string) {
  return requestDriveApi<FileNodeResponse>(
    `/file-nodes/${encodeURIComponent(id)}`,
  );
}

export function updateFileNodeState(
  id: string,
  state: { starred?: boolean; archived?: boolean },
) {
  return requestDriveApi<FileNodeResponse>(
    `/file-nodes/${encodeURIComponent(id)}/state`,
    {
      method: "PATCH",
      body: JSON.stringify(state),
    },
  );
}

export function restoreFileNode(
  id: string,
  input: { parentNodeId?: string | null; name?: string } = {},
) {
  return requestDriveApi<FileNodeResponse>(
    `/file-nodes/${encodeURIComponent(id)}/restore`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function permanentlyDeleteFileNode(id: string) {
  return requestDriveApi<{ deleted: number; id: string; ok: true }>(
    `/file-nodes/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );
}

export function batchArchiveFileNodes(ids: string[]) {
  return requestDriveApi<BatchFileNodeOperationResponse>(
    "/file-nodes/batch/archive",
    {
      method: "POST",
      body: JSON.stringify({ ids }),
    },
  );
}

export function batchRestoreFileNodes(ids: string[]) {
  return requestDriveApi<BatchFileNodeOperationResponse>(
    "/file-nodes/batch/restore",
    {
      method: "POST",
      body: JSON.stringify({ ids }),
    },
  );
}

export function batchMoveFileNodes(ids: string[], parentNodeId: string | null) {
  return requestDriveApi<BatchFileNodeOperationResponse>(
    "/file-nodes/batch/move",
    {
      method: "POST",
      body: JSON.stringify({ ids, parentNodeId }),
    },
  );
}

export function createBatchFileDownloadIntents(ids: string[]) {
  return requestDriveApi<BatchDownloadIntentResponse>(
    "/file-nodes/batch/download-intents",
    {
      method: "POST",
      body: JSON.stringify({ ids }),
    },
  );
}

export function createFolderNode(input: {
  name: string;
  owner?: string;
  parentNodeId?: string | null;
  spaceScope?: DriveSpaceScope;
  workspaceId: string;
}) {
  return requestDriveApi<FileNodeResponse>("/file-nodes/folders", {
    method: "POST",
    body: JSON.stringify({
      ...input,
      parentNodeId: input.parentNodeId ?? undefined,
    }),
  });
}

export function renameFileNode(id: string, name: string) {
  return requestDriveApi<FileNodeResponse>(
    `/file-nodes/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ name }),
    },
  );
}

export function moveFileNode(id: string, parentNodeId: string | null) {
  return requestDriveApi<FileNodeResponse>(
    `/file-nodes/${encodeURIComponent(id)}/move`,
    {
      method: "POST",
      body: JSON.stringify({ parentNodeId }),
    },
  );
}

export function copyFileNode(
  id: string,
  input: { name?: string; parentNodeId?: string | null } = {},
) {
  return requestDriveApi<FileNodeResponse>(
    `/file-nodes/${encodeURIComponent(id)}/copy`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function fetchFileNodeContent(
  id: string,
  options?: { headOnly?: boolean; signal?: AbortSignal },
) {
  const suffix = options?.headOnly ? "?headOnly=true" : "";
  return requestDriveApi<FileNodeContentResponse>(
    `/file-nodes/${encodeURIComponent(id)}/content${suffix}`,
    options?.signal ? { signal: options.signal } : undefined,
  );
}

export function updateFileNodeContent(
  id: string,
  content: string,
  options?: { expectedEtag?: string },
) {
  const headers: Record<string, string> = {};
  if (options?.expectedEtag) {
    headers["If-Match"] = options.expectedEtag;
  }
  return requestDriveApi<FileNodeContentResponse>(
    `/file-nodes/${encodeURIComponent(id)}/content`,
    {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        content,
        ...(options?.expectedEtag ? { expectedEtag: options.expectedEtag } : {}),
      }),
    },
  );
}

const DOCX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function fetchFileNodeDocumentMeta(
  id: string,
  options?: { signal?: AbortSignal },
) {
  return requestDriveApi<FileNodeDocumentMetaResponse>(
    `/file-nodes/${encodeURIComponent(id)}/document-meta`,
    options?.signal ? { signal: options.signal } : undefined,
  );
}

export function updateFileNodeDocumentContent(
  id: string,
  bytes: Uint8Array,
  options?: { expectedEtag?: string },
) {
  const headers: Record<string, string> = {
    "Content-Type": DOCX_CONTENT_TYPE,
  };
  if (options?.expectedEtag) {
    headers["If-Match"] = options.expectedEtag;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return requestDriveApi<FileNodeDocumentMetaResponse>(
    `/file-nodes/${encodeURIComponent(id)}/document-content`,
    {
      method: "PUT",
      headers,
      body: new Blob([copy], { type: DOCX_CONTENT_TYPE }),
    },
  );
}

export function createFileDownloadIntent(
  id: string,
  workspaceId?: string,
  purpose: "download" | "preview" = "download",
  options?: { signal?: AbortSignal },
) {
  return requestDriveApi<DownloadIntentResponse>(
    `/file-nodes/${encodeURIComponent(id)}/download-intents`,
    {
      method: "POST",
      body: JSON.stringify({ purpose, workspaceId }),
      signal: options?.signal,
    },
  );
}

export function fetchFileVersions(id: string) {
  return requestDriveApi<FileVersionResponse[]>(
    `/file-nodes/${encodeURIComponent(id)}/versions`,
  );
}

export function createFileVersionDownloadIntent(id: string, versionId: string) {
  return requestDriveApi<DownloadIntentResponse>(
    `/file-nodes/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/download-intents`,
    {
      method: "POST",
    },
  );
}

export function restoreFileVersion(id: string, versionId: string) {
  return requestDriveApi<FileNodeResponse>(
    `/file-nodes/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/restore`,
    {
      method: "POST",
    },
  );
}

export function fetchFileTags(
  filters: {
    workspaceId?: string;
    spaceScope?: DriveSpaceScope;
  } = {},
) {
  const query = new URLSearchParams();
  if (filters.workspaceId) query.set("workspaceId", filters.workspaceId);
  if (filters.spaceScope) query.set("spaceScope", filters.spaceScope);
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestDriveApi<FileTagItem[]>(`/file-tags${suffix}`);
}

export function createFileTag(input: {
  workspaceId: string;
  spaceScope?: DriveSpaceScope;
  name: string;
  color?: FileTagColor;
}) {
  return requestDriveApi<FileTagItem>("/file-tags", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateFileTag(
  id: string,
  input: {
    name?: string;
    color?: FileTagColor;
  },
) {
  return requestDriveApi<FileTagItem>(`/file-tags/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function deleteFileTag(id: string) {
  return requestDriveApi<{ deleted: true; id: string }>(
    `/file-tags/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );
}

export function mergeFileTag(id: string, targetTagId: string) {
  return requestDriveApi<FileTagItem>(
    `/file-tags/${encodeURIComponent(id)}/merge`,
    {
      method: "POST",
      body: JSON.stringify({ targetTagId }),
    },
  );
}

export function updateFileNodeTags(nodeId: string, tagIds: string[]) {
  return requestDriveApi<FileNodeResponse>(
    `/file-nodes/${encodeURIComponent(nodeId)}/tags`,
    {
      method: "PUT",
      body: JSON.stringify({ tagIds }),
    },
  );
}

export function createShareAnonymousAccessSession(token: string) {
  return requestDriveApi<ShareAccessSession>(
    `/shares/${encodeURIComponent(token)}/access-sessions/anonymous`,
    {
      method: "POST",
    },
    { auth: "none" },
  );
}

export function createShareAccountAccessSession(token: string) {
  return requestDriveApi<ShareAccessSession>(
    `/shares/${encodeURIComponent(token)}/access-sessions/account`,
    {
      method: "POST",
    },
    {
      // The public share page owns its login redirect and feedback.
      auth: "optional",
      unauthorized: "session",
    },
  );
}

export function sendShareEmailCode(token: string, email: string) {
  return requestDriveApi<{
    configured: boolean;
    delivery: string;
    expiresAt: string;
  }>(
    `/shares/${encodeURIComponent(token)}/access-sessions/email-code`,
    {
      method: "POST",
      body: JSON.stringify({ email }),
    },
    { auth: "none" },
  );
}

export function verifyShareEmailCode(
  token: string,
  email: string,
  code: string,
) {
  return requestDriveApi<ShareAccessSession>(
    `/shares/${encodeURIComponent(token)}/access-sessions/verify-email`,
    {
      method: "POST",
      body: JSON.stringify({ email, code }),
    },
    { auth: "none" },
  );
}

export function verifySharePasscode(token: string, passcode: string) {
  return requestDriveApi<ShareAccessSession>(
    `/shares/${encodeURIComponent(token)}/access-sessions/passcode`,
    {
      method: "POST",
      body: JSON.stringify({ passcode }),
    },
    { auth: "optional", unauthorized: "local" },
  );
}

