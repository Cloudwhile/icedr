import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { palettes, type DriveItem } from "@/features/file/model";
import { DetailsPanel } from "./drive-details-panel";

vi.mock("@/i18n/react", () => ({
  useLocale: () => "en_US",
  useTimeZone: () => "UTC",
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/components/ui/motion", () => ({
  MotionList: ({ children, className }: { children: ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
  MotionSurface: ({
    children,
    className,
    ...rest
  }: {
    children: ReactNode;
    className?: string;
    role?: string;
  }) => <div className={className} {...rest}>{children}</div>,
}));

vi.mock("@/lib/drive-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/drive-api")>("@/lib/drive-api");
  return {
    ...actual,
    fetchFileVersions: vi.fn().mockResolvedValue([]),
  };
});

afterEach(() => {
  cleanup();
});

const folderItem: DriveItem = {
  colorKey: "tertiary",
  hasContent: false,
  id: "folder-1",
  kind: "folder",
  mimeType: "inode/directory",
  modifiedAt: new Date(0).toISOString(),
  name: "Design Assets",
  owner: "Mina",
  parentId: null,
  shared: false,
  sizeBytes: null,
  starred: false,
};

const fileItem: DriveItem = {
  colorKey: "primary",
  hasContent: true,
  id: "file-1",
  kind: "doc",
  mimeType: "text/plain",
  modifiedAt: new Date(0).toISOString(),
  name: "Spec.txt",
  owner: "Mina",
  parentId: null,
  shared: false,
  sizeBytes: 2048,
  starred: false,
};

describe("DetailsPanel", () => {
  it("hides the versions tab for folders and exposes it for files", () => {
    const { rerender } = render(
      <DetailsPanel
        activeItem={folderItem}
        close={vi.fn()}
        currentFolderId={null}
        folderPath={[]}
        palette={palettes.light}
        selectedItems={[folderItem]}
        sourceItems={[folderItem]}
      />,
    );

    expect(screen.queryByRole("tab", { name: "files.versions" })).not.toBeInTheDocument();

    rerender(
      <DetailsPanel
        activeItem={fileItem}
        close={vi.fn()}
        currentFolderId={null}
        folderPath={[]}
        palette={palettes.light}
        selectedItems={[fileItem]}
        sourceItems={[fileItem]}
      />,
    );

    expect(screen.getByRole("tab", { name: "files.versions" })).toBeInTheDocument();
  });

  it("shows sharing status and a primary create-link CTA in the share tab", () => {
    const onShareItems = vi.fn();
    render(
      <DetailsPanel
        activeItem={fileItem}
        close={vi.fn()}
        currentFolderId={null}
        folderPath={[]}
        onShareItems={onShareItems}
        palette={palettes.light}
        selectedItems={[fileItem]}
        sourceItems={[fileItem]}
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "actions.share" }));
    expect(screen.getByText("filters.unsharedOnly")).toBeInTheDocument();
    const createLinkButton = screen.getByRole("button", { name: "share.createLink" });
    expect(createLinkButton).toHaveAttribute("data-tone", "primary");
    fireEvent.click(createLinkButton);
    expect(onShareItems).toHaveBeenCalledWith([fileItem]);
  });
});
