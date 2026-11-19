import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { palettes } from "@/features/file/model";
import { DriveFileCollectionStateView } from "./file-collection-state";
import { resolveDriveFileCollectionState } from "./file-collection-state-model";

vi.mock("@/components/ui/motion", () => ({
  MotionSurface: ({ children, ...props }: { children: ReactNode }) => <div {...props}>{children}</div>,
}));

vi.mock("@/i18n/react", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/views/drive/drive-primitives", () => ({
  LocalIcon: ({ name }: { name: string }) => <span data-icon={name} />,
  ToolButton: ({
    children,
    label,
    onClick,
  }: {
    children: ReactNode;
    label: string;
    onClick?: () => void;
  }) => (
    <button aria-label={label} onClick={onClick} type="button">
      {children}
    </button>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("resolveDriveFileCollectionState", () => {
  const base = {
    activeNav: "drive",
    currentFolderId: null,
    error: null,
    hasQuery: false,
    itemCount: 0,
    searchLoading: false,
  };

  it("keeps existing items visible while search refreshes", () => {
    expect(resolveDriveFileCollectionState({ ...base, itemCount: 2, searchLoading: true })).toBe("ready");
  });

  it("shows loading before an empty-search result", () => {
    expect(resolveDriveFileCollectionState({ ...base, hasQuery: true, searchLoading: true })).toBe("search-loading");
    expect(resolveDriveFileCollectionState({ ...base, hasQuery: true })).toBe("search-empty");
  });

  it("prioritizes an empty error over navigation empty states", () => {
    expect(resolveDriveFileCollectionState({ ...base, currentFolderId: "folder", error: "offline" })).toBe("error");
  });

  it("distinguishes root, subdirectory, trash, and shortcut collections", () => {
    expect(resolveDriveFileCollectionState(base)).toBe("root-empty");
    expect(resolveDriveFileCollectionState({ ...base, currentFolderId: "folder" })).toBe("folder-empty");
    expect(resolveDriveFileCollectionState({ ...base, activeNav: "trash" })).toBe("trash-empty");
    expect(resolveDriveFileCollectionState({ ...base, activeNav: "recent" })).toBe("collection-empty");
  });
});

describe("DriveFileCollectionStateView", () => {
  it("renders ranked primary and secondary labeled actions outside the status copy", () => {
    const onUpload = vi.fn();
    const onNewFolder = vi.fn();
    render(
      <DriveFileCollectionStateView
        actions={[
          { icon: "upload", label: "Upload", onClick: onUpload, primary: true },
          { icon: "folder", label: "New folder", onClick: onNewFolder, primary: false },
        ]}
        kind="root-empty"
        palette={palettes.light}
      />,
    );

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("files.emptyRootTitle");
    expect(within(status).queryByRole("button")).not.toBeInTheDocument();
    const uploadButton = screen.getByRole("button", { name: "Upload" });
    const folderButton = screen.getByRole("button", { name: "New folder" });
    expect(uploadButton).toHaveAttribute("data-tone", "primary");
    expect(folderButton).toHaveAttribute("data-tone", "surface");
    fireEvent.click(uploadButton);
    expect(onUpload).toHaveBeenCalledOnce();
  });

  it("renders a primary retry action outside the error alert copy", () => {
    const onRetry = vi.fn();
    render(
      <DriveFileCollectionStateView
        actions={[{ icon: "refresh", label: "Retry", onClick: onRetry }]}
        error="Could not load files"
        kind="error"
        palette={palettes.light}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Could not load files");
    expect(within(alert).queryByRole("button")).not.toBeInTheDocument();
    const retryButton = screen.getByRole("button", { name: "Retry" });
    expect(retryButton).toHaveAttribute("data-tone", "primary");
    fireEvent.click(retryButton);
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it.each([
    ["root-empty", "files.emptyRootTitle"],
    ["folder-empty", "files.emptyFolderTitle"],
  ] as const)("shows a folder icon for %s without inventing unavailable actions", (kind, title) => {
    render(
      <DriveFileCollectionStateView
        actions={[]}
        kind={kind}
        palette={palettes.light}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(title);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(document.querySelector('[data-icon="folder"]')).toBeInTheDocument();
  });
});
