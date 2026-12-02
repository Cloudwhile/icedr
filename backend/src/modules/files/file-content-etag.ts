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

function normalizeEtagValue(value: string): string {
  const trimmed = value.trim();
  const withoutWeak = trimmed.startsWith('W/')
    ? trimmed.slice(2).trim()
    : trimmed;
  if (
    withoutWeak.length >= 2 &&
    withoutWeak.startsWith('"') &&
    withoutWeak.endsWith('"')
  ) {
    return withoutWeak.slice(1, -1);
  }
  return withoutWeak;
}

export function matchesIfMatchHeader(
  ifMatch: string | undefined,
  currentEtag: string,
): boolean {
  if (!ifMatch?.trim()) return true;
  const trimmed = ifMatch.trim();
  if (trimmed === '*') return true;
  const expectedNormalized = normalizeEtagValue(currentEtag);
  return trimmed
    .split(',')
    .map((candidate) => normalizeEtagValue(candidate))
    .some((candidate) => candidate === expectedNormalized);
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
