import {
  PREVIEW_DOCUMENT_MAX_BYTES,
  PREVIEW_MEDIA_MAX_BYTES,
  PREVIEW_TEXT_MAX_BYTES,
  isTextContentEditable,
  resolveFilePreviewCapability,
  resolveSafePreviewContentType,
} from './file-preview-policy';

describe('file preview policy', () => {
  it('allows small markdown as sanitized previewable content', () => {
    const capability = resolveFilePreviewCapability({
      kind: 'doc',
      mimeType: 'text/markdown',
      name: 'release-notes.md',
      objectKey: 'objects/release-notes.md',
      sizeBytes: 32 * 1024,
    });

    expect(capability).toEqual({
      supported: true,
      renderMode: 'markdown',
      reason: 'previewable',
      maxPreviewBytes: PREVIEW_TEXT_MAX_BYTES,
      sanitized: true,
      downloadOnly: false,
    });
  });

  it('keeps html-like content on the download-only path', () => {
    expect(
      resolveFilePreviewCapability({
        kind: 'doc',
        mimeType: 'text/html',
        name: 'landing.html',
        objectKey: 'objects/landing.html',
        sizeBytes: 4096,
      }),
    ).toMatchObject({
      supported: false,
      renderMode: 'download-only',
      reason: 'html-disabled',
      downloadOnly: true,
    });

    expect(
      resolveFilePreviewCapability({
        kind: 'image',
        mimeType: 'image/svg+xml',
        name: 'badge.svg',
        objectKey: 'objects/badge.svg',
        sizeBytes: 4096,
      }),
    ).toMatchObject({
      supported: false,
      renderMode: 'download-only',
      reason: 'html-disabled',
    });

    for (const dangerousMime of [
      'text/html; charset=utf-8',
      'image/svg+xml; charset=utf-8',
      'application/xhtml+xml; charset=utf-8',
      'application/xml',
      'text/xml',
      'text/javascript',
      'application/mathml+xml',
    ]) {
      expect(
        resolveFilePreviewCapability({
          kind: 'doc',
          mimeType: dangerousMime,
          name: 'disguised.pdf',
          objectKey: 'objects/disguised.pdf',
          sizeBytes: 1024,
        }),
      ).toMatchObject({
        supported: false,
        renderMode: 'download-only',
        reason: 'html-disabled',
      });
    }

    expect(
      resolveSafePreviewContentType({
        kind: 'doc',
        mimeType: 'text/plain; charset=utf-8',
        name: 'notes.txt',
        objectKey: 'objects/notes.txt',
        sizeBytes: 128,
      }),
    ).toBe('text/plain; charset=utf-8');
    expect(
      resolveSafePreviewContentType({
        kind: 'doc',
        mimeType: 'application/octet-stream',
        name: 'guide.pdf',
        objectKey: 'objects/guide.pdf',
        sizeBytes: 128,
      }),
    ).toBe('application/pdf');
  });

  it('enforces preview size limits before text editing is allowed', () => {
    const node = {
      kind: 'doc' as const,
      mimeType: 'text/plain',
      name: 'large-log.txt',
      objectKey: 'objects/large-log.txt',
      sizeBytes: PREVIEW_TEXT_MAX_BYTES + 1,
    };

    expect(resolveFilePreviewCapability(node)).toMatchObject({
      supported: false,
      renderMode: 'download-only',
      reason: 'too-large',
      maxPreviewBytes: PREVIEW_TEXT_MAX_BYTES,
    });
    expect(isTextContentEditable(node)).toBe(false);
  });

  it('allows explicit source code and xml config extensions as plain-text preview while blocking disguised mimes', () => {
    for (const [name, mimeType] of [
      ['app.js', 'text/javascript'],
      ['module.mjs', 'application/javascript'],
      ['Component.jsx', 'text/javascript'],
      ['pom.xml', 'application/xml'],
      ['Info.plist', 'text/xml'],
      ['styles.css', 'text/css'],
      ['Makefile', 'application/octet-stream'],
      ['.editorconfig', 'application/octet-stream'],
    ] as const) {
      const node = {
        kind: 'other' as const,
        mimeType,
        name,
        objectKey: `objects/${name}`,
        sizeBytes: 2048,
      };
      expect(resolveFilePreviewCapability(node)).toMatchObject({
        supported: true,
        renderMode: 'text',
        downloadOnly: false,
      });
      expect(resolveSafePreviewContentType(node)).toBe(
        'text/plain; charset=utf-8',
      );
    }
  });

  it('supports bounded raster image, video, pdf, and docx previews', () => {
    expect(
      resolveFilePreviewCapability({
        kind: 'image',
        mimeType: 'image/png',
        name: 'diagram.png',
        objectKey: 'objects/diagram.png',
        sizeBytes: PREVIEW_MEDIA_MAX_BYTES,
      }),
    ).toMatchObject({ supported: true, renderMode: 'image' });

    expect(
      resolveFilePreviewCapability({
        kind: 'video',
        mimeType: 'video/webm',
        name: 'demo.webm',
        objectKey: 'objects/demo.webm',
        sizeBytes: PREVIEW_MEDIA_MAX_BYTES,
      }),
    ).toMatchObject({ supported: true, renderMode: 'video' });

    expect(
      resolveFilePreviewCapability({
        kind: 'doc',
        mimeType: 'application/pdf',
        name: 'guide.pdf',
        objectKey: 'objects/guide.pdf',
        sizeBytes: PREVIEW_DOCUMENT_MAX_BYTES,
      }),
    ).toMatchObject({ supported: true, renderMode: 'pdf' });

    expect(
      resolveFilePreviewCapability({
        kind: 'doc',
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        name: 'brief.docx',
        objectKey: 'objects/brief.docx',
        sizeBytes: PREVIEW_DOCUMENT_MAX_BYTES,
      }),
    ).toMatchObject({
      supported: true,
      renderMode: 'docx',
      sanitized: true,
    });

    expect(
      resolveFilePreviewCapability({
        kind: 'video',
        mimeType: 'video/quicktime',
        name: 'capture.mov',
        objectKey: 'objects/capture.mov',
        sizeBytes: 1024 * 1024,
      }),
    ).toMatchObject({ supported: true, renderMode: 'video' });

    expect(
      resolveSafePreviewContentType({
        kind: 'video',
        mimeType: 'application/octet-stream',
        name: 'clip.m4v',
        objectKey: 'objects/clip.m4v',
        sizeBytes: 1024,
      }),
    ).toBe('video/mp4');

    expect(
      resolveFilePreviewCapability({
        kind: 'image',
        mimeType: 'image/avif',
        name: 'hero.avif',
        objectKey: 'objects/hero.avif',
        sizeBytes: 4096,
      }),
    ).toMatchObject({ supported: true, renderMode: 'image' });

    expect(
      resolveFilePreviewCapability({
        kind: 'other',
        mimeType: 'audio/mpeg',
        name: 'voice-note.mp3',
        objectKey: 'objects/voice-note.mp3',
        sizeBytes: 1024 * 1024,
      }),
    ).toMatchObject({ supported: true, renderMode: 'audio' });

    expect(
      resolveSafePreviewContentType({
        kind: 'other',
        mimeType: 'application/octet-stream',
        name: 'voice-note.mp3',
        objectKey: 'objects/voice-note.mp3',
        sizeBytes: 1024,
      }),
    ).toBe('audio/mpeg');

    expect(
      resolveFilePreviewCapability({
        kind: 'other',
        mimeType: 'application/octet-stream',
        name: 'schema.sql',
        objectKey: 'objects/schema.sql',
        sizeBytes: 2048,
      }),
    ).toMatchObject({ supported: true, renderMode: 'text' });
  });

  it('degrades folders, archives, missing objects, and unknown binaries', () => {
    expect(
      resolveFilePreviewCapability({
        kind: 'folder',
        mimeType: 'inode/directory',
        name: 'Product',
        objectKey: null,
        sizeBytes: null,
      }),
    ).toMatchObject({ reason: 'folder', renderMode: 'metadata' });

    expect(
      resolveFilePreviewCapability({
        kind: 'archive',
        mimeType: 'application/zip',
        name: 'bundle.zip',
        objectKey: 'objects/bundle.zip',
        sizeBytes: 1024,
      }),
    ).toMatchObject({ reason: 'archive', renderMode: 'download-only' });

    expect(
      resolveFilePreviewCapability({
        kind: 'doc',
        mimeType: 'application/pdf',
        name: 'missing.pdf',
        objectKey: null,
        sizeBytes: 1024,
      }),
    ).toMatchObject({ reason: 'missing-object', renderMode: 'metadata' });

    expect(
      resolveFilePreviewCapability({
        kind: 'doc',
        mimeType: 'application/octet-stream',
        name: 'binary.bin',
        objectKey: 'objects/binary.bin',
        sizeBytes: 1024,
      }),
    ).toMatchObject({ reason: 'unknown-type', renderMode: 'download-only' });
  });
});
