import { deflateSync } from "node:zlib";
import { resolve } from "node:path";
import { expect, test, type Page, type Route, type TestInfo } from "@playwright/test";
import {
  corsHeaders,
  fulfillJson,
  mockDriveApi,
  now,
  seedAuthenticatedDrive,
  workspaceId,
  type FileNode,
} from "./helpers/drive-api-fixtures";

function createSamplePngBuffer(width = 320, height = 220): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const makeChunk = (type: string, data: Buffer) => {
    const typeBuf = Buffer.from(type, "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;

  const rowLen = 1 + width * 3;
  const raw = Buffer.alloc(rowLen * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowLen;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 3;
      const border = x < 6 || y < 6 || x >= width - 6 || y >= height - 6;
      const grid = x % 40 === 0 || y % 40 === 0;
      if (border) {
        raw[px] = 96;
        raw[px + 1] = 165;
        raw[px + 2] = 250;
      } else if (grid) {
        raw[px] = 59;
        raw[px + 1] = 130;
        raw[px + 2] = 246;
      } else {
        raw[px] = 30;
        raw[px + 1] = 58;
        raw[px + 2] = 138;
      }
    }
  }
  const idat = deflateSync(raw);
  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", idat),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

const markdownSample = `# System Architecture Review

> Updated for Q4 preview security and typography audit.

## Core Highlights

- **Zero-trust HTML sanitization** stripping \`data-*\` and \`aria-*\` attributes
- Layout-driven zoom without CSS \`transform: scale()\` clipping
- Streaming media URLs for \`<video>\` and \`<audio>\`

\`\`\`ts
export function verifyPreview(mode: "split" | "preview" | "source") {
  return mode.toUpperCase();
}
\`\`\`

| Surface | Desktop | Mobile |
| --- | --- | --- |
| DOCX | Side panel | Drawer |
| Markdown | Split | Preview |
`;

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createStoredZip(entries: Array<{ content: string; name: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const dataBuf = Buffer.from(entry.content, "utf8");
    const crc = crc32(dataBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, dataBuf);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function createSilentWavBuffer(durationSeconds = 1, sampleRate = 8000): Buffer {
  const numSamples = durationSeconds * sampleRate;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

function createSampleDocxBuffer(): Buffer {
  return createStoredZip([
    {
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
      name: "[Content_Types].xml",
    },
    {
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
      name: "_rels/.rels",
    },
    {
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>Quarterly Security Specification</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Dark mode document rendering preserves high-contrast ink on paper surfaces.</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`,
      name: "word/document.xml",
    },
  ]);
}

function makePreviewNode(input: {
  id: string;
  kind: FileNode["kind"] | "image" | "video";
  mimeType: string;
  name: string;
  renderMode: "audio" | "docx" | "image" | "markdown" | "pdf" | "video";
  sizeBytes: number;
}): FileNode {
  return {
    archivedAt: null,
    archivedBy: null,
    createdAt: now,
    hasContent: true,
    id: input.id,
    kind: input.kind as FileNode["kind"],
    mimeType: input.mimeType,
    name: input.name,
    originalParentNodeId: null,
    originalPath: null,
    owner: "Responsive Admin",
    ownerUserId: "responsive-admin",
    parentNodeId: null,
    previewCapability: {
      downloadOnly: false,
      maxPreviewBytes: 25 * 1024 * 1024,
      reason: "previewable",
      renderMode: input.renderMode,
      sanitized: input.renderMode === "markdown" || input.renderMode === "docx",
      supported: true,
    },
    sizeBytes: input.sizeBytes,
    spaceScope: "workspace",
    starred: false,
    updatedAt: now,
    workspaceId,
  };
}

async function attachPreviewEndpoints(
  page: Page,
  nodes: FileNode[],
  state: { audioAttempts: number; restoredVersions: string[] },
) {
  const docxBuffer = createSampleDocxBuffer();
  const pngBuffer = createSamplePngBuffer();
  const wavBuffer = createSilentWavBuffer(2);

  await page.route("**/api/file-nodes/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api/, "");
    const method = request.method();

    const singleMatch = path.match(/^\/file-nodes\/([^/]+)$/);
    if (method === "GET" && singleMatch) {
      const nodeId = decodeURIComponent(singleMatch[1]);
      const found = nodes.find((n) => n.id === nodeId);
      if (found) {
        await fulfillJson(route, found);
        return;
      }
    }

    const previewIntentMatch = path.match(/^\/file-nodes\/([^/]+)\/preview-intents$/);
    if (method === "POST" && previewIntentMatch) {
      const nodeId = decodeURIComponent(previewIntentMatch[1]);
      const found = nodes.find((n) => n.id === nodeId);
      await fulfillJson(route, {
        availableAt: now,
        capability: found?.previewCapability,
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        filename: found?.name ?? "file",
        lifecycle: {
          retryable: false,
          status: "completed",
        },
        nodeId,
        previewId: `pv-${nodeId}`,
        status: "ready",
      });
      return;
    }

    const contentMatch = path.match(/^\/file-nodes\/([^/]+)\/content$/);
    if (method === "GET" && contentMatch) {
      await fulfillJson(route, {
        content: markdownSample,
        etag: "etag-v1",
      });
      return;
    }

    const versionsMatch = path.match(/^\/file-nodes\/([^/]+)\/versions$/);
    if (method === "GET" && versionsMatch) {
      await fulfillJson(route, [
        {
          createdAt: now,
          id: "ver-2",
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          remark: "Reviewed draft",
          sizeBytes: 12_288,
          uploadedBy: "Responsive Admin",
          versionNumber: 2,
        },
        {
          createdAt: now,
          id: "ver-1",
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          sizeBytes: 10_240,
          uploadedBy: "Responsive Admin",
          versionNumber: 1,
        },
      ]);
      return;
    }

    const restoreVersionMatch = path.match(/^\/file-nodes\/([^/]+)\/versions\/([^/]+)\/restore$/);
    if (method === "POST" && restoreVersionMatch) {
      state.restoredVersions.push(decodeURIComponent(restoreVersionMatch[2]));
      await fulfillJson(route, { ok: true });
      return;
    }

    const downloadIntentMatch = path.match(/^\/file-nodes\/([^/]+)\/download-intents$/);
    if (method === "POST" && downloadIntentMatch) {
      const nodeId = decodeURIComponent(downloadIntentMatch[1]);
      const found = nodes.find((n) => n.id === nodeId);
      await fulfillJson(route, {
        availableAt: now,
        downloadId: `dl-${nodeId}`,
        downloadUrl: `/api/file-nodes/${nodeId}/download?downloadId=dl-${nodeId}`,
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        filename: found?.name ?? "file",
        method: "stream",
        purpose: "preview",
      });
      return;
    }

    const downloadMatch = path.match(/^\/file-nodes\/([^/]+)\/download$/);
    if (method === "GET" && downloadMatch) {
      const nodeId = decodeURIComponent(downloadMatch[1]);
      if (nodeId === "node-docx") {
        await route.fulfill({
          body: docxBuffer,
          headers: {
            ...corsHeaders,
            "Content-Type":
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          },
          status: 200,
        });
        return;
      }
      if (nodeId === "node-image") {
        await route.fulfill({
          body: pngBuffer,
          headers: { ...corsHeaders, "Content-Type": "image/png" },
          status: 200,
        });
        return;
      }
      if (nodeId === "node-audio") {
        state.audioAttempts += 1;
        if (state.audioAttempts === 1) {
          await route.fulfill({
            body: Buffer.from("corrupted"),
            headers: { ...corsHeaders, "Content-Type": "audio/wav" },
            status: 200,
          });
          return;
        }
        await route.fulfill({
          body: wavBuffer,
          headers: { ...corsHeaders, "Content-Type": "audio/wav" },
          status: 200,
        });
        return;
      }
    }

    await route.fallback();
  });
}

function screenshotTarget(testInfo: TestInfo, filename: string) {
  const overrideDir = process.env.PREVIEW_AUDIT_SCREENSHOT_DIR;
  return overrideDir ? resolve(overrideDir, filename) : testInfo.outputPath(filename);
}

test.describe("file preview UX, contrast, and responsive audit", () => {
  test("verifies layout zoom, 375px non-overlapping header, dark-mode DOCX contrast, Markdown switcher, and audio preview", async ({
    page,
  }, testInfo) => {
    const nodes: FileNode[] = [
      makePreviewNode({
        id: "node-image",
        kind: "image",
        mimeType: "image/png",
        name: "Product Blueprint Diagram.png",
        renderMode: "image",
        sizeBytes: 24_576,
      }),
      makePreviewNode({
        id: "node-docx",
        kind: "doc",
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        name: "Quarterly Security Spec.docx",
        renderMode: "docx",
        sizeBytes: 18_432,
      }),
      makePreviewNode({
        id: "node-md",
        kind: "doc",
        mimeType: "text/markdown",
        name: "Architecture Notes.md",
        renderMode: "markdown",
        sizeBytes: 4_096,
      }),
      makePreviewNode({
        id: "node-audio",
        kind: "doc",
        mimeType: "audio/wav",
        name: "Customer Interview.wav",
        renderMode: "audio",
        sizeBytes: 3_145_728,
      }),
    ];
    const tracking = { audioAttempts: 0, restoredVersions: [] as string[] };

    await page.setViewportSize({ width: 1280, height: 800 });
    await mockDriveApi(page, { activeNodes: nodes, theme: "dark" });
    await attachPreviewEndpoints(page, nodes, tracking);
    await seedAuthenticatedDrive(page, "dark");

    // 1. Direct Markdown open (no Open-With interruption) + Split/Preview/Source switcher
    await page.goto("/");
    await page.getByRole("button", { name: "Architecture Notes.md", exact: true }).click();
    await expect(page.locator(".icedr-open-with-dialog")).toHaveCount(0);
    await expect(page.locator(".icedr-preview-editor-shell")).toBeVisible();
    await expect(page.locator(".icedr-preview-markdown h1")).toHaveText(
      "System Architecture Review",
    );
    await expect
      .poll(() => page.title())
      .toContain("Architecture Notes.md");

    const editorFont = await page
      .locator("textarea.icedr-preview-editor-textarea")
      .evaluate((el) => getComputedStyle(el).fontFamily);
    expect(editorFont.toLowerCase()).toContain("monospace");

    await page.screenshot({
      path: screenshotTarget(testInfo, "audit-markdown-split-dark-1280.png"),
    });

    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(page.locator("textarea.icedr-preview-editor-textarea")).toHaveCount(0);
    await expect(page.locator(".icedr-preview-markdown table")).toBeVisible();

    await page.getByRole("button", { name: "Source", exact: true }).click();
    await expect(page.locator("textarea.icedr-preview-editor-textarea")).toBeVisible();
    await expect(page.locator(".icedr-preview-markdown")).toHaveCount(0);

    // 2. Navigate to DOCX in Dark Mode: verify high-contrast dark ink on white paper + version restore confirmation
    await page.getByRole("button", { name: "Previous file" }).click();
    await expect(page.locator(".icedr-preview-document h1")).toHaveText(
      "Quarterly Security Specification",
    );
    await expect(page.locator(".icedr-preview-metadata-panel")).toBeVisible();

    const docxColors = await page.evaluate(() => {
      const shell = document.querySelector(".icedr-preview-document-shell")!;
      const heading = document.querySelector(".icedr-preview-document h1")!;
      const paragraph = document.querySelector(".icedr-preview-document p")!;
      return {
        headingColor: getComputedStyle(heading).color,
        paperBg: getComputedStyle(shell).backgroundColor,
        paragraphColor: getComputedStyle(paragraph).color,
      };
    });
    expect(docxColors.paperBg).toBe("rgb(255, 255, 255)");
    expect(docxColors.headingColor).toBe("rgb(15, 23, 42)");
    expect(docxColors.paragraphColor).toBe("rgb(17, 18, 23)");

    await page.waitForTimeout(300);
    await page.screenshot({
      path: screenshotTarget(testInfo, "audit-docx-dark-1280.png"),
    });

    // Switch to Versions tab: verify Close button stays visible & Restore asks confirmation first
    await page.getByRole("tab", { name: "Versions" }).click();
    await expect(
      page.locator(".icedr-preview-metadata-heading").getByRole("button", { name: "Close" }),
    ).toBeVisible();
    await page
      .locator(".icedr-preview-version-actions")
      .getByRole("button", { name: "Restore" })
      .first()
      .click();
    expect(tracking.restoredVersions).toEqual([]);
    const confirmDialog = page.getByRole("alertdialog", {
      name: /Restore this file version/i,
    });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Restore" }).click();
    await expect.poll(() => tracking.restoredVersions).toEqual(["ver-2"]);
    await expect(page.locator(".icedr-preview-document h1")).toHaveText(
      "Quarterly Security Specification",
    );

    // Resize to mobile 375x812 on DOCX: metadata drawer auto-collapses so document gets full width
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.locator(".icedr-preview-metadata-panel")).toHaveCount(0);
    await page.waitForTimeout(300);
    await page.screenshot({
      path: screenshotTarget(testInfo, "audit-docx-mobile-375.png"),
    });

    // 3. Image preview at 375x812: verify single-row header, zero overlap with toolbar, and layout zoom without CSS scale
    await page.getByRole("button", { name: "Previous file" }).click();
    await expect(page.locator("img.icedr-preview-media-object")).toBeVisible();

    await expect
      .poll(async () => {
        const gap = await page.evaluate(() => {
          const header = document
            .querySelector(".icedr-file-preview-dialog-media .icedr-file-preview-header")!
            .getBoundingClientRect();
          const toolbar = document
            .querySelector(".icedr-preview-media-toolbar")!
            .getBoundingClientRect();
          return toolbar.top - header.bottom;
        });
        return gap >= 4;
      })
      .toBe(true);

    const mobileHeaderLayout = await page.evaluate(() => {
      const header = document
        .querySelector(".icedr-file-preview-dialog-media .icedr-file-preview-header")!
        .getBoundingClientRect();
      const identity = document
        .querySelector(".icedr-file-preview-dialog-media .icedr-file-preview-identity")!
        .getBoundingClientRect();
      const actions = document
        .querySelector(".icedr-file-preview-dialog-media .icedr-file-preview-actions")!
        .getBoundingClientRect();
      const toolbar = document
        .querySelector(".icedr-preview-media-toolbar")!
        .getBoundingClientRect();
      const zoomSurfaceTransform = getComputedStyle(
        document.querySelector(".icedr-preview-zoom-surface")!,
      ).transform;
      return {
        actionsLeft: actions.left,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        headerBottom: header.bottom,
        headerHeight: header.height,
        identityRight: identity.right,
        toolbarTop: toolbar.top,
        zoomSurfaceTransform,
      };
    });

    expect(mobileHeaderLayout.headerHeight).toBeLessThanOrEqual(48);
    expect(mobileHeaderLayout.actionsLeft).toBeGreaterThanOrEqual(
      mobileHeaderLayout.identityRight - 1,
    );
    expect(mobileHeaderLayout.toolbarTop).toBeGreaterThanOrEqual(
      mobileHeaderLayout.headerBottom + 4,
    );
    expect(mobileHeaderLayout.docOverflow).toBeLessThanOrEqual(1);
    expect(mobileHeaderLayout.zoomSurfaceTransform).toBe("none");

    await page
      .locator(".icedr-preview-media-toolbar")
      .getByRole("button", { name: "Zoom in" })
      .click();
    await expect(page.locator(".icedr-preview-zoom-value")).toHaveText("125%");
    const postZoomTransform = await page
      .locator(".icedr-preview-zoom-surface")
      .evaluate((el) => getComputedStyle(el).transform);
    expect(postZoomTransform).toBe("none");

    await page.waitForTimeout(300);
    await page.screenshot({
      path: screenshotTarget(testInfo, "audit-image-mobile-375.png"),
    });

    // 4. Desktop Audio preview: verifies decode error Retry/Download fallback, then valid WAV playback
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/preview/node-audio");
    await expect(page.getByText("Unable to load preview")).toBeVisible();
    await expect(
      page.locator(".icedr-preview-status-actions").getByRole("button", { name: "Download" }),
    ).toBeVisible();
    await page
      .locator(".icedr-preview-status-actions")
      .getByRole("button", { name: "Retry" })
      .click();
    await expect(page.locator(".icedr-preview-audio-card")).toBeVisible();
    await expect(page.locator("audio.icedr-preview-audio-player")).toBeVisible();
    await expect(
      page.locator(".icedr-preview-media-toolbar").getByRole("button", { name: "Zoom in" }),
    ).toHaveCount(0);
    await page.waitForTimeout(300);
    await page.screenshot({
      path: screenshotTarget(testInfo, "audit-audio-dark-1280.png"),
    });
  });
});
