import { afterEach, describe, expect, it, vi } from "vitest";
import type { DriveItem } from "./model";
import {
  createSharedDriveItemBlobUrl,
  createSharedDriveItemSourceUrl,
  downloadSharedDriveItem,
  hasPdfMagicHeader,
  toSafePdfBlobUrl,
} from "./download-actions";

const item: DriveItem = {
  id: "file-1",
  name: "report.txt",
  kind: "doc",
  parentId: null,
  owner: "Mina",
  modifiedAt: "2026-07-18T00:00:00.000Z",
  mimeType: "text/plain",
  hasContent: true,
  sizeBytes: 128,
  shared: true,
  starred: false,
  colorKey: "primary",
};

describe("download action lifecycle contract", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("opens a newly created shared download intent while it is pending", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      availableAt: "2026-07-18T00:00:00.000Z",
      downloadId: "download-1",
      downloadUrl: "/api/shares/share-token/items/file-1/download?downloadId=download-1",
      expiresAt: "2099-07-18T01:00:00.000Z",
      filename: "report.txt",
      lifecycle: {
        status: "pending",
        errorCode: null,
        errorMessage: null,
        retryable: false,
        createdAt: "2026-07-18T00:00:00.000Z",
        updatedAt: "2026-07-18T00:00:00.000Z",
        expiresAt: "2099-07-18T01:00:00.000Z",
      },
      method: "stream",
      purpose: "download",
    }));
    vi.stubGlobal("fetch", fetchMock);
    let openedUrl = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      openedUrl = this.href;
    });

    await downloadSharedDriveItem("share-token", item, "share-session-1");

    const [requestUrl, requestInit] = fetchMock.mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(requestUrl).toContain(
      "/shares/share-token/items/file-1/download-intents",
    );
    expect(requestInit.body).toBe(JSON.stringify({ purpose: "download" }));
    expect(requestInit.method).toBe("POST");
    expect(
      new Headers(requestInit.headers).get("X-Share-Access-Session"),
    ).toBe("share-session-1");
    expect(openedUrl).toContain(
      "/api/shares/share-token/items/file-1/download?downloadId=download-1",
    );
  });

  it("detects PDF magic headers and rejects HTML masquerading as PDF", async () => {
    expect(hasPdfMagicHeader(new TextEncoder().encode("%PDF-1.7\n"))).toBe(true);
    expect(hasPdfMagicHeader(new TextEncoder().encode("<html><script>alert(1)</script></html>"))).toBe(false);

    const createObjectUrlSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:safe-pdf");

    await expect(
      toSafePdfBlobUrl(new Blob(["<html><script>alert(1)</script></html>"], { type: "text/html" })),
    ).rejects.toThrow("Invalid PDF content");

    const pdfUrl = await toSafePdfBlobUrl(
      new Blob(["%PDF-1.4\n%content"], { type: "application/octet-stream" }),
    );
    expect(pdfUrl).toBe("blob:safe-pdf");
    const passedBlob = createObjectUrlSpy.mock.calls[0]?.[0] as Blob;
    expect(passedBlob.type).toBe("application/pdf");
  });

  it("neutralizes active HTML/SVG MIME blobs when creating preview blob URLs", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          availableAt: "2026-07-18T00:00:00.000Z",
          downloadId: "download-2",
          downloadUrl: "/api/shares/share-token/items/file-1/download?downloadId=download-2",
          expiresAt: "2099-07-18T01:00:00.000Z",
          filename: "evil.html",
          method: "stream",
          purpose: "preview",
        }),
      )
      .mockResolvedValueOnce(
        new Response("<script>alert(1)</script>", {
          headers: { "Content-Type": "text/html; charset=utf-8" },
          status: 200,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const createObjectUrlSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:neutralized");

    const url = await createSharedDriveItemBlobUrl("share-token", item, "share-session-1");
    expect(url).toBe("blob:neutralized");
    const passedBlob = createObjectUrlSpy.mock.calls[0]?.[0] as Blob;
    expect(passedBlob.type).toBe("application/octet-stream");
  });

  it("creates streaming shared source URLs without buffering response blobs into memory", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      Response.json({
        availableAt: "2026-07-18T00:00:00.000Z",
        downloadId: "download-stream-1",
        downloadUrl: "/api/shares/share-token/items/file-1/download?downloadId=download-stream-1",
        expiresAt: "2099-07-18T01:00:00.000Z",
        filename: "demo.mp4",
        method: "stream",
        purpose: "preview",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const streamUrl = await createSharedDriveItemSourceUrl("share-token", item, "share-session-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(streamUrl).toContain("/api/shares/share-token/items/file-1/download?downloadId=download-stream-1");
  });
});
