import type { FileNodeKind } from './file-nodes.dto';

export type PreviewRenderMode =
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'docx'
  | 'markdown'
  | 'text'
  | 'metadata'
  | 'download-only';

export type PreviewCapabilityReason =
  | 'previewable'
  | 'folder'
  | 'archive'
  | 'unknown-type'
  | 'too-large'
  | 'html-disabled'
  | 'missing-object';

export type FilePreviewCapability = {
  supported: boolean;
  renderMode: PreviewRenderMode;
  reason: PreviewCapabilityReason;
  maxPreviewBytes: number | null;
  sanitized: boolean;
  downloadOnly: boolean;
};

export type PreviewPolicyNode = {
  kind: FileNodeKind;
  mimeType: string;
  name: string;
  objectKey: string | null;
  sizeBytes: number | null;
};

export const PREVIEW_TEXT_MAX_BYTES = 1024 * 1024;
export const PREVIEW_TEXT_HEAD_MAX_BYTES = 256 * 1024;
export const PREVIEW_DOCX_EDIT_MAX_BYTES = 10 * 1024 * 1024;
export const PREVIEW_DOCUMENT_MAX_BYTES = 25 * 1024 * 1024;
export const PREVIEW_MEDIA_MAX_BYTES = 100 * 1024 * 1024;

const markdownExtensions = new Set(['md', 'markdown', 'mkd']);
const explicitSourceTextExtensions = new Set([
  'js',
  'jsx',
  'mjs',
  'cjs',
  'mts',
  'cts',
  'xml',
  'plist',
  'csproj',
  'fsproj',
  'vbproj',
  'props',
  'targets',
  'pom',
  'iml',
]);
const bareTextFileNames = new Set([
  'dockerfile',
  'makefile',
  'gnumakefile',
  'cmakelists.txt',
]);
const dotfileTextExtensions = new Set([
  'env',
  'gitignore',
  'gitattributes',
  'dockerignore',
  'editorconfig',
  'prettierrc',
  'eslintrc',
  'npmrc',
  'yarnrc',
  'babelrc',
  'browserslistrc',
]);
const textExtensions = new Set([
  'txt',
  'json',
  'jsonl',
  'ndjson',
  'csv',
  'tsv',
  'log',
  'yaml',
  'yml',
  'ts',
  'tsx',
  'mts',
  'cts',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'css',
  'scss',
  'sass',
  'less',
  'vue',
  'svelte',
  'astro',
  'py',
  'go',
  'rs',
  'java',
  'kt',
  'kts',
  'swift',
  'dart',
  'c',
  'cpp',
  'h',
  'hpp',
  'cs',
  'rb',
  'php',
  'lua',
  'r',
  'scala',
  'groovy',
  'pl',
  'pm',
  'zig',
  'nim',
  'ex',
  'exs',
  'erl',
  'clj',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'sql',
  'toml',
  'ini',
  'conf',
  'properties',
  'tex',
  'bib',
  'diff',
  'patch',
  'makefile',
  'mk',
  'cmake',
  'gradle',
  ...explicitSourceTextExtensions,
  ...dotfileTextExtensions,
  'dockerfile',
]);
const rasterImageExtensions = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'avif',
]);
const rasterImageMimeTypes = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);
const videoExtensions = new Set(['mp4', 'webm', 'ogv', 'mov', 'm4v']);
const videoMimeTypes = new Set([
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime',
  'video/x-m4v',
]);
const audioExtensions = new Set([
  'mp3',
  'wav',
  'ogg',
  'oga',
  'm4a',
  'aac',
  'flac',
]);
const audioMimeTypes = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/flac',
  'audio/x-flac',
]);
const htmlLikeExtensions = new Set([
  'html',
  'htm',
  'xhtml',
  'svg',
  'svgz',
  'mht',
  'mhtml',
]);
const htmlLikeMimeTypes = new Set([
  'application/xhtml+xml',
  'application/xml',
  'application/javascript',
  'application/x-javascript',
  'application/ecmascript',
  'image/svg+xml',
  'message/rfc822',
  'multipart/related',
  'text/html',
  'text/xml',
  'text/javascript',
  'text/ecmascript',
]);
const docxMimeType =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const rasterImageMimeByExtension: Record<string, string> = {
  avif: 'image/avif',
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};
const videoMimeByExtension: Record<string, string> = {
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  mp4: 'video/mp4',
  ogv: 'video/ogg',
  webm: 'video/webm',
};
const audioMimeByExtension: Record<string, string> = {
  aac: 'audio/aac',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
};

export function normalizeMimeTypeEssence(mimeType?: string | null) {
  if (!mimeType || /[\r\n\0]/.test(mimeType)) return '';
  return mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
}

export function resolveSafePreviewContentType(
  node: PreviewPolicyNode,
  fallbackContentType?: string,
) {
  const capability = resolveFilePreviewCapability(node);
  const mimeType = normalizeMimeTypeEssence(node.mimeType);
  const extension = getPreviewExtension(node.name);
  switch (capability.renderMode) {
    case 'markdown':
    case 'text':
      return 'text/plain; charset=utf-8';
    case 'pdf':
      return 'application/pdf';
    case 'docx':
      return docxMimeType;
    case 'image':
      if (rasterImageMimeTypes.has(mimeType)) return mimeType;
      return (
        rasterImageMimeByExtension[extension] ?? 'application/octet-stream'
      );
    case 'video':
      if (videoMimeTypes.has(mimeType)) return mimeType;
      return videoMimeByExtension[extension] ?? 'application/octet-stream';
    case 'audio':
      if (audioMimeTypes.has(mimeType)) return mimeType;
      return audioMimeByExtension[extension] ?? 'application/octet-stream';
    default: {
      const normalizedFallback = normalizeMimeTypeEssence(fallbackContentType);
      return normalizedFallback || 'application/octet-stream';
    }
  }
}

export function resolveFilePreviewCapability(
  node: PreviewPolicyNode,
): FilePreviewCapability {
  const extension = getPreviewExtension(node.name);
  const mimeType = normalizeMimeTypeEssence(node.mimeType);
  const sizeBytes = node.sizeBytes ?? 0;

  if (node.kind === 'folder') {
    return unsupported('folder', 'metadata', null);
  }

  if (!node.objectKey) {
    return unsupported('missing-object', 'metadata', null);
  }

  if (node.kind === 'archive') {
    return unsupported('archive', 'download-only', null);
  }

  if (htmlLikeExtensions.has(extension)) {
    return unsupported(
      'html-disabled',
      'download-only',
      PREVIEW_TEXT_MAX_BYTES,
    );
  }

  const allowExplicitSourcePlainText =
    explicitSourceTextExtensions.has(extension) &&
    mimeType !== 'text/html' &&
    mimeType !== 'application/xhtml+xml' &&
    mimeType !== 'image/svg+xml' &&
    mimeType !== 'message/rfc822' &&
    mimeType !== 'multipart/related';

  if (
    !allowExplicitSourcePlainText &&
    (htmlLikeMimeTypes.has(mimeType) || mimeType.endsWith('+xml'))
  ) {
    return unsupported(
      'html-disabled',
      'download-only',
      PREVIEW_TEXT_MAX_BYTES,
    );
  }

  if (markdownExtensions.has(extension)) {
    return previewableWithLimit({
      mode: 'markdown',
      sizeBytes,
      maxPreviewBytes: PREVIEW_TEXT_MAX_BYTES,
      sanitized: true,
    });
  }

  if (isTextPreviewType(mimeType, extension)) {
    return previewableWithLimit({
      mode: 'text',
      sizeBytes,
      maxPreviewBytes: PREVIEW_TEXT_MAX_BYTES,
      sanitized: false,
    });
  }

  if (
    rasterImageMimeTypes.has(mimeType) ||
    rasterImageExtensions.has(extension)
  ) {
    return previewableWithLimit({
      mode: 'image',
      sizeBytes,
      maxPreviewBytes: PREVIEW_MEDIA_MAX_BYTES,
      sanitized: false,
    });
  }

  if (videoMimeTypes.has(mimeType) || videoExtensions.has(extension)) {
    return previewableWithLimit({
      mode: 'video',
      sizeBytes,
      maxPreviewBytes: PREVIEW_MEDIA_MAX_BYTES,
      sanitized: false,
    });
  }

  if (audioMimeTypes.has(mimeType) || audioExtensions.has(extension)) {
    return previewableWithLimit({
      mode: 'audio',
      sizeBytes,
      maxPreviewBytes: PREVIEW_MEDIA_MAX_BYTES,
      sanitized: false,
    });
  }

  if (mimeType === 'application/pdf' || extension === 'pdf') {
    return previewableWithLimit({
      mode: 'pdf',
      sizeBytes,
      maxPreviewBytes: PREVIEW_DOCUMENT_MAX_BYTES,
      sanitized: false,
    });
  }

  if (mimeType === docxMimeType || extension === 'docx') {
    return previewableWithLimit({
      mode: 'docx',
      sizeBytes,
      maxPreviewBytes: PREVIEW_DOCUMENT_MAX_BYTES,
      sanitized: true,
    });
  }

  return unsupported('unknown-type', 'download-only', null);
}

export function isTextContentEditable(node: PreviewPolicyNode) {
  const capability = resolveFilePreviewCapability(node);
  return (
    capability.supported &&
    (capability.renderMode === 'markdown' || capability.renderMode === 'text')
  );
}

export function isTextPreviewableNode(node: PreviewPolicyNode) {
  if (node.kind === 'folder' || node.kind === 'archive' || !node.objectKey) {
    return false;
  }
  const probe = resolveFilePreviewCapability({
    ...node,
    sizeBytes: 0,
  });
  return (
    probe.supported &&
    (probe.renderMode === 'markdown' || probe.renderMode === 'text')
  );
}

export function isDocxEditableNode(input: PreviewPolicyNode): boolean {
  if (input.kind === 'folder') return false;
  const probe = resolveFilePreviewCapability({
    ...input,
    sizeBytes:
      typeof input.sizeBytes === 'number'
        ? Math.min(input.sizeBytes, 1024)
        : 1024,
  });
  return probe.supported && probe.renderMode === 'docx';
}

export function getPreviewExtension(name: string) {
  const normalized = name.trim().toLowerCase();
  if (bareTextFileNames.has(normalized)) {
    return normalized === 'gnumakefile' ? 'makefile' : normalized;
  }
  const dotIndex = normalized.lastIndexOf('.');
  if (dotIndex < 0 || dotIndex === normalized.length - 1) return '';
  if (dotIndex === 0) {
    const bare = normalized.slice(1);
    return dotfileTextExtensions.has(bare) ? bare : '';
  }
  if (normalized.startsWith('.env.')) return 'env';
  return normalized.slice(dotIndex + 1);
}

function isTextPreviewType(mimeType: string, extension: string) {
  return (
    mimeType.startsWith('text/') ||
    mimeType === 'application/json' ||
    mimeType === 'application/x-ndjson' ||
    textExtensions.has(extension)
  );
}

function previewableWithLimit({
  maxPreviewBytes,
  mode,
  sanitized,
  sizeBytes,
}: {
  maxPreviewBytes: number;
  mode: PreviewRenderMode;
  sanitized: boolean;
  sizeBytes: number;
}) {
  if (sizeBytes > maxPreviewBytes) {
    return unsupported('too-large', 'download-only', maxPreviewBytes);
  }

  return {
    supported: true,
    renderMode: mode,
    reason: 'previewable',
    maxPreviewBytes,
    sanitized,
    downloadOnly: false,
  } satisfies FilePreviewCapability;
}

function unsupported(
  reason: PreviewCapabilityReason,
  renderMode: PreviewRenderMode,
  maxPreviewBytes: number | null,
) {
  return {
    supported: false,
    renderMode,
    reason,
    maxPreviewBytes,
    sanitized: false,
    downloadOnly: true,
  } satisfies FilePreviewCapability;
}
