import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { palettes, type DriveItem } from "@/features/file/model";
import { DriveFilePreviewDialog } from "./drive-file-preview-dialog";

const {
  createFilePreviewIntentMock,
  createWorkspaceDriveItemBlobUrlMock,
  createWorkspaceDriveItemSourceUrlMock,
  fetchFileNodeContentMock,
  fetchFileVersionsMock,
  restoreFileVersionMock,
} = vi.hoisted(() => ({
  createFilePreviewIntentMock: vi.fn(),
  createWorkspaceDriveItemBlobUrlMock: vi.fn(),
  createWorkspaceDriveItemSourceUrlMock: vi.fn(),
  fetchFileNodeContentMock: vi.fn(),
  fetchFileVersionsMock: vi.fn(),
  restoreFileVersionMock: vi.fn(),
}));

vi.mock("@/i18n/react", () => ({
  useTimeZone: () => "UTC",
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/compat/navigation", () => ({
  registerNavigationBlocker: () => () => undefined,
}));

vi.mock("./app-dialog-shell", () => ({
  AppDialogShell: ({
    "aria-labelledby": ariaLabelledBy,
    children,
    className,
    open,
  }: {
    "aria-labelledby"?: string;
    children: ReactNode;
    className?: string;
    open: boolean;
  }) =>
    open ? (
      <div aria-labelledby={ariaLabelledBy} className={className} role="dialog">
        {children}
      </div>
    ) : null,
}));

vi.mock("./app-toast-store", () => ({
  showAppToast: vi.fn(),
}));

vi.mock("@/features/file/actions", async () => {
  const actual = await vi.importActual<typeof import("@/features/file/actions")>(
    "@/features/file/actions",
  );
  return {
    ...actual,
    createFilePreviewIntent: createFilePreviewIntentMock,
    createWorkspaceDriveItemBlobUrl: createWorkspaceDriveItemBlobUrlMock,
    createWorkspaceDriveItemSourceUrl: createWorkspaceDriveItemSourceUrlMock,
    fetchPreviewIntentStatus: vi.fn(),
  };
});

vi.mock("@/lib/drive-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/drive-api")>("@/lib/drive-api");
  return {
    ...actual,
    fetchFileNodeContent: fetchFileNodeContentMock,
    fetchFileVersions: fetchFileVersionsMock,
    restoreFileVersion: restoreFileVersionMock,
  };
});

function makeCompletedIntent(renderMode: "audio" | "image" | "markdown" | "pdf" | "video") {
  return {
    availableAt: "2026-10-16T00:00:00.000Z",
    capability: {
      downloadOnly: false,
      maxPreviewBytes: null,
      reason: "previewable" as const,
      renderMode,
      sanitized: renderMode === "markdown",
      supported: true,
    },
    expiresAt: "2026-10-16T01:00:00.000Z",
    filename: "sample",
    lifecycle: {
      retryable: false,
      status: "completed" as const,
    },
    previewId: "pv-1",
    status: "ready" as const,
  };
}

const imageItem: DriveItem = {
  colorKey: "primary",
  hasContent: true,
  id: "img-1",
  kind: "image",
  mimeType: "image/png",
  modifiedAt: "2026-10-16T00:00:00.000Z",
  name: "diagram.png",
  owner: "Mina",
  parentId: null,
  shared: false,
  sizeBytes: 4096,
  starred: false,
  workspaceId: "ws-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1440,
    writable: true,
  });
  createWorkspaceDriveItemSourceUrlMock.mockResolvedValue("https://cdn.example.test/media");
  createWorkspaceDriveItemBlobUrlMock.mockResolvedValue("blob:https://example.test/doc");
  fetchFileVersionsMock.mockResolvedValue([
    {
      createdAt: "2026-10-16T00:00:00.000Z",
      id: "ver-1",
      mimeType: "application/pdf",
      sizeBytes: 2048,
      versionNumber: 1,
    },
  ]);
});

afterEach(() => {
  cleanup();
});

describe("DriveFilePreviewDialog", () => {
  it("applies layout-driven image zoom on double-click and hides zoom controls for video", async () => {
    createFilePreviewIntentMock.mockResolvedValue(makeCompletedIntent("image"));

    const { container, rerender } = render(
      <DriveFilePreviewDialog
        item={imageItem}
        locale="en_US"
        onClose={vi.fn()}
        open
        openWith="image"
        palette={palettes.light}
        workspaceId="ws-1"
      />,
    );

    const img = await waitFor(() => {
      const node = container.querySelector("img.icedr-preview-media-object");
      expect(node).toBeInTheDocument();
      return node as HTMLImageElement;
    });

    Object.defineProperty(img, "naturalWidth", { configurable: true, value: 800 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, value: 600 });
    fireEvent.load(img);

    expect(screen.getByRole("button", { name: "preview.zoomReset" })).toBeDisabled();
    fireEvent.doubleClick(img);

    expect(screen.getByText("200%")).toBeInTheDocument();
    const viewer = container.querySelector(".icedr-preview-media-viewer") as HTMLElement;
    expect(viewer).toHaveAttribute("data-zoomed", "true");
    expect(viewer.style.width).toBe("1600px");
    expect(viewer.style.height).toBe("1200px");

    const videoItem: DriveItem = {
      ...imageItem,
      id: "vid-1",
      kind: "video",
      mimeType: "video/mp4",
      name: "clip.mp4",
    };
    createFilePreviewIntentMock.mockResolvedValue(makeCompletedIntent("video"));

    rerender(
      <DriveFilePreviewDialog
        item={videoItem}
        locale="en_US"
        onClose={vi.fn()}
        open
        openWith="video"
        palette={palettes.light}
        workspaceId="ws-1"
      />,
    );

    await waitFor(() => {
      expect(container.querySelector("video.icedr-preview-media-object")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "preview.zoomIn" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "app.details" })).toBeInTheDocument();
  });

  it("hides office details drawer on narrow viewports and prompts confirmation before restoring a version", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 375,
      writable: true,
    });
    createFilePreviewIntentMock.mockResolvedValue(makeCompletedIntent("pdf"));
    restoreFileVersionMock.mockResolvedValue({});

    const pdfItem: DriveItem = {
      ...imageItem,
      id: "pdf-1",
      kind: "doc",
      mimeType: "application/pdf",
      name: "report.pdf",
    };

    const { container } = render(
      <DriveFilePreviewDialog
        item={pdfItem}
        locale="en_US"
        onClose={vi.fn()}
        open
        openWith="office"
        palette={palettes.light}
        workspaceId="ws-1"
      />,
    );

    await waitFor(() => {
      expect(container.querySelector("iframe.icedr-preview-document-frame")).toBeInTheDocument();
    });
    expect(container.querySelector(".icedr-preview-metadata-panel")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "app.details" }));
    const metadataPanel = await waitFor(() => {
      const panel = container.querySelector(".icedr-preview-metadata-panel");
      expect(panel).toBeInTheDocument();
      return panel as HTMLElement;
    });

    fireEvent.click(screen.getByRole("tab", { name: "files.versions" }));
    expect(
      metadataPanel.querySelector(".icedr-preview-metadata-heading button"),
    ).toBeInTheDocument();

    const restoreTrigger = await screen.findByRole("button", { name: "actions.restore" });
    fireEvent.click(restoreTrigger);
    expect(restoreFileVersionMock).not.toHaveBeenCalled();
    expect(screen.getByText("files.restoreVersionConfirmTitle")).toBeInTheDocument();

    const confirmButtons = screen.getAllByRole("button", { name: "actions.restore" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    await waitFor(() => {
      expect(restoreFileVersionMock).toHaveBeenCalledWith("pdf-1", "ver-1");
    });
  });

  it("switches Markdown view modes and strips data-*/aria-* attributes in rendered HTML", async () => {
    createFilePreviewIntentMock.mockResolvedValue(makeCompletedIntent("markdown"));
    fetchFileNodeContentMock.mockResolvedValue({
      content: '# Title\n\n<span data-theme="dark" aria-label="spoof">Safe body</span>',
    });

    const mdItem: DriveItem = {
      ...imageItem,
      id: "md-1",
      kind: "doc",
      mimeType: "text/markdown",
      name: "README.md",
    };

    const { container } = render(
      <DriveFilePreviewDialog
        item={mdItem}
        locale="en_US"
        onClose={vi.fn()}
        open
        openWith="markdown"
        palette={palettes.light}
        workspaceId="ws-1"
      />,
    );

    await waitFor(() => {
      expect(container.querySelector(".icedr-preview-markdown h1")).toHaveTextContent("Title");
    });
    expect(document.title).toContain("README.md");

    const span = container.querySelector(".icedr-preview-markdown span");
    expect(span).toHaveTextContent("Safe body");
    expect(span).not.toHaveAttribute("data-theme");
    expect(span).not.toHaveAttribute("aria-label");

    expect(container.querySelector("textarea.icedr-preview-editor-textarea")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "preview.mode.preview" }));
    expect(
      container.querySelector("textarea.icedr-preview-editor-textarea"),
    ).not.toBeInTheDocument();
    expect(container.querySelector(".icedr-preview-markdown")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "preview.mode.source" }));
    expect(container.querySelector("textarea.icedr-preview-editor-textarea")).toBeInTheDocument();
    expect(container.querySelector(".icedr-preview-markdown")).not.toBeInTheDocument();
  });

  it("supports image clockwise rotation and 1:1 actual-pixel zoom for large images", async () => {
    createFilePreviewIntentMock.mockResolvedValue(makeCompletedIntent("image"));

    const { container } = render(
      <DriveFilePreviewDialog
        item={imageItem}
        locale="en_US"
        onClose={vi.fn()}
        open
        openWith="image"
        palette={palettes.light}
        workspaceId="ws-1"
      />,
    );

    const img = await waitFor(() => {
      const node = container.querySelector("img.icedr-preview-media-object");
      expect(node).toBeInTheDocument();
      return node as HTMLImageElement;
    });

    Object.defineProperty(img, "naturalWidth", { configurable: true, value: 2160 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, value: 1280 });
    fireEvent.load(img);

    const actualSizeBtn = await screen.findByRole("button", { name: "preview.actualSize" });
    expect(actualSizeBtn).toHaveTextContent("1:1");
    fireEvent.click(actualSizeBtn);
    expect(screen.getByText("200%")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "preview.rotateRight" }));
    expect(img.style.transform).toContain("rotate(90deg)");
  });

  it("enforces RBAC read-only text preview and hides version restore actions for viewers", async () => {
    createFilePreviewIntentMock.mockResolvedValue({
      ...makeCompletedIntent("markdown"),
      capability: {
        downloadOnly: false,
        maxPreviewBytes: null,
        reason: "previewable" as const,
        renderMode: "text" as const,
        sanitized: false,
        supported: true,
      },
    });
    fetchFileNodeContentMock.mockResolvedValue({
      content: "const mode = 'viewer-only';\n",
      etag: "etag-1",
    });

    const codeItem: DriveItem = {
      ...imageItem,
      id: "code-1",
      kind: "doc",
      mimeType: "text/javascript",
      name: "worker.js",
    };

    const { container } = render(
      <DriveFilePreviewDialog
        canEditContent={false}
        canRestoreVersion={false}
        item={codeItem}
        locale="en_US"
        onClose={vi.fn()}
        open
        palette={palettes.light}
        workspaceId="ws-1"
      />,
    );

    await waitFor(() => {
      expect(container.querySelector("pre.icedr-preview-readonly-code")).toHaveTextContent(
        "const mode = 'viewer-only';",
      );
    });
    expect(screen.getByText("preview.readOnlyBadge")).toBeInTheDocument();
    expect(
      container.querySelector("textarea.icedr-preview-editor-textarea"),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "preview.save" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "app.details" }));
    fireEvent.click(await screen.findByRole("tab", { name: "files.versions" }));
    await waitFor(() => {
      expect(fetchFileVersionsMock).toHaveBeenCalledWith("code-1");
    });
    expect(screen.queryByRole("button", { name: "actions.restore" })).not.toBeInTheDocument();
  });

  it("renders RFC 4180 CSV data as a structured table and toggles to source view", async () => {
    createFilePreviewIntentMock.mockResolvedValue({
      ...makeCompletedIntent("markdown"),
      capability: {
        downloadOnly: false,
        maxPreviewBytes: null,
        reason: "previewable" as const,
        renderMode: "text" as const,
        sanitized: false,
        supported: true,
      },
    });
    fetchFileNodeContentMock.mockResolvedValue({
      content: 'Region,Revenue,Notes\nAPAC,1280.5,"Quoted, comma"\nEMEA,940,"Line 1"\n',
      etag: "etag-csv",
    });

    const csvItem: DriveItem = {
      ...imageItem,
      id: "csv-1",
      kind: "sheet",
      mimeType: "text/csv",
      name: "quarterly.csv",
    };

    const { container } = render(
      <DriveFilePreviewDialog
        item={csvItem}
        locale="en_US"
        onClose={vi.fn()}
        open
        palette={palettes.light}
        workspaceId="ws-1"
      />,
    );

    const table = await waitFor(() => {
      const node = container.querySelector("table.icedr-preview-csv-table");
      expect(node).toBeInTheDocument();
      return node as HTMLTableElement;
    });
    expect(table).toHaveTextContent("Region");
    expect(table).toHaveTextContent("Quoted, comma");
    expect(container.querySelector("td.icedr-preview-csv-num")).toHaveTextContent("1280.5");

    fireEvent.click(screen.getByRole("button", { name: "preview.mode.source" }));
    expect(container.querySelector("textarea.icedr-preview-editor-textarea")).toBeInTheDocument();
  });

  it("loads 256 KiB headOnly read-only preview for oversized >1 MiB text logs and renders in-dialog fallback for archives", async () => {
    fetchFileNodeContentMock.mockResolvedValue({
      content: "2026-12-24T00:00:00Z INFO boot sequence complete\n",
      etag: "etag-head",
      previewBytes: 262_144,
      totalBytes: 4 * 1024 * 1024,
      truncated: true,
    });

    const hugeLogItem: DriveItem = {
      ...imageItem,
      id: "log-1",
      kind: "doc",
      mimeType: "text/plain",
      name: "production.log",
      previewCapability: {
        downloadOnly: true,
        maxPreviewBytes: 1024 * 1024,
        reason: "too-large",
        renderMode: "download-only",
        sanitized: false,
        supported: false,
      },
      sizeBytes: 4 * 1024 * 1024,
    };

    const { container, rerender } = render(
      <DriveFilePreviewDialog
        item={hugeLogItem}
        locale="en_US"
        onClose={vi.fn()}
        open
        palette={palettes.light}
        workspaceId="ws-1"
      />,
    );

    await waitFor(() => {
      expect(fetchFileNodeContentMock).toHaveBeenCalledWith(
        "log-1",
        expect.objectContaining({ headOnly: true }),
      );
    });
    expect(createFilePreviewIntentMock).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(container.querySelector(".icedr-preview-truncated-banner")).toBeInTheDocument();
      expect(container.querySelector("pre.icedr-preview-readonly-code")).toHaveTextContent(
        "boot sequence complete",
      );
    });

    const archiveItem: DriveItem = {
      ...imageItem,
      id: "zip-1",
      kind: "archive",
      mimeType: "application/zip",
      name: "bundle.zip",
      previewCapability: {
        downloadOnly: true,
        maxPreviewBytes: null,
        reason: "archive",
        renderMode: "download-only",
        sanitized: false,
        supported: false,
      },
      sizeBytes: 8 * 1024 * 1024,
    };

    rerender(
      <DriveFilePreviewDialog
        item={archiveItem}
        locale="en_US"
        onClose={vi.fn()}
        open
        palette={palettes.light}
        workspaceId="ws-1"
      />,
    );

    await waitFor(() => {
      expect(container.querySelector(".icedr-preview-status-pane")).toBeInTheDocument();
    });
    expect(screen.getByText("preview.reason.archive")).toBeInTheDocument();
    expect(
      container.querySelector(".icedr-preview-status-actions button"),
    ).toBeInTheDocument();
  });
});
