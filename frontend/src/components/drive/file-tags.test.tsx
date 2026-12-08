import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { palettes, type DriveItem } from "@/features/file/model";
import { searchFileNodes, type FileTagItem } from "@/lib/drive-api";
import { Sidebar } from "@/views/drive/drive-layout";
import { useDriveSearch } from "@/views/drive/use-drive-search";
import { DriveTagsBar } from "./drive-tags-bar";
import { FileNodeTagsEditor } from "./file-node-tags-editor";
import { FileTagManageDialog } from "./file-tag-manage-dialog";

vi.mock("@/i18n/react", () => ({
  useLocale: () => "en_US",
  useTimeZone: () => "UTC",
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params
      ? `${key}:${Object.entries(params)
          .map(([k, v]) => `${k}=${String(v)}`)
          .join(",")}`
      : key,
}));

vi.mock("@/lib/drive-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/drive-api")>(
    "@/lib/drive-api",
  );
  return {
    ...actual,
    searchFileNodes: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
});

const sampleTags: FileTagItem[] = [
  {
    color: "blue",
    createdAt: "2026-12-08T00:00:00.000Z",
    id: "tag-release",
    itemCount: 2,
    name: "Release",
    spaceScope: "workspace",
    updatedAt: "2026-12-08T00:00:00.000Z",
    workspaceId: "workspace-default",
  },
  {
    color: "red",
    createdAt: "2026-12-08T00:00:00.000Z",
    id: "tag-urgent",
    itemCount: 1,
    name: "Urgent",
    spaceScope: "workspace",
    updatedAt: "2026-12-08T00:00:00.000Z",
    workspaceId: "workspace-default",
  },
];

const sampleItem: DriveItem = {
  colorKey: "primary",
  hasContent: true,
  id: "doc-1",
  kind: "doc",
  mimeType: "text/markdown",
  modifiedAt: "2026-12-08T00:00:00.000Z",
  name: "Architecture.md",
  owner: "Alice",
  parentId: null,
  shared: false,
  sizeBytes: 512,
  starred: false,
  tags: [{ color: "blue", id: "tag-release", name: "Release" }],
};

describe("Sidebar Tags navigation entry", () => {
  it("renders nav.tags alongside nav.starred and activates tags view", () => {
    const setActiveNav = vi.fn();
    render(
      <Sidebar
        activeNav="tags"
        closeSidebar={vi.fn()}
        currentFolderId={null}
        directoryItems={[]}
        folderPath={[]}
        onNavigateFolder={vi.fn()}
        onNavigateRoot={vi.fn()}
        onSelectPersonalSpace={vi.fn()}
        onSelectWorkspaceSpace={vi.fn()}
        palette={palettes.light}
        rootLabel="Workspace"
        setActiveNav={setActiveNav}
        sidebarOpen={false}
        spaceScope="workspace"
        storageUsage={null}
        workspaceLabel="Workspace"
      />,
    );

    const tagsButton = screen.getByRole("button", { name: "nav.tags" });
    expect(tagsButton).toHaveAttribute("aria-current", "page");
    fireEvent.click(tagsButton);
    expect(setActiveNav).toHaveBeenCalledWith("tags");
  });
});

describe("DriveTagsBar", () => {
  it("filters by tag pill and toggles back to all tagged items", () => {
    const onSelectTag = vi.fn();
    const { rerender } = render(
      <DriveTagsBar
        activeTagId={null}
        allTaggedCount={3}
        onOpenCreate={vi.fn()}
        onOpenManage={vi.fn()}
        onSelectTag={onSelectTag}
        palette={palettes.light}
        tags={sampleTags}
      />,
    );

    const releasePill = screen.getByRole("button", { name: /Release/ });
    expect(releasePill).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(releasePill);
    expect(onSelectTag).toHaveBeenCalledWith("tag-release");

    rerender(
      <DriveTagsBar
        activeTagId="tag-release"
        allTaggedCount={3}
        onOpenCreate={vi.fn()}
        onOpenManage={vi.fn()}
        onSelectTag={onSelectTag}
        palette={palettes.light}
        tags={sampleTags}
      />,
    );
    expect(screen.getByRole("button", { name: /Release/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: /Release/ }));
    expect(onSelectTag).toHaveBeenLastCalledWith(null);
  });
});

describe("FileTagManageDialog", () => {
  it("supports creating, renaming, merging, and deleting tags", async () => {
    const onCreateTag = vi.fn().mockResolvedValue(true);
    const onUpdateTag = vi.fn().mockResolvedValue(true);
    const onMergeTag = vi.fn().mockResolvedValue(true);
    const onDeleteTag = vi.fn().mockResolvedValue(true);

    render(
      <FileTagManageDialog
        onClose={vi.fn()}
        onCreateTag={onCreateTag}
        onDeleteTag={onDeleteTag}
        onMergeTag={onMergeTag}
        onUpdateTag={onUpdateTag}
        open
        palette={palettes.light}
        tags={sampleTags}
      />,
    );

    // Create tag
    fireEvent.change(screen.getByPlaceholderText("tags.namePlaceholder"), {
      target: { value: "Design" },
    });
    fireEvent.click(screen.getByRole("button", { name: "tags.color.purple" }));
    fireEvent.submit(
      screen.getByPlaceholderText("tags.namePlaceholder").closest("form")!,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(onCreateTag).toHaveBeenCalledWith({
      color: "purple",
      name: "Design",
    });

    // Rename tag
    fireEvent.click(
      screen.getByRole("button", { name: "tags.editAria:name=Release" }),
    );
    const editInput = screen.getByDisplayValue("Release");
    fireEvent.change(editInput, { target: { value: "GA Release" } });
    fireEvent.click(screen.getByRole("button", { name: "actions.save" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onUpdateTag).toHaveBeenCalledWith("tag-release", {
      color: "blue",
      name: "GA Release",
    });

    // Merge tag
    fireEvent.click(
      screen.getByRole("button", { name: "tags.mergeAria:name=Release" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "tags.mergeConfirm" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onMergeTag).toHaveBeenCalledWith("tag-release", "tag-urgent");

    // Delete tag (two-step confirmation)
    fireEvent.click(
      screen.getByRole("button", { name: "tags.deleteAria:name=Urgent" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "tags.deleteConfirm" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onDeleteTag).toHaveBeenCalledWith("tag-urgent");
  });
});

describe("FileNodeTagsEditor", () => {
  it("assigns existing tags, removes assigned tags, and quick-creates new tags", async () => {
    const onUpdateItemTags = vi.fn().mockResolvedValue(true);
    const onCreateAndAssignTag = vi.fn().mockResolvedValue(true);

    render(
      <FileNodeTagsEditor
        availableTags={sampleTags}
        item={sampleItem}
        onCreateAndAssignTag={onCreateAndAssignTag}
        onUpdateItemTags={onUpdateItemTags}
        palette={palettes.light}
      />,
    );

    // Assign existing unassigned tag
    fireEvent.click(
      screen.getByRole("button", {
        name: "tags.assignToItemAria:item=Architecture.md,tag=Urgent",
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(onUpdateItemTags).toHaveBeenCalledWith(sampleItem, [
      "tag-release",
      "tag-urgent",
    ]);

    // Remove assigned tag
    fireEvent.click(
      screen.getByRole("button", {
        name: "tags.removeFromItemAria:item=Architecture.md,tag=Release",
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(onUpdateItemTags).toHaveBeenCalledWith(sampleItem, []);

    // Quick-create new tag
    const quickInput = screen.getByPlaceholderText("tags.quickAddPlaceholder");
    fireEvent.change(quickInput, { target: { value: "Roadmap" } });
    fireEvent.submit(quickInput.closest("form")!);
    await act(async () => {
      await Promise.resolve();
    });
    expect(onCreateAndAssignTag).toHaveBeenCalledWith(sampleItem, {
      name: "Roadmap",
    });
  });
});

describe("useDriveSearch tag filtering", () => {
  it("filters driveItems by activeTagId locally and passes tagId to server search", async () => {
    vi.useFakeTimers();
    vi.mocked(searchFileNodes).mockResolvedValue({
      items: [],
      limit: 100,
      offset: 0,
      total: 0,
    });

    const untaggedItem: DriveItem = {
      ...sampleItem,
      id: "doc-untagged",
      name: "Plain.txt",
      tags: undefined,
    };
    const urgentFolder: DriveItem = {
      ...sampleItem,
      id: "folder-urgent",
      kind: "folder",
      name: "Incidents",
      tags: [{ color: "red", id: "tag-urgent", name: "Urgent" }],
    };

    const { result, rerender } = renderHook(
      ({ activeTagId }: { activeTagId: string | null }) =>
        useDriveSearch({
          activeNav: "tags",
          activeTagId,
          allKnownItems: [sampleItem, urgentFolder, untaggedItem],
          archivedItems: [],
          currentFolderId: null,
          currentSpaceRootLabel: "Workspace",
          driveItems: [sampleItem, urgentFolder, untaggedItem],
          getApiFeedback: () => "Failed",
          registeredSharesRef: { current: [] },
          searchEnabled: true,
          spaceScope: "workspace",
          workspaceId: "workspace-default",
        }),
      { initialProps: { activeTagId: null as string | null } },
    );

    expect(result.current.filteredFiles.map((item) => item.id)).toEqual([
      "doc-1",
      "folder-urgent",
    ]);

    rerender({ activeTagId: "tag-urgent" });
    expect(result.current.filteredFiles.map((item) => item.id)).toEqual([
      "folder-urgent",
    ]);

    act(() => {
      result.current.setQuery("Inc");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180);
    });
    expect(searchFileNodes).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "Inc",
        tagId: "tag-urgent",
        workspaceId: "workspace-default",
      }),
    );
    vi.useRealTimers();
  });
});
