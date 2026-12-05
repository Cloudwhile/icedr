import { requestDriveApi } from "./drive-api-client";
import type {
  CreateStorageMigrationTaskInput,
  CreateStoragePolicyInput,
  DriveSpaceScope,
  FilePolicySettings,
  ResolvedStoragePolicySummary,
  StorageMigrationResultList,
  StorageMigrationResultStatus,
  StorageMigrationTask,
  StorageMigrationTaskList,
  StorageMountListResponse,
  StoragePlacementSummary,
  StoragePolicyItem,
  StoragePolicyListResponse,
  StoragePolicyTestResponse,
  StorageSettings,
  StorageSettingsInput,
  StorageTestResponse,
  StorageUsage,
  StorageUsageBreakdown,
  SystemOverview,
  SystemUpdateStatus,
  TestStoragePolicyInput,
  TransferResponse,
  TransferTaskFailureCode,
  TransferTaskStatus,
  UpdateStoragePolicyInput,
  UserStorageQuota,
  WorkspaceShareSettings,
} from "./drive-api-types";

export function fetchStorageSettings() {
  return requestDriveApi<StorageSettings>("/storage/settings");
}

export function fetchSystemOverview() {
  return requestDriveApi<SystemOverview>("/system/overview");
}

export function fetchSystemUpdateStatus() {
  return requestDriveApi<SystemUpdateStatus>("/system/updates");
}

export function fetchStorageUsage(
  workspaceId: string,
  spaceScope: DriveSpaceScope = "workspace",
) {
  const query = new URLSearchParams({ workspaceId, spaceScope });
  return requestDriveApi<StorageUsage>(`/storage/usage?${query.toString()}`);
}

export function fetchStorageUsageBreakdown(workspaceId: string) {
  return requestDriveApi<StorageUsageBreakdown>(
    `/storage/usage/breakdown?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
}

export function updateWorkspaceStorageQuota(input: {
  workspaceId: string;
  quotaBytes?: number | null;
  defaultUserQuotaBytes?: number | null;
}) {
  return requestDriveApi<StorageUsage>("/storage/usage/quota", {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function updateUserStorageQuota(input: {
  email?: string;
  quotaBytes?: number | null;
  userId?: string;
  workspaceId?: string;
}) {
  return requestDriveApi<UserStorageQuota>("/storage/usage/user-quota", {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function fetchFilePolicySettings() {
  return requestDriveApi<FilePolicySettings>("/file-nodes/trash-policy");
}

export function updateFilePolicySettings(
  settings: Partial<Omit<FilePolicySettings, "updatedAt">>,
) {
  return requestDriveApi<FilePolicySettings>("/file-nodes/trash-policy", {
    method: "PATCH",
    body: JSON.stringify(settings),
  });
}

export function updateStorageSettings(settings: StorageSettingsInput) {
  return requestDriveApi<StorageSettings>("/storage/settings", {
    method: "PATCH",
    body: JSON.stringify(settings),
  });
}

export function testStorageSettings(settings: StorageSettingsInput) {
  return requestDriveApi<StorageTestResponse>("/storage/settings/test", {
    method: "POST",
    body: JSON.stringify(settings),
  });
}

export function fetchStoragePolicies() {
  return requestDriveApi<StoragePolicyListResponse>("/storage/policies");
}

export function createStoragePolicy(input: CreateStoragePolicyInput) {
  return requestDriveApi<StoragePolicyItem>("/storage/policies", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateStoragePolicy(
  policyId: string,
  input: UpdateStoragePolicyInput,
) {
  return requestDriveApi<StoragePolicyItem>(
    `/storage/policies/${encodeURIComponent(policyId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

export function activateStoragePolicy(
  policyId: string,
  setAsDefault = false,
) {
  return requestDriveApi<StoragePolicyItem>(
    `/storage/policies/${encodeURIComponent(policyId)}/activate`,
    {
      method: "POST",
      body: JSON.stringify({ setAsDefault }),
    },
  );
}

export function deleteStoragePolicy(policyId: string) {
  return requestDriveApi<{ deleted: boolean; id: string }>(
    `/storage/policies/${encodeURIComponent(policyId)}`,
    {
      method: "DELETE",
    },
  );
}

export function testStoragePolicy(input: TestStoragePolicyInput) {
  return requestDriveApi<StoragePolicyTestResponse>("/storage/policies/test", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function fetchStorageMounts(workspaceId = "workspace-default") {
  return requestDriveApi<StorageMountListResponse>(
    `/storage/mounts?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
}

export function fetchEffectiveStorageMount(
  workspaceId = "workspace-default",
  nodeId?: string | null,
) {
  const query = new URLSearchParams({ workspaceId });
  if (nodeId) query.set("nodeId", nodeId);
  return requestDriveApi<ResolvedStoragePolicySummary>(
    `/storage/mounts/effective?${query.toString()}`,
  );
}

export function updateWorkspaceStorageMount(
  workspaceId: string,
  policyId: string | null,
) {
  return requestDriveApi<StorageMountListResponse>(
    `/storage/mounts/workspace/${encodeURIComponent(workspaceId)}`,
    {
      method: "PUT",
      body: JSON.stringify({ policyId }),
    },
  );
}

export function updateFolderStorageMount(
  nodeId: string,
  policyId: string | null,
) {
  return requestDriveApi<ResolvedStoragePolicySummary>(
    `/storage/mounts/folder/${encodeURIComponent(nodeId)}`,
    {
      method: "PUT",
      body: JSON.stringify({ policyId }),
    },
  );
}

export function fetchStoragePlacement(workspaceId?: string) {
  const suffix = workspaceId
    ? `?workspaceId=${encodeURIComponent(workspaceId)}`
    : "";
  return requestDriveApi<StoragePlacementSummary>(`/storage/placement${suffix}`);
}

export function fetchStorageMigrationTasks(
  filters: { limit?: number; offset?: number; workspaceId?: string } = {},
) {
  const query = new URLSearchParams();
  if (filters.limit !== undefined) query.set("limit", String(filters.limit));
  if (filters.offset !== undefined) query.set("offset", String(filters.offset));
  if (filters.workspaceId) query.set("workspaceId", filters.workspaceId);
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestDriveApi<StorageMigrationTaskList>(`/storage/migrations${suffix}`);
}

export function createStorageMigrationTask(
  input: CreateStorageMigrationTaskInput,
) {
  return requestDriveApi<StorageMigrationTask>("/storage/migrations", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function fetchStorageMigrationTask(taskId: string) {
  return requestDriveApi<StorageMigrationTask>(
    `/storage/migrations/${encodeURIComponent(taskId)}`,
  );
}

export function fetchStorageMigrationResults(
  taskId: string,
  filters: {
    limit?: number;
    offset?: number;
    status?: StorageMigrationResultStatus;
  } = {},
) {
  const query = new URLSearchParams();
  if (filters.status) query.set("status", filters.status);
  if (filters.limit !== undefined) query.set("limit", String(filters.limit));
  if (filters.offset !== undefined) query.set("offset", String(filters.offset));
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestDriveApi<StorageMigrationResultList>(
    `/storage/migrations/${encodeURIComponent(taskId)}/results${suffix}`,
  );
}

export function cancelStorageMigrationTask(taskId: string) {
  return requestDriveApi<StorageMigrationTask>(
    `/storage/migrations/${encodeURIComponent(taskId)}/cancel`,
    {
      method: "POST",
    },
  );
}

export function retryStorageMigrationTask(taskId: string, resultIds?: string[]) {
  return requestDriveApi<StorageMigrationTask>(
    `/storage/migrations/${encodeURIComponent(taskId)}/retry`,
    {
      method: "POST",
      body: JSON.stringify(resultIds?.length ? { resultIds } : {}),
    },
  );
}

export function fetchWorkspaceShareSettings(workspaceId: string) {
  return requestDriveApi<WorkspaceShareSettings>(
    `/workspaces/${encodeURIComponent(workspaceId)}/share-settings`,
  );
}

export function updateWorkspaceShareSettings(
  workspaceId: string,
  settings: Omit<WorkspaceShareSettings, "workspaceId" | "updatedAt">,
) {
  return requestDriveApi<WorkspaceShareSettings>(
    `/workspaces/${encodeURIComponent(workspaceId)}/share-settings`,
    {
      method: "PATCH",
      body: JSON.stringify(settings),
    },
  );
}

export function fetchTransfers(
  filters: { workspaceId?: string; limit?: number } = {},
) {
  const query = new URLSearchParams();
  if (filters.workspaceId) query.set("workspaceId", filters.workspaceId);
  if (filters.limit) query.set("limit", String(filters.limit));
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return requestDriveApi<TransferResponse[]>(`/transfers${suffix}`);
}

export function updateTransfer(
  id: string,
  input: {
    expectedStatus?: TransferTaskStatus;
    failureCode?: TransferTaskFailureCode;
    status: "running" | "paused" | "failed" | "canceled";
    progress?: number;
  },
) {
  return requestDriveApi<TransferResponse>(
    `/transfers/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

export function deleteTransfer(id: string) {
  return requestDriveApi<{ ok: boolean }>(
    `/transfers/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );
}

