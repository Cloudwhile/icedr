import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminStorageMigrationPanel } from "./admin-storage-migration-panel";
import { palettes } from "@/features/file/model";
import type {
  StorageMigrationTask,
  StoragePlacementSummary,
  StorageSettings,
} from "@/lib/drive-api";

const mockFetchPlacement = vi.fn();
const mockFetchTasks = vi.fn();
const mockFetchTask = vi.fn();
const mockFetchResults = vi.fn();
const mockCreateTask = vi.fn();
const mockCancelTask = vi.fn();
const mockRetryTask = vi.fn();

vi.mock("@/lib/drive-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/drive-api")>();
  return {
    ...actual,
    cancelStorageMigrationTask: (...args: unknown[]) => mockCancelTask(...args),
    createStorageMigrationTask: (...args: unknown[]) => mockCreateTask(...args),
    fetchStorageMigrationResults: (...args: unknown[]) =>
      mockFetchResults(...args),
    fetchStorageMigrationTask: (...args: unknown[]) => mockFetchTask(...args),
    fetchStorageMigrationTasks: (...args: unknown[]) => mockFetchTasks(...args),
    fetchStoragePlacement: (...args: unknown[]) => mockFetchPlacement(...args),
    retryStorageMigrationTask: (...args: unknown[]) => mockRetryTask(...args),
  };
});

const stableTranslate = (
  key: string,
  values?: Record<string, string | number>,
) => (values ? `${key}:${JSON.stringify(values)}` : key);

vi.mock("@/i18n/react", () => ({
  useTranslations: () => stableTranslate,
}));

const sampleSettings: StorageSettings = {
  accessKeyId: "ak",
  bucket: "icedr-prod",
  distributedStorageEnabled: true,
  endpoint: "https://s3.us-east-1.amazonaws.com",
  forcePathStyle: false,
  hybridObjectThresholdBytes: 10 * 1024 * 1024,
  localRoot: "data/local-files",
  objectStorageConfigured: true,
  physicalAvailableBytes: 1024 * 1024 * 1024,
  physicalCapacityBytes: 2 * 1024 * 1024 * 1024,
  physicalCapacityCheckedAt: new Date(0).toISOString(),
  physicalCapacityKnown: true,
  physicalCapacityReason: null,
  physicalQuotaLimitBytes: null,
  quotaBytes: null,
  region: "us-east-1",
  secretAccessKeyConfigured: true,
  storageMode: "hybrid",
  storagePreset: "aws",
  storageProvider: "hybrid",
  updatedAt: new Date(0).toISOString(),
};

const samplePlacement: StoragePlacementSummary = {
  activeUploads: { local: 0, multipart: 0, total: 0 },
  checkedAt: new Date(0).toISOString(),
  eligibleForMigration: {
    localToObjectBytes: 3 * 1024 * 1024,
    localToObjectCount: 3,
    objectToLocalBytes: 25 * 1024 * 1024,
    objectToLocalCount: 2,
    rebalanceToLocalBytes: 1024 * 1024,
    rebalanceToLocalCount: 1,
    rebalanceToObjectBytes: 2 * 1024 * 1024,
    rebalanceToObjectCount: 1,
    rebalanceTotalBytes: 3 * 1024 * 1024,
    rebalanceTotalCount: 2,
  },
  hybridObjectThresholdBytes: 10 * 1024 * 1024,
  local: {
    fileBytes: 2 * 1024 * 1024,
    fileCount: 2,
    totalBytes: 3 * 1024 * 1024,
    totalCount: 3,
    versionBytes: 1024 * 1024,
    versionCount: 1,
  },
  object: {
    fileBytes: 20 * 1024 * 1024,
    fileCount: 1,
    totalBytes: 25 * 1024 * 1024,
    totalCount: 2,
    versionBytes: 5 * 1024 * 1024,
    versionCount: 1,
  },
  objectStorageConfigured: true,
  storageMode: "hybrid",
  storagePreset: "aws",
};

describe("AdminStorageMigrationPanel", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchPlacement.mockResolvedValue(samplePlacement);
    mockFetchTasks.mockResolvedValue({ items: [], limit: 8, offset: 0, total: 0 });
    mockFetchResults.mockResolvedValue({ items: [], limit: 20, offset: 0, total: 0 });
  });

  it("renders local and S3 placement metrics and starts a confirmed migration task with progress bar", async () => {
    const runningTask: StorageMigrationTask = {
      actorUserId: "admin-1",
      batchSize: 50,
      concurrency: 2,
      createdAt: new Date().toISOString(),
      deleteSource: true,
      dryRun: false,
      failureCode: null,
      failureMessage: null,
      finishedAt: null,
      id: "migtask_active",
      mode: "local-to-object",
      progress: {
        bytesTransferred: 1024 * 1024,
        failed: 0,
        migrated: 1,
        processed: 1,
        skipped: 0,
        sourcesDeleted: 1,
        total: 3,
      },
      retryOfTaskId: null,
      snapshotAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      status: "running",
      thresholdBytes: null,
      workspaceId: null,
    };
    mockCreateTask.mockResolvedValue(runningTask);
    mockFetchTask.mockResolvedValue(runningTask);

    render(
      <AdminStorageMigrationPanel
        locale="en"
        palette={palettes.light}
        storageSettings={sampleSettings}
        timeZone="UTC"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("placement-local-bytes")).toHaveTextContent("3 MiB");
      expect(screen.getByTestId("placement-object-bytes")).toHaveTextContent("25 MiB");
    });

    fireEvent.click(screen.getByLabelText("storageMigration.deleteSourceOption"));
    fireEvent.click(
      screen.getByRole("button", { name: "storageMigration.startAction" }),
    );

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "storageMigration.confirmStartButton",
      }),
    );

    await waitFor(() => {
      expect(mockCreateTask).toHaveBeenCalledWith({
        deleteSource: true,
        dryRun: false,
        mode: "local-to-object",
      });
    });

    const progress = await screen.findByRole("progressbar");
    expect(progress).toHaveAttribute("value", "1");
    expect(progress).toHaveAttribute("max", "3");
  });

  it("displays failed migration items and allows retrying failed objects", async () => {
    const failedTask: StorageMigrationTask = {
      actorUserId: "admin-1",
      batchSize: 50,
      concurrency: 2,
      createdAt: new Date().toISOString(),
      deleteSource: false,
      dryRun: false,
      failureCode: null,
      failureMessage: null,
      finishedAt: new Date().toISOString(),
      id: "migtask_done",
      mode: "object-to-local",
      progress: {
        bytesTransferred: 1024,
        failed: 1,
        migrated: 1,
        processed: 2,
        skipped: 0,
        sourcesDeleted: 0,
        total: 2,
      },
      retryOfTaskId: null,
      snapshotAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      status: "completed",
      thresholdBytes: null,
      workspaceId: null,
    };
    mockFetchTasks.mockResolvedValue({
      items: [failedTask],
      limit: 8,
      offset: 0,
      total: 1,
    });
    mockFetchResults.mockResolvedValue({
      items: [
        {
          checksumValue: null,
          errorCode: "missing-object",
          errorMessage: "Stored object not found",
          id: "migres_1",
          nodeId: "node-9",
          processedAt: new Date().toISOString(),
          sizeBytes: 2048,
          sourceDeleted: false,
          sourceObjectKey: "workspaces/ws-1/missing.blob",
          sourceResultId: null,
          status: "failed",
          targetKey: "node:node-9",
          targetObjectKey: null,
          taskId: "migtask_done",
          versionId: null,
          workspaceId: "ws-1",
        },
      ],
      limit: 20,
      offset: 0,
      total: 1,
    });
    mockRetryTask.mockResolvedValue({
      ...failedTask,
      id: "migtask_retry",
      retryOfTaskId: "migtask_done",
      status: "queued",
    });

    render(
      <AdminStorageMigrationPanel
        locale="en"
        palette={palettes.light}
        storageSettings={sampleSettings}
        timeZone="UTC"
      />,
    );

    expect(
      await screen.findByText("workspaces/ws-1/missing.blob"),
    ).toBeInTheDocument();
    expect(screen.getByText("Stored object not found")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "storageMigration.retryFailedAction" }),
    );
    await waitFor(() => {
      expect(mockRetryTask).toHaveBeenCalledWith("migtask_done");
    });
  });
});
