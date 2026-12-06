import type { DriveItem } from "@/features/file/model";
import {
  resolveTaskLifecycleErrorMessage,
  resolveTaskLifecycleStatus,
} from "@/features/file/task-lifecycle";
import {
  buildApiUrl,
  createBatchFileDownloadIntents,
  createFileDownloadIntent,
  createFileVersionDownloadIntent,
  DriveApiError,
  fetchDriveApiResponse,
  type ShareDownloadPolicyDecision,
  type TransferTaskLifecycle,
  type TransferTaskStatus,
} from "@/lib/drive-api";

type DownloadIntentResponse = {
  availableAt: string;
  downloadId: string;
  downloadUrl: string;
  errorMessage?: string | null;
  expiresAt: string;
  failureCode?: string | null;
  filename: string;
  lifecycle?: TransferTaskLifecycle;
  method: "stream" | "manifest";
  policyDecision?: ShareDownloadPolicyDecision;
  purpose: "download" | "preview";
  retryable?: boolean;
  status?: TransferTaskStatus | "cancelled" | "queued" | "ready";
};

export async function downloadSharedDriveItem(
  token: string,
  item: DriveItem,
  accessSessionId?: string,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (accessSessionId) headers["X-Share-Access-Session"] = accessSessionId;
  const intentResponse = await fetchDriveApiResponse(
    `/shares/${encodeURIComponent(token)}/items/${encodeURIComponent(item.id)}/download-intents`,
    {
      body: JSON.stringify({ purpose: "download" }),
      headers,
      method: "POST",
    },
    {
      auth: "optional",
      fallbackMessage: "Download intent failed",
      unauthorized: "local",
    },
  );

  const intent = (await intentResponse.json()) as DownloadIntentResponse;
  assertDownloadIntentUsable(intent);
  openDownloadUrl(buildApiUrl(intent.downloadUrl));
}

export async function createSharedDriveItemBlobUrl(
  token: string,
  item: DriveItem,
  accessSessionId?: string,
  options?: { expectedMode?: "pdf" | "default"; signal?: AbortSignal },
) {
  const intent = await requestSharedPreviewDownloadIntent(
    token,
    item,
    accessSessionId,
    options?.signal,
  );
  return createDownloadBlobUrl(intent.downloadUrl, options);
}

export async function createSharedDriveItemSourceUrl(
  token: string,
  item: DriveItem,
  accessSessionId?: string,
  options?: { signal?: AbortSignal },
) {
  const intent = await requestSharedPreviewDownloadIntent(
    token,
    item,
    accessSessionId,
    options?.signal,
  );
  return buildApiUrl(intent.downloadUrl);
}

async function requestSharedPreviewDownloadIntent(
  token: string,
  item: DriveItem,
  accessSessionId?: string,
  signal?: AbortSignal,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (accessSessionId) headers["X-Share-Access-Session"] = accessSessionId;
  const intentResponse = await fetchDriveApiResponse(
    `/shares/${encodeURIComponent(token)}/items/${encodeURIComponent(item.id)}/download-intents`,
    {
      body: JSON.stringify({ purpose: "preview" }),
      headers,
      method: "POST",
      signal,
    },
    {
      auth: "optional",
      fallbackMessage: "Download intent failed",
      unauthorized: "local",
    },
  );

  const intent = (await intentResponse.json()) as DownloadIntentResponse;
  assertDownloadIntentUsable(intent);
  return intent;
}

export async function downloadWorkspaceDriveItem(item: DriveItem, workspaceId?: string) {
  const intent = await createFileDownloadIntent(item.id, workspaceId, "download");
  assertDownloadIntentUsable(intent);
  openDownloadUrl(buildApiUrl(intent.downloadUrl));
}

const multiDownloadStaggerMs = 150;

export async function downloadWorkspaceDriveItems(items: DriveItem[]) {
  const batch = await createBatchFileDownloadIntents(items.map((item) => item.id));
  batch.succeeded.forEach((intent) => assertDownloadIntentUsable(intent));
  for (let index = 0; index < batch.succeeded.length; index += 1) {
    const intent = batch.succeeded[index];
    if (index > 0) {
      await new Promise((resolve) => setTimeout(resolve, multiDownloadStaggerMs));
    }
    openDownloadUrl(buildApiUrl(intent.downloadUrl));
  }
  return batch;
}

export async function downloadWorkspaceFileVersion(item: DriveItem, versionId: string) {
  const intent = await createFileVersionDownloadIntent(item.id, versionId);
  assertDownloadIntentUsable(intent);
  openDownloadUrl(buildApiUrl(intent.downloadUrl));
}

export async function createWorkspaceDriveItemBlobUrl(
  item: DriveItem,
  workspaceId?: string,
  options?: { expectedMode?: "pdf" | "default"; signal?: AbortSignal },
) {
  const intent = await createFileDownloadIntent(item.id, workspaceId, "preview", {
    signal: options?.signal,
  });
  assertDownloadIntentUsable(intent);
  return createDownloadBlobUrl(intent.downloadUrl, options);
}

export async function createWorkspaceDriveItemSourceUrl(
  item: DriveItem,
  workspaceId?: string,
  options?: { signal?: AbortSignal },
) {
  const intent = await createFileDownloadIntent(item.id, workspaceId, "preview", {
    signal: options?.signal,
  });
  assertDownloadIntentUsable(intent);
  return buildApiUrl(intent.downloadUrl);
}

export function assertDownloadIntentUsable(
  intent: Pick<
    DownloadIntentResponse,
    "errorMessage" | "expiresAt" | "failureCode" | "lifecycle" | "retryable" | "status"
  >,
  now = new Date(),
) {
  const hasExplicitStatus = Boolean(intent.lifecycle || intent.status);
  const status = hasExplicitStatus ? resolveTaskLifecycleStatus(intent) : "completed";
  const canonicalExpiry = intent.lifecycle?.expiresAt ?? intent.expiresAt;
  const expiryMs = canonicalExpiry
    ? new Date(canonicalExpiry).getTime()
    : Number.POSITIVE_INFINITY;
  const expiredByTime = !Number.isFinite(expiryMs) || expiryMs <= now.getTime();
  const legacyReady = !intent.lifecycle && intent.status === "ready";
  const unavailableStatus = hasExplicitStatus && status !== "pending" && !legacyReady;
  if (!unavailableStatus && !expiredByTime) return;

  const expired = status === "expired" || expiredByTime;
  const errorCode = intent.lifecycle?.errorCode
    ?? intent.failureCode
    ?? (expired ? "DOWNLOAD_INTENT_EXPIRED" : "DOWNLOAD_FAILED");
  const message = resolveTaskLifecycleErrorMessage(intent)
    ?? (expired
      ? "Download intent expired"
      : status === "completed"
        ? "Download intent has already been used"
        : "Download intent is not ready");
  throw new DriveApiError(message, expired ? 410 : 409, errorCode);
}

const activeUnsafeBlobMimePattern =
  /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|text\/javascript|application\/javascript|application\/ecmascript|.+?\+xml)$/i;

export function hasPdfMagicHeader(bytes: Uint8Array) {
  const windowLength = Math.min(bytes.byteLength, 1024);
  for (let i = 0; i <= windowLength - 5; i += 1) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

export async function toSafePdfBlobUrl(sourceUrlOrBlob: string | Blob) {
  let buffer: ArrayBuffer;
  if (typeof sourceUrlOrBlob === "string") {
    const response = await fetch(sourceUrlOrBlob);
    if (!response.ok) {
      throw new Error(`Preview fetch failed (${response.status})`);
    }
    buffer = await response.arrayBuffer();
  } else {
    buffer = await sourceUrlOrBlob.arrayBuffer();
  }
  const bytes = new Uint8Array(buffer);
  if (!hasPdfMagicHeader(bytes)) {
    throw new Error("Invalid PDF content");
  }
  return URL.createObjectURL(new Blob([buffer], { type: "application/pdf" }));
}

async function createDownloadBlobUrl(
  downloadUrl: string,
  options?: { expectedMode?: "pdf" | "default"; signal?: AbortSignal },
) {
  const response = await fetchDriveApiResponse(
    downloadUrl,
    options?.signal ? { signal: options.signal } : undefined,
    {
      auth: "none",
      fallbackMessage: "Download failed",
      unauthorized: "local",
    },
  );
  if (options?.expectedMode === "pdf") {
    const buffer = await response.arrayBuffer();
    if (!hasPdfMagicHeader(new Uint8Array(buffer))) {
      throw new Error("Invalid PDF content");
    }
    return URL.createObjectURL(new Blob([buffer], { type: "application/pdf" }));
  }
  const blob = await response.blob();
  const essence = blob.type.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (essence && activeUnsafeBlobMimePattern.test(essence)) {
    const safeBlob = new Blob([blob], { type: "application/octet-stream" });
    return URL.createObjectURL(safeBlob);
  }
  return URL.createObjectURL(blob);
}

function openDownloadUrl(url: string) {
  if (typeof document === "undefined") return;
  const anchor = document.createElement("a");
  anchor.href = url;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
