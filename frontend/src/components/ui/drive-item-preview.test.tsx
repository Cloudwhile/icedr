import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { palettes, type DriveItem } from "@/features/file/model";
import { clearDriveItemPreviewCache, DriveItemPreview } from "./drive-item-preview";

const { createSourceUrlMock } = vi.hoisted(() => ({
  createSourceUrlMock: vi.fn(),
}));

vi.mock("@/features/file/actions", () => ({
  createWorkspaceDriveItemSourceUrl: createSourceUrlMock,
}));

let intersectionCallback: IntersectionObserverCallback = () => undefined;
const observeMock = vi.fn();
const disconnectMock = vi.fn();

class FakeIntersectionObserver implements IntersectionObserver {
  readonly root = null;
  readonly rootMargin = "200px";
  readonly thresholds = [0];

  constructor(callback: IntersectionObserverCallback) {
    intersectionCallback = callback;
  }

  disconnect = disconnectMock;
  observe = observeMock;
  takeRecords = () => [];
  unobserve = vi.fn();
}

const imageItem: DriveItem = {
  colorKey: "primary",
  hasContent: true,
  id: "image-1",
  kind: "image",
  mimeType: "image/png",
  modifiedAt: "2026-10-16T00:00:00.000Z",
  name: "photo.png",
  owner: "Mina",
  parentId: null,
  shared: false,
  sizeBytes: 128,
  starred: false,
  workspaceId: "workspace-1",
};

beforeEach(() => {
  clearDriveItemPreviewCache();
  createSourceUrlMock.mockReset().mockResolvedValue("https://example.test/photo.png");
  observeMock.mockReset();
  disconnectMock.mockReset();
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("DriveItemPreview", () => {
  it("loads media only after entering the preload range and keeps it loaded", async () => {
    const { container } = render(
      <DriveItemPreview item={imageItem} palette={palettes.light} />,
    );

    expect(observeMock).toHaveBeenCalledTimes(1);
    expect(createSourceUrlMock).not.toHaveBeenCalled();
    expect(container.querySelector(".drive-item-preview-media")).not.toBeInTheDocument();

    act(() => {
      intersectionCallback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });

    await waitFor(() => {
      expect(createSourceUrlMock).toHaveBeenCalledTimes(1);
    });
    expect(createSourceUrlMock).toHaveBeenCalledWith(imageItem, "workspace-1", {
      signal: expect.any(AbortSignal),
    });

    await waitFor(() => {
      expect(container.querySelector(".drive-item-preview-media")).toBeInTheDocument();
    });
    const image = container.querySelector(".drive-item-preview-media");
    expect(image).toHaveAttribute("loading", "lazy");
    expect(image).toHaveAttribute("decoding", "async");
    expect(disconnectMock).toHaveBeenCalled();

    act(() => {
      intersectionCallback(
        [{ isIntersecting: false } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });

    expect(container.querySelector(".drive-item-preview-media")).toBe(image);
    expect(createSourceUrlMock).toHaveBeenCalledTimes(1);
  });

  it("skips media source requests for empty, unsupported, or oversized thumbnails", () => {
    const emptyItem: DriveItem = { ...imageItem, hasContent: false, id: "empty-1" };
    const unsupportedSvg: DriveItem = {
      ...imageItem,
      id: "svg-1",
      mimeType: "image/svg+xml",
      name: "vector.svg",
      previewCapability: {
        downloadOnly: false,
        maxPreviewBytes: null,
        reason: "html-disabled",
        renderMode: "download-only",
        sanitized: false,
        supported: false,
      },
    };
    const oversizedImage: DriveItem = {
      ...imageItem,
      id: "huge-1",
      sizeBytes: 30 * 1024 * 1024,
    };

    for (const candidate of [emptyItem, unsupportedSvg, oversizedImage]) {
      const { container } = render(
        <DriveItemPreview item={candidate} palette={palettes.light} />,
      );
      act(() => {
        intersectionCallback(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
      });
      expect(container.querySelector(".drive-item-preview-icon")).toBeInTheDocument();
    }

    expect(createSourceUrlMock).not.toHaveBeenCalled();
  });

  it("renders instant vector icons without network requests for row variant and caches card URLs across remounts", async () => {
    const rowRender = render(
      <DriveItemPreview item={imageItem} palette={palettes.light} variant="row" />,
    );
    act(() => {
      intersectionCallback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    expect(rowRender.container.querySelector(".drive-item-preview-icon")).toBeInTheDocument();
    expect(createSourceUrlMock).not.toHaveBeenCalled();
    rowRender.unmount();

    const firstCard = render(
      <DriveItemPreview item={imageItem} palette={palettes.light} variant="card" />,
    );
    act(() => {
      intersectionCallback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    await waitFor(() => {
      expect(firstCard.container.querySelector("img.drive-item-preview-media")).toBeInTheDocument();
    });
    expect(createSourceUrlMock).toHaveBeenCalledTimes(1);
    firstCard.unmount();

    createSourceUrlMock.mockResolvedValueOnce("https://example.test/photo-refreshed.png");
    const secondCard = render(
      <DriveItemPreview item={imageItem} palette={palettes.light} variant="card" />,
    );
    const cachedImg = secondCard.container.querySelector("img.drive-item-preview-media");
    expect(cachedImg).toHaveAttribute("src", "https://example.test/photo.png");
    expect(createSourceUrlMock).toHaveBeenCalledTimes(1);

    act(() => {
      intersectionCallback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });
    fireEvent.error(cachedImg!);
    await waitFor(() => {
      expect(createSourceUrlMock).toHaveBeenCalledTimes(2);
      expect(
        secondCard.container.querySelector("img.drive-item-preview-media"),
      ).toHaveAttribute("src", "https://example.test/photo-refreshed.png");
    });
  });

  it("attaches #t=0.1 first-frame anchor, lazy loading, and intrinsic dimensions on video card thumbnails", async () => {
    createSourceUrlMock.mockResolvedValue("https://example.test/demo.mp4");
    const videoItem: DriveItem = {
      ...imageItem,
      id: "video-1",
      kind: "video",
      mimeType: "video/mp4",
      name: "demo.mp4",
      sizeBytes: 4 * 1024 * 1024,
    };

    const { container } = render(
      <DriveItemPreview item={videoItem} palette={palettes.light} variant="card" />,
    );
    act(() => {
      intersectionCallback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });

    const video = await waitFor(() => {
      const node = container.querySelector("video.drive-item-preview-media");
      expect(node).toBeInTheDocument();
      return node as HTMLVideoElement;
    });
    expect(video).toHaveAttribute("src", "https://example.test/demo.mp4#t=0.1");
    expect(video).toHaveAttribute("width", "320");
    expect(video).toHaveAttribute("height", "180");
    expect(video).toHaveAttribute("loading", "lazy");
  });
});
