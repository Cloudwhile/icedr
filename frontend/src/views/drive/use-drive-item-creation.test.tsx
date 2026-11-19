import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDriveItemCreation } from "./use-drive-item-creation";

const { createFolder } = vi.hoisted(() => ({ createFolder: vi.fn() }));
vi.mock("@/lib/drive-api", async (original) => ({
  ...(await original<typeof import("@/lib/drive-api")>()),
  createFolderNode: createFolder,
}));
vi.mock("@/i18n/react", () => ({
  useTranslations: () => (key: string) => key,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function setup() {
  const options: Parameters<typeof useDriveItemCreation>[0] = {
    activateNav: vi.fn(),
    contextKey: "root",
    currentDirectoryItems: [],
    currentFolderId: null,
    disabled: false,
    getApiFeedback: () => "offline",
    refreshDriveItems: vi.fn(async () => undefined),
    refreshStorageUsage: vi.fn(async () => undefined),
    setFocusedItemId: vi.fn(),
    setRenamingItemId: vi.fn(),
    setSelected: vi.fn(),
    showFeedback: vi.fn(),
    showStorageInsufficient: vi.fn(),
    spaceScope: "workspace",
    startUploadFile: vi.fn(async () => undefined),
    workspaceId: "workspace-1",
  };
  const hook = renderHook(
    ({ contextKey }) => useDriveItemCreation({ ...options, contextKey }),
    { initialProps: { contextKey: "root" } },
  );
  return { ...hook, options };
}

describe("workspace item creation", () => {
  it("prevents duplicate folder creation and allows retry after failure", async () => {
    let fail!: (error: Error) => void;
    createFolder
      .mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
      )
      .mockResolvedValue({ id: "new-folder" });
    const { result, options } = setup();
    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.createFolder();
      second = result.current.createFolder();
    });
    expect(createFolder).toHaveBeenCalledTimes(1);
    expect(result.current.creatingFolder).toBe(true);
    await act(async () => {
      fail(new Error("offline"));
      await Promise.all([first, second]);
    });
    expect(result.current.creatingFolder).toBe(false);
    expect(options.setSelected).not.toHaveBeenCalled();
    await act(async () => result.current.createFolder());
    expect(createFolder).toHaveBeenCalledTimes(2);
    expect(options.setSelected).toHaveBeenCalledWith(["new-folder"]);
  });

  it("does not start renaming an old result after the user changes directories", async () => {
    let finish!: (value: { id: string }) => void;
    createFolder.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { result, rerender, options } = setup();
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.createFolder();
    });
    rerender({ contextKey: "another-folder" });
    await act(async () => {
      finish({ id: "old-result" });
      await pending;
    });
    expect(options.setSelected).not.toHaveBeenCalled();
    expect(options.setRenamingItemId).not.toHaveBeenCalled();
  });
});
