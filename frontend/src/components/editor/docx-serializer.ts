/**
 * Zero-dependency pure-TypeScript OOXML (.docx) generator.
 * Converts sanitized editor HTML into a spec-compliant WordprocessingML ZIP archive
 * compatible with Microsoft Word, WPS Office, LibreOffice, Google Docs, and mammoth.
 */

const DOCX_DEFAULT_TITLE = "ICEDR Document";

type ZipEntry = {
  content: Uint8Array;
  name: string;
};

type HyperlinkEntry = {
  href: string;
  id: string;
};

type InlineRunStyle = {
  bold?: boolean;
  code?: boolean;
  italic?: boolean;
  strike?: boolean;
  underline?: boolean;
};

const textEncoder = new TextEncoder();

export function htmlToDocxBytes(
  sanitizedHtml: string,
  documentTitle = DOCX_DEFAULT_TITLE,
): Uint8Array {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(`<body>${sanitizedHtml || ""}</body>`, "text/html");
  const hyperlinks: HyperlinkEntry[] = [];
  const bodyXmlParts: string[] = [];

  serializeBlockChildren(parsed.body, bodyXmlParts, hyperlinks, { listLevel: null });

  if (bodyXmlParts.length === 0) {
    bodyXmlParts.push("<w:p><w:r><w:t></w:t></w:r></w:p>");
  }

  const documentXml = buildDocumentXml(bodyXmlParts.join(""));
  const entries: ZipEntry[] = [
    {
      content: textEncoder.encode(buildContentTypesXml()),
      name: "[Content_Types].xml",
    },
    {
      content: textEncoder.encode(buildRootRelsXml()),
      name: "_rels/.rels",
    },
    {
      content: textEncoder.encode(buildCorePropsXml(documentTitle)),
      name: "docProps/core.xml",
    },
    {
      content: textEncoder.encode(documentXml),
      name: "word/document.xml",
    },
    {
      content: textEncoder.encode(buildDocumentRelsXml(hyperlinks)),
      name: "word/_rels/document.xml.rels",
    },
    {
      content: textEncoder.encode(buildStylesXml()),
      name: "word/styles.xml",
    },
    {
      content: textEncoder.encode(buildNumberingXml()),
      name: "word/numbering.xml",
    },
  ];

  return createStoredZipArchive(entries);
}

function serializeBlockChildren(
  container: ParentNode,
  out: string[],
  hyperlinks: HyperlinkEntry[],
  context: { listLevel: { numId: number; depth: number } | null },
) {
  const pendingInlineNodes: ChildNode[] = [];
  const flushPendingInline = () => {
    if (pendingInlineNodes.length === 0) return;
    const runs = serializeInlineNodes(pendingInlineNodes, {}, hyperlinks);
    pendingInlineNodes.length = 0;
    if (runs.trim()) {
      out.push(buildParagraphXml(runs));
    }
  };

  for (const child of Array.from(container.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (child.textContent && child.textContent.trim().length > 0) {
        pendingInlineNodes.push(child);
      }
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;

    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (isBlockElementTag(tag)) {
      flushPendingInline();
      serializeBlockElement(el, tag, out, hyperlinks, context);
    } else {
      pendingInlineNodes.push(el);
    }
  }
  flushPendingInline();
}

function isBlockElementTag(tag: string): boolean {
  return (
    tag === "p" ||
    tag === "h1" ||
    tag === "h2" ||
    tag === "h3" ||
    tag === "h4" ||
    tag === "h5" ||
    tag === "h6" ||
    tag === "blockquote" ||
    tag === "pre" ||
    tag === "ul" ||
    tag === "ol" ||
    tag === "li" ||
    tag === "table" ||
    tag === "hr" ||
    tag === "div" ||
    tag === "section" ||
    tag === "article"
  );
}

function serializeBlockElement(
  el: HTMLElement,
  tag: string,
  out: string[],
  hyperlinks: HyperlinkEntry[],
  context: { listLevel: { numId: number; depth: number } | null },
) {
  if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" || tag === "h5" || tag === "h6") {
    const level = Math.min(3, Number(tag.slice(1)) || 1);
    const runs = serializeInlineNodes(Array.from(el.childNodes), {}, hyperlinks);
    out.push(buildParagraphXml(runs, { styleId: `Heading${level}` }));
    return;
  }

  if (tag === "p") {
    const runs = serializeInlineNodes(Array.from(el.childNodes), {}, hyperlinks);
    out.push(buildParagraphXml(runs));
    return;
  }

  if (tag === "blockquote") {
    const runs = serializeInlineNodes(Array.from(el.childNodes), { italic: true }, hyperlinks);
    out.push(buildParagraphXml(runs, { styleId: "Quote" }));
    return;
  }

  if (tag === "pre") {
    const rawText = (el.textContent ?? "").replace(/\r\n/g, "\n");
    const lines = rawText.split("\n");
    for (const line of lines) {
      const run = buildTextRunXml(line, { code: true });
      out.push(buildParagraphXml(run, { styleId: "CodeBlock" }));
    }
    return;
  }

  if (tag === "hr") {
    out.push(
      `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD5E1"/></w:pBdr></w:pPr></w:p>`,
    );
    return;
  }

  if (tag === "ul" || tag === "ol") {
    const numId = tag === "ol" ? 2 : 1;
    const nextDepth = context.listLevel ? Math.min(4, context.listLevel.depth + 1) : 0;
    for (const item of Array.from(el.children)) {
      if (item.tagName.toLowerCase() === "li") {
        serializeListItem(item as HTMLElement, out, hyperlinks, {
          depth: nextDepth,
          numId,
        });
      }
    }
    return;
  }

  if (tag === "li") {
    serializeListItem(
      el,
      out,
      hyperlinks,
      context.listLevel ?? { depth: 0, numId: 1 },
    );
    return;
  }

  if (tag === "table") {
    out.push(serializeTableXml(el as HTMLTableElement, hyperlinks));
    return;
  }

  // Generic container (div / section / article)
  const hasBlockChild = Array.from(el.children).some((child) =>
    isBlockElementTag(child.tagName.toLowerCase()),
  );
  if (hasBlockChild) {
    serializeBlockChildren(el, out, hyperlinks, context);
  } else {
    const runs = serializeInlineNodes(Array.from(el.childNodes), {}, hyperlinks);
    out.push(buildParagraphXml(runs));
  }
}

function serializeListItem(
  li: HTMLElement,
  out: string[],
  hyperlinks: HyperlinkEntry[],
  listLevel: { depth: number; numId: number },
) {
  const inlineChildren: ChildNode[] = [];
  const nestedLists: HTMLElement[] = [];

  for (const child of Array.from(li.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const childTag = (child as HTMLElement).tagName.toLowerCase();
      if (childTag === "ul" || childTag === "ol") {
        nestedLists.push(child as HTMLElement);
        continue;
      }
    }
    inlineChildren.push(child);
  }

  const runs = serializeInlineNodes(inlineChildren, {}, hyperlinks);
  out.push(
    buildParagraphXml(runs, {
      listLevel,
      styleId: "ListParagraph",
    }),
  );

  for (const nested of nestedLists) {
    serializeBlockElement(nested, nested.tagName.toLowerCase(), out, hyperlinks, {
      listLevel,
    });
  }
}

function serializeTableXml(
  table: HTMLTableElement,
  hyperlinks: HyperlinkEntry[],
): string {
  const rows = Array.from(table.querySelectorAll("tr"));
  if (rows.length === 0) return "";
  const maxCols = rows.reduce(
    (max, tr) => Math.max(max, tr.querySelectorAll("th, td").length),
    1,
  );
  const gridCols = Array.from({ length: maxCols }, () => `<w:gridCol w:w="2800"/>`).join("");

  const rowXml = rows
    .map((tr) => {
      const cells = Array.from(tr.querySelectorAll("th, td"));
      const paddedCells = Array.from({ length: maxCols }, (_, idx) => cells[idx] ?? null);
      const cellsXml = paddedCells
        .map((cell) => {
          if (!cell) {
            return `<w:tc><w:tcPr><w:tcW w:w="2800" w:type="dxa"/></w:tcPr><w:p/></w:tc>`;
          }
          const isHeader = cell.tagName.toLowerCase() === "th";
          const runs = serializeInlineNodes(
            Array.from(cell.childNodes),
            isHeader ? { bold: true } : {},
            hyperlinks,
          );
          const shd = isHeader
            ? `<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>`
            : "";
          return `<w:tc><w:tcPr><w:tcW w:w="2800" w:type="dxa"/>${shd}</w:tcPr>${buildParagraphXml(runs)}</w:tc>`;
        })
        .join("");
      return `<w:tr>${cellsXml}</w:tr>`;
    })
    .join("");

  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/></w:tblBorders></w:tblPr><w:tblGrid>${gridCols}</w:tblGrid>${rowXml}</w:tbl>`;
}

function serializeInlineNodes(
  nodes: ChildNode[],
  inherited: InlineRunStyle,
  hyperlinks: HyperlinkEntry[],
): string {
  const parts: string[] = [];

  for (const node of nodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = (node.textContent ?? "").replace(/\u00a0/g, " ");
      if (value.length > 0) {
        parts.push(buildTextRunXml(value, inherited));
      }
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === "br") {
      parts.push("<w:r><w:br/></w:r>");
      continue;
    }

    if (tag === "a") {
      const href = (el.getAttribute("href") ?? "").trim();
      const inner = serializeInlineNodes(
        Array.from(el.childNodes),
        { ...inherited, underline: true },
        hyperlinks,
      );
      if (href && /^https?:|^mailto:/i.test(href)) {
        const relId = `rIdLink${hyperlinks.length + 1}`;
        hyperlinks.push({ href, id: relId });
        parts.push(`<w:hyperlink r:id="${relId}">${inner}</w:hyperlink>`);
      } else {
        parts.push(inner);
      }
      continue;
    }

    const nextStyle: InlineRunStyle = { ...inherited };
    if (tag === "strong" || tag === "b") nextStyle.bold = true;
    if (tag === "em" || tag === "i") nextStyle.italic = true;
    if (tag === "u" || tag === "ins") nextStyle.underline = true;
    if (tag === "s" || tag === "strike" || tag === "del") nextStyle.strike = true;
    if (tag === "code" || tag === "kbd") nextStyle.code = true;

    parts.push(serializeInlineNodes(Array.from(el.childNodes), nextStyle, hyperlinks));
  }

  return parts.join("");
}

function buildParagraphXml(
  runsXml: string,
  options?: {
    listLevel?: { depth: number; numId: number };
    styleId?: string;
  },
): string {
  const pPrParts: string[] = [];
  if (options?.styleId) {
    pPrParts.push(`<w:pStyle w:val="${escapeXml(options.styleId)}"/>`);
  }
  if (options?.listLevel) {
    pPrParts.push(
      `<w:numPr><w:ilvl w:val="${options.listLevel.depth}"/><w:numId w:val="${options.listLevel.numId}"/></w:numPr>`,
    );
  }
  const pPr = pPrParts.length > 0 ? `<w:pPr>${pPrParts.join("")}</w:pPr>` : "";
  return `<w:p>${pPr}${runsXml || "<w:r><w:t></w:t></w:r>"}</w:p>`;
}

function buildTextRunXml(text: string, style: InlineRunStyle): string {
  const rPrParts: string[] = [];
  if (style.bold) rPrParts.push("<w:b/>");
  if (style.italic) rPrParts.push("<w:i/>");
  if (style.underline) rPrParts.push('<w:u w:val="single"/>');
  if (style.strike) rPrParts.push("<w:strike/>");
  if (style.code) {
    rPrParts.push(
      '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>',
    );
  }
  const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join("")}</w:rPr>` : "";
  const preserveSpace = /^\s|\s$|\s{2,}/.test(text) ? ' xml:space="preserve"' : "";
  return `<w:r>${rPr}<w:t${preserveSpace}>${escapeXml(text)}</w:t></w:r>`;
}

function buildContentTypesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`;
}

function buildRootRelsXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`;
}

function buildCorePropsXml(title: string): string {
  const isoNow = new Date().toISOString();
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(title)}</dc:title>
  <dc:creator>ICEDR</dc:creator>
  <dcterms:created xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:modified>
</cp:coreProperties>`;
}

function buildDocumentRelsXml(hyperlinks: HyperlinkEntry[]): string {
  const linkRels = hyperlinks
    .map(
      (link) =>
        `  <Relationship Id="${escapeXml(link.id)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(link.href)}" TargetMode="External"/>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
${linkRels ? `${linkRels}\n` : ""}</Relationships>`;
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr>
    <w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="280" w:after="120"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="240" w:after="100"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Quote">
    <w:name w:val="Quote"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:ind w:left="480"/><w:pBdr><w:left w:val="single" w:sz="12" w:space="12" w:color="94A3B8"/></w:pBdr></w:pPr>
    <w:rPr><w:i/><w:color w:val="475569"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="CodeBlock">
    <w:name w:val="Code Block"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:after="40" w:line="240" w:lineRule="auto"/><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/></w:pPr>
    <w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="ListParagraph">
    <w:name w:val="List Paragraph"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:ind w:left="720"/></w:pPr>
  </w:style>
</w:styles>`;
}

function buildNumberingXml(): string {
  const buildLevels = (numFmt: "bullet" | "decimal") =>
    Array.from({ length: 5 }, (_, lvl) => {
      const text = numFmt === "bullet" ? "•" : `%${lvl + 1}.`;
      const left = 720 * (lvl + 1);
      return `<w:lvl w:ilvl="${lvl}"><w:start w:val="1"/><w:numFmt w:val="${numFmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${left}" w:hanging="360"/></w:pPr></w:lvl>`;
    }).join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1">${buildLevels("bullet")}</w:abstractNum>
  <w:abstractNum w:abstractNumId="2">${buildLevels("decimal")}</w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>`;
}

function buildDocumentXml(bodyXml: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${bodyXml}
    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;
}

function stripDisallowedXmlChars(value: string): string {
  let cleaned = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
      cleaned += value[i];
    }
  }
  return cleaned;
}

function escapeXml(value: string): string {
  return stripDisallowedXmlChars(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createStoredZipArchive(entries: ZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.name);
    const dataBytes = entry.content;
    const checksum = crc32(dataBytes);

    const localHeader = new Uint8Array(30);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true); // UTF-8 filename flag
    localView.setUint16(8, 0, true); // Stored (method 0)
    localView.setUint16(10, 0, true);
    localView.setUint16(12, 0, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, dataBytes.byteLength, true);
    localView.setUint32(22, dataBytes.byteLength, true);
    localView.setUint16(26, nameBytes.byteLength, true);
    localView.setUint16(28, 0, true);

    const centralHeader = new Uint8Array(46);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, 0, true);
    centralView.setUint16(14, 0, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, dataBytes.byteLength, true);
    centralView.setUint32(24, dataBytes.byteLength, true);
    centralView.setUint16(28, nameBytes.byteLength, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);

    localParts.push(localHeader, nameBytes, dataBytes);
    centralParts.push(centralHeader, nameBytes);
    offset += localHeader.byteLength + nameBytes.byteLength + dataBytes.byteLength;
  }

  const centralDirLength = centralParts.reduce((sum, part) => sum + part.byteLength, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralDirLength, true);
  eocdView.setUint32(16, offset, true);
  eocdView.setUint16(20, 0, true);

  const totalLength = offset + centralDirLength + eocd.byteLength;
  const archive = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    archive.set(part, cursor);
    cursor += part.byteLength;
  }
  return archive;
}
