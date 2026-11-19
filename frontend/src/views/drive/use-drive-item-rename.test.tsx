import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DriveItem } from "@/features/file/model";
import { useDriveItemRename } from "./use-drive-item-rename";

const { renameFileNodeMock } = vi.hoisted(() => ({
  renameFileNodeMock: vi.fn(),
}));

vi.mock("@/lib/drive-api", () => ({
  renameFileNode: renameFileNodeMock,
}));

vi.mock("@/i18n/react", () => ({
  useTranslations: () => (key: string) => key,
}));

const item: DriveItem = {
  colorKey: "primary",
  hasContent: true,
  id: "file-1",
  kind: "doc",
  mimeType: "text/plain",
  modifiedAt: null,
  name: "report.txt",
  owner: "Mina",
  parentId: null,
  shared: false,
  sizeBytes: 12,
  starred: false,
};

function createOptions() {
  return {
    getApiFeedback: vi.fn(() => "request failed"),
    refreshDriveItems: vi.fn(async () => undefined),
    setSelected: vi.fn(),
    showFeedback: vi.fn(),
  };
}

describe("useDriveItemRename", () => {
  beforeEach(() => {
    renameFileNodeMock.mockReset();
    renameFileNodeMock.mockResolvedValue({ id: item.id });
  });

  it("waits for the extension confirmation before renaming", async () => {
    const options = createOptions();
    const { result } = renderHook(() => useDriveItemRename(options));
    let renameResult: Promise<boolean> | undefined;

    act(() => {
      renameResult = result.current.commitRenameItem(item, "report.md");
    });

    expect(result.current.extensionRenamePrompt).toMatchObject({ from: ".txt", to: ".md" });
    expect(renameFileNodeMock).not.toHaveBeenCalled();

    act(() => {
      result.current.confirmExtensionRename();
      result.current.confirmExtensionRename();
    });

    await expect(renameResult).resolves.toBe(true);
    expect(renameFileNodeMock).toHaveBeenCalledTimes(1);
    expect(renameFileNodeMock).toHaveBeenCalledWith(item.id, "report.md");
    expect(options.refreshDriveItems).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.extensionRenamePending).toBe(false));
  });

  it("keeps the inline rename active when confirmation is cancelled", async () => {
    const options = createOptions();
    const { result } = renderHook(() => useDriveItemRename(options));
    let renameResult: Promise<boolean> | undefined;

    act(() => {
      result.current.requestRenameItem(item);
      renameResult = result.current.commitRenameItem(item, "report.md");
    });
    act(() => result.current.cancelExtensionRename());

    await expect(renameResult).resolves.toBe(false);
    expect(renameFileNodeMock).not.toHaveBeenCalled();
    expect(result.current.renamingItemId).toBe(item.id);
  });

  it("renames unchanged extensions without opening a dialog", async () => {
    const options = createOptions();
    const { result } = renderHook(() => useDriveItemRename(options));

    await act(async () => {
      await expect(result.current.commitRenameItem(item, "summary.txt")).resolves.toBe(true);
    });

    expect(result.current.extensionRenamePrompt).toBeNull();
    expect(renameFileNodeMock).toHaveBeenCalledTimes(1);
  });

  it("uses the rename-specific fallback when the request fails", async () => {
    const options = createOptions();
    const requestError = new Error("request failed");
    renameFileNodeMock.mockRejectedValueOnce(requestError);
    const { result } = renderHook(() => useDriveItemRename(options));

    await act(async () => {
      await expect(result.current.commitRenameItem(item, "summary.txt")).resolves.toBe(false);
    });

    expect(options.getApiFeedback).toHaveBeenCalledWith(requestError, "app.renameFailed", "form");
    expect(options.showFeedback).toHaveBeenCalledWith("request failed", "error");
  });

  it("submits the normalized form of a decomposed Unicode name", async () => {
    const options = createOptions();
    const { result } = renderHook(() => useDriveItemRename(options));
    const decomposedName = "café.txt".normalize("NFD");

    await act(async () => {
      await expect(result.current.commitRenameItem(item, decomposedName)).resolves.toBe(true);
    });

    expect(decomposedName).not.toBe("café.txt");
    expect(result.current.extensionRenamePrompt).toBeNull();
    expect(renameFileNodeMock).toHaveBeenCalledWith(item.id, "café.txt");
  });

  it("does not let a late rename replace the selection in another directory", async () => {
    let finish!: (value: { id: string }) => void;
    renameFileNodeMock.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const options = createOptions();
    const { result, rerender } = renderHook(({ contextKey }) => useDriveItemRename({ ...options, contextKey }), { initialProps: { contextKey: "root" } });
    let request!: Promise<boolean>;
    act(() => { request = result.current.commitRenameItem(item, "summary.txt"); });
    rerender({ contextKey: "other-folder" });
    act(() => result.current.requestRenameItem({ ...item, id: "other" }));
    options.setSelected.mockClear();
    await act(async () => { finish({ id: item.id }); await request; });
    expect(options.setSelected).not.toHaveBeenCalled();
    expect(result.current.renamingItemId).toBe("other");
  });

  it("deduplicates a rename submitted twice while pending", async () => {
    let finish!: (value: { id: string }) => void;
    renameFileNodeMock.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const { result } = renderHook(() => useDriveItemRename(createOptions()));
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = result.current.commitRenameItem(item, "summary.txt");
      second = result.current.commitRenameItem(item, "summary.txt");
    });
    expect(renameFileNodeMock).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ id: item.id }); await Promise.all([first, second]); });
  });
});
