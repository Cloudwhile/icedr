import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { palettes, type DriveItem } from "@/features/file/model";
import { ReadOnlyFilePreview } from "./read-only-file-preview";

vi.mock("@/i18n/react", () => ({
  useTimeZone: () => "UTC",
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const baseItem: DriveItem = {
  colorKey: "primary",
  hasContent: true,
  id: "item-1",
  kind: "video",
  mimeType: "video/mp4",
  modifiedAt: "2026-10-16T00:00:00.000Z",
  name: "demo.mp4",
  owner: "Mina",
  parentId: null,
  previewCapability: {
    downloadOnly: false,
    maxPreviewBytes: null,
    reason: "previewable",
    renderMode: "video",
    sanitized: false,
    supported: true,
  },
  shared: true,
  sizeBytes: 1024 * 1024,
  starred: false,
};

describe("ReadOnlyFilePreview", () => {
  it("streams media via loadSourceUrl without buffering blobs or revoking http URLs", async () => {
    const loadBlobUrl = vi.fn().mockResolvedValue("blob:unused");
    const loadSourceUrl = vi.fn().mockResolvedValue("https://cdn.example.test/stream/demo.mp4");
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");

    const { container, unmount } = render(
      <ReadOnlyFilePreview
        item={baseItem}
        loadBlobUrl={loadBlobUrl}
        loadSourceUrl={loadSourceUrl}
        locale="en_US"
        palette={palettes.light}
        statusLabel="Ready"
        t={(key) => key}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector("video")).toBeInTheDocument();
    });

    expect(loadSourceUrl).toHaveBeenCalledWith(baseItem, {
      signal: expect.any(AbortSignal),
    });
    expect(loadBlobUrl).not.toHaveBeenCalled();
    expect(container.querySelector("video")).toHaveAttribute(
      "src",
      "https://cdn.example.test/stream/demo.mp4",
    );

    unmount();
    expect(revokeSpy).not.toHaveBeenCalled();
  });

  it("requests single-pass PDF validation and offers retry/download on load failure", async () => {
    const pdfItem: DriveItem = {
      ...baseItem,
      id: "pdf-1",
      kind: "doc",
      mimeType: "application/pdf",
      name: "manual.pdf",
      previewCapability: {
        downloadOnly: false,
        maxPreviewBytes: null,
        reason: "previewable",
        renderMode: "pdf",
        sanitized: false,
        supported: true,
      },
    };
    const loadBlobUrl = vi
      .fn()
      .mockRejectedValueOnce(new Error("Invalid PDF content"))
      .mockResolvedValueOnce("blob:https://example.test/pdf-ok");
    const onDownload = vi.fn();

    const { container } = render(
      <ReadOnlyFilePreview
        item={pdfItem}
        loadBlobUrl={loadBlobUrl}
        locale="en_US"
        onDownload={onDownload}
        palette={palettes.light}
        statusLabel="Ready"
        t={(key) => key}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("preview.loadFailedTitle")).toBeInTheDocument();
    });
    expect(loadBlobUrl).toHaveBeenCalledWith(pdfItem, {
      expectedMode: "pdf",
      signal: expect.any(AbortSignal),
    });

    fireEvent.click(screen.getByRole("button", { name: "actions.download" }));
    expect(onDownload).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "transfers.retry" }));
    await waitFor(() => {
      expect(container.querySelector("iframe")).toHaveAttribute(
        "src",
        "blob:https://example.test/pdf-ok",
      );
    });
  });
});
