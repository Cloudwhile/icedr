import {
  createFileContentEtag,
  matchesIfMatchHeader,
  matchesIfNoneMatchHeader,
} from './file-content-etag';

describe('file-content-etag (RFC 9110 §8.8.3.2 & §13.1)', () => {
  const etag = createFileContentEtag(
    'workspaces/ws-1/objects/doc.txt',
    '2026-12-09T00:00:00.000Z',
  );

  it('generates a quoted strong ETag', () => {
    expect(etag).toMatch(/^"[a-f0-9]{32}"$/);
  });

  it('matches If-Match only with strong quoted comparison', () => {
    expect(matchesIfMatchHeader(undefined, etag)).toBe(true);
    expect(matchesIfMatchHeader('*', etag)).toBe(true);
    expect(matchesIfMatchHeader(etag, etag)).toBe(true);
    expect(matchesIfMatchHeader(`"other", ${etag}`, etag)).toBe(true);
    expect(matchesIfMatchHeader(`"tag,with,comma", ${etag}`, etag)).toBe(true);
  });

  it('rejects weak ETags and unquoted values in If-Match', () => {
    expect(matchesIfMatchHeader(`W/${etag}`, etag)).toBe(false);
    expect(matchesIfMatchHeader(etag.slice(1, -1), etag)).toBe(false);
    expect(matchesIfMatchHeader(`"wrong"`, etag)).toBe(false);
    expect(matchesIfMatchHeader(etag, `W/${etag}`)).toBe(false);
  });

  it('uses weak comparison for If-None-Match', () => {
    expect(matchesIfNoneMatchHeader(undefined, etag)).toBe(false);
    expect(matchesIfNoneMatchHeader('*', etag)).toBe(true);
    expect(matchesIfNoneMatchHeader(etag, etag)).toBe(true);
    expect(matchesIfNoneMatchHeader(`W/${etag}`, etag)).toBe(true);
    expect(matchesIfNoneMatchHeader(`"other,one", W/${etag}`, etag)).toBe(true);
    expect(matchesIfNoneMatchHeader(`"other"`, etag)).toBe(false);
    expect(matchesIfNoneMatchHeader(etag.slice(1, -1), etag)).toBe(false);
  });
});
