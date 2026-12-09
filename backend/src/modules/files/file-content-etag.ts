import { createHash } from 'crypto';

export function createFileContentEtag(
  objectKey: string | null | undefined,
  updatedAt: Date | string,
): string {
  const iso =
    updatedAt instanceof Date ? updatedAt.toISOString() : String(updatedAt);
  const hash = createHash('sha256')
    .update(`${objectKey ?? ''}:${iso}`)
    .digest('hex')
    .slice(0, 32);
  return `"${hash}"`;
}

const strongQuotedEtagPattern = /^"[^"\r\n]*"$/;

function splitEntityTagList(headerValue: string): string[] {
  const tags: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let index = 0; index < headerValue.length; index += 1) {
    const ch = headerValue[index];
    if (ch === '"' && headerValue[index - 1] !== '\\') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (ch === ',' && !inQuotes) {
      const trimmed = current.trim();
      if (trimmed) tags.push(trimmed);
      current = '';
      continue;
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail) tags.push(tail);
  return tags;
}

function parseQuotedEntityTag(
  raw: string,
): { opaqueTag: string; weak: boolean } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('W/')) {
    const rest = trimmed.slice(2);
    if (!strongQuotedEtagPattern.test(rest)) return null;
    return { opaqueTag: rest, weak: true };
  }
  if (!strongQuotedEtagPattern.test(trimmed)) return null;
  return { opaqueTag: trimmed, weak: false };
}

/**
 * RFC 9110 §13.1.1 & §8.8.3.2 strong comparison for If-Match:
 * - Rejects weak entity-tags (W/"...") and unquoted tokens.
 * - Matches only when both current and candidate are strong quoted ETags with identical opaque-tag.
 */
export function matchesIfMatchHeader(
  ifMatch: string | undefined,
  currentEtag: string,
): boolean {
  if (!ifMatch?.trim()) return true;
  const trimmed = ifMatch.trim();
  if (trimmed === '*') return Boolean(currentEtag.trim());
  const current = parseQuotedEntityTag(currentEtag);
  if (!current || current.weak) return false;
  const candidates = splitEntityTagList(trimmed);
  if (candidates.length === 0) return false;
  return candidates.some((candidate) => {
    const parsed = parseQuotedEntityTag(candidate);
    return Boolean(
      parsed && !parsed.weak && parsed.opaqueTag === current.opaqueTag,
    );
  });
}

/**
 * RFC 9110 §13.1.2 & §8.8.3.2 weak comparison for If-None-Match.
 */
export function matchesIfNoneMatchHeader(
  ifNoneMatch: string | undefined,
  currentEtag: string,
): boolean {
  if (!ifNoneMatch?.trim()) return false;
  const trimmed = ifNoneMatch.trim();
  if (trimmed === '*') return Boolean(currentEtag.trim());
  const current = parseQuotedEntityTag(currentEtag);
  if (!current) return false;
  const candidates = splitEntityTagList(trimmed);
  return candidates.some((candidate) => {
    const parsed = parseQuotedEntityTag(candidate);
    return Boolean(parsed && parsed.opaqueTag === current.opaqueTag);
  });
}

const mimeByExtension: Record<string, string> = {
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  gif: 'image/gif',
  gz: 'application/gzip',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  json: 'application/json',
  log: 'text/plain',
  m4v: 'video/mp4',
  markdown: 'text/markdown',
  md: 'text/markdown',
  mov: 'video/quicktime',
  mp4: 'video/mp4',
  ogv: 'video/ogg',
  pdf: 'application/pdf',
  png: 'image/png',
  rar: 'application/vnd.rar',
  rtf: 'application/rtf',
  tar: 'application/x-tar',
  txt: 'text/plain',
  webm: 'video/webm',
  webp: 'image/webp',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  zip: 'application/zip',
  '7z': 'application/x-7z-compressed',
};

function extractExtension(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === fileName.length - 1) return '';
  return fileName.slice(lastDot + 1).toLowerCase();
}

export function inferMimeTypeOnRename(
  previousName: string,
  nextName: string,
  currentMimeType: string,
): string {
  const prevExt = extractExtension(previousName);
  const nextExt = extractExtension(nextName);
  if (prevExt === nextExt) return currentMimeType;
  return mimeByExtension[nextExt] ?? 'application/octet-stream';
}
