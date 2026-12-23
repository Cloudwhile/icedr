import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import mammoth from "mammoth";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { palettes, type DriveItem } from "@/features/file/model";
import {
  detectEditorLanguage,
  formatJsonDocument,
  tokenizeCodeContent,
} from "./code-language";
import { CodeTextEditor } from "./code-text-editor";
import { htmlToDocxBytes } from "./docx-serializer";
import { WordDocumentEditor } from "./word-document-editor";

const { fetchDocMetaMock, updateDocContentMock } = vi.hoisted(() => ({
  fetchDocMetaMock: vi.fn(),
  updateDocContentMock: vi.fn(),
}));

vi.mock("@/lib/drive-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/drive-api")>();
  return {
    ...actual,
    fetchFileNodeDocumentMeta: fetchDocMetaMock,
    updateFileNodeDocumentContent: updateDocContentMock,
  };
});

const tStub = ((key: string, params?: Record<string, string | number>) => {
  if (!params) return key;
  const suffix = Object.entries(params)
    .map(([k, v]) => `${k}=${v}`)
    .join(",");
  return `${key}(${suffix})`;
}) as unknown as Parameters<typeof CodeTextEditor>[0]["t"];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Code language detection, tokenizer, and JSON formatter", () => {
  it("detects TypeScript, Dockerfile, JSON, and Markdown language profiles accurately", () => {
    expect(detectEditorLanguage("service.ts")).toMatchObject({
      family: "c-like",
      id: "typescript",
      indentSize: 2,
      supportsSyntaxHighlight: true,
    });
    expect(detectEditorLanguage("Dockerfile")).toMatchObject({
      id: "dockerfile",
    });
    expect(detectEditorLanguage("manifest.json")).toMatchObject({
      family: "json",
      id: "json",
    });
    expect(detectEditorLanguage("README.md")).toMatchObject({
      family: "markdown",
      id: "markdown",
    });
  });

  it("tokenizes keywords, strings, numbers, and comments without losing source fidelity", () => {
    const source = `// header\nexport const limit = 42;\nconst label = "icedr";\n`;
    const lang = detectEditorLanguage("config.ts");
    const tokens = tokenizeCodeContent(source, lang);

    expect(tokens.map((tok) => tok.text).join("")).toBe(source);
    expect(tokens.some((tok) => tok.kind === "comment")).toBe(true);
    expect(tokens.some((tok) => tok.kind === "keyword" && tok.text === "export")).toBe(true);
    expect(tokens.some((tok) => tok.kind === "number" && tok.text === "42")).toBe(true);
    expect(tokens.some((tok) => tok.kind === "string" && tok.text === '"icedr"')).toBe(true);
  });

  it("formats valid JSON and reports syntax errors on malformed JSON", () => {
    expect(formatJsonDocument('{"b":1,"a":[true,false]}')).toEqual({
      formatted: '{\n  "b": 1,\n  "a": [\n    true,\n    false\n  ]\n}\n',
      ok: true,
    });
    const invalid = formatJsonDocument('{"broken": }');
    expect(invalid.ok).toBe(false);
    expect(invalid.error).toBeTruthy();
  });
});

describe("OOXML DOCX serializer round-trip with mammoth", () => {
  it("serializes headings, inline styles, lists, and tables into a valid .docx archive readable by mammoth", async () => {
    const sampleHtml = `
      <h1>ICEDR Architecture Plan</h1>
      <p>Zero-dependency <strong>OOXML</strong> and <em>Word</em> round-trip verification.</p>
      <ul>
        <li>Passcode gate</li>
        <li>Analytics funnel</li>
      </ul>
      <table>
        <thead><tr><th>Module</th><th>Status</th></tr></thead>
        <tbody><tr><td>Editor</td><td>Ready</td></tr></tbody>
      </table>
    `;

    const bytes = htmlToDocxBytes(sampleHtml, "Architecture Plan.docx");
    // ZIP local file header signature PK\x03\x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    const parsed = await mammoth.convertToHtml({
      buffer: Buffer.from(bytes),
    });

    expect(parsed.value).toContain("<h1>ICEDR Architecture Plan</h1>");
    expect(parsed.value).toContain("<strong>OOXML</strong>");
    expect(parsed.value).toContain("<em>Word</em>");
    expect(parsed.value).toContain("<li>Passcode gate</li>");
    expect(parsed.value).toContain("<table>");
    expect(parsed.value).toContain("Editor");
  });
});

describe("CodeTextEditor interactive features", () => {
  function Harness({
    fileName = "payload.json",
    hasMarkdownSupport = false,
    initial = '{"hello":"world","hello_again":"world"}',
  }: {
    fileName?: string;
    hasMarkdownSupport?: boolean;
    initial?: string;
  }) {
    const [value, setValue] = useState(initial);
    return (
      <CodeTextEditor
        conflict={false}
        content={value}
        dirty={value !== initial}
        fileName={fileName}
        hasMarkdownSupport={hasMarkdownSupport}
        initialViewMode={hasMarkdownSupport ? "split" : "source"}
        loading={false}
        locale="en"
        onChange={setValue}
        onForceSave={vi.fn()}
        onReload={vi.fn()}
        onSave={vi.fn()}
        palette={palettes.light}
        pending={false}
        t={tStub}
      />
    );
  }

  it("formats JSON documents and executes Find & Replace All accurately", () => {
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "preview.formatJson" }));
    const textarea = screen.getByRole("textbox", {
      name: "preview.editor",
    }) as HTMLTextAreaElement;
    expect(textarea.value).toContain('\n  "hello": "world"');

    // Open Find & Replace bar and replace all "world" -> "icedr"
    fireEvent.click(screen.getByRole("button", { name: "preview.findInFile" }));
    fireEvent.change(screen.getByPlaceholderText("preview.findPlaceholder"), {
      target: { value: "world" },
    });
    fireEvent.change(screen.getByPlaceholderText("preview.replacePlaceholder"), {
      target: { value: "icedr" },
    });
    fireEvent.click(screen.getByRole("button", { name: "preview.replaceAll" }));

    expect(textarea.value).toContain('"hello": "icedr"');
    expect(textarea.value).toContain('"hello_again": "icedr"');
  });

  it("renders Markdown WAI-ARIA formatting toolbar and inserts headings", () => {
    render(
      <Harness
        fileName="notes.md"
        hasMarkdownSupport
        initial="Body paragraph"
      />,
    );

    const toolbar = screen.getByRole("toolbar", {
      name: "preview.markdownToolbar",
    });
    expect(toolbar).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "H2" }));
    const textarea = screen.getByRole("textbox", {
      name: "preview.editor",
    }) as HTMLTextAreaElement;
    expect(textarea.value).toContain("## Heading 2");
  });
});

describe("WordDocumentEditor View/Edit workflow", () => {
  const docxItem: DriveItem = {
    colorKey: "primary",
    id: "doc-1",
    kind: "doc",
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    modifiedAt: "2026-12-24T00:00:00.000Z",
    name: "Proposal.docx",
    owner: "Mina",
    parentId: null,
    shared: false,
    sizeBytes: 4096,
    starred: false,
  };

  it("starts in high-contrast View mode, switches to Edit mode, and saves serialized DOCX bytes with If-Match ETag", async () => {
    fetchDocMetaMock.mockResolvedValue({
      etag: '"etag-initial"',
      id: "doc-1",
      mimeType: docxItem.mimeType,
      name: docxItem.name,
      sizeBytes: 4096,
      updatedAt: docxItem.modifiedAt,
    });
    updateDocContentMock.mockResolvedValue({
      etag: '"etag-updated"',
      id: "doc-1",
      mimeType: docxItem.mimeType,
      name: docxItem.name,
      sizeBytes: 5120,
      updatedAt: "2026-12-24T01:00:00.000Z",
    });

    render(
      <WordDocumentEditor
        canEdit
        documentHtml="<h1>Quarterly Proposal</h1><p>Initial draft</p>"
        item={docxItem}
        palette={palettes.dark}
        t={tStub}
      />,
    );

    expect(screen.getByText("Quarterly Proposal")).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchDocMetaMock).toHaveBeenCalledWith(
        "doc-1",
        expect.any(Object),
      );
    });

    // Switch to Edit mode
    fireEvent.click(screen.getByRole("button", { name: "preview.docxModeEdit" }));
    expect(
      screen.getByRole("toolbar", { name: "preview.docxToolbar" }),
    ).toBeInTheDocument();

    const canvas = screen.getByRole("textbox", {
      name: "preview.docxCanvasLabel",
    });
    canvas.innerHTML = "<h1>Quarterly Proposal</h1><p>Updated by editor</p>";
    fireEvent.input(canvas);

    const saveBtn = screen.getByRole("button", { name: "preview.save" });
    expect(saveBtn).not.toBeDisabled();
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(updateDocContentMock).toHaveBeenCalledWith(
        "doc-1",
        expect.any(Uint8Array),
        { expectedEtag: '"etag-initial"' },
      );
    });
  });
});
