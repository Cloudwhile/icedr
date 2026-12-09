import { StreamableFile } from '@nestjs/common';
import { EventEmitter } from 'events';
import { Readable } from 'stream';
import { RangeNotSatisfiableException } from '../../modules/storage/object-byte-range';
import {
  applyDownloadErrorHeaders,
  writeDownloadHeadResponse,
  writeDownloadResponse,
} from './download-response';

describe('writeDownloadResponse', () => {
  function createHttpDoubles() {
    const request = new EventEmitter();
    const response = new EventEmitter() as EventEmitter & {
      setHeader: jest.Mock;
      status: jest.Mock;
      writableEnded: boolean;
    };
    response.setHeader = jest.fn();
    response.status = jest.fn(() => response);
    response.writableEnded = false;
    return { request, response };
  }

  it('writes a private partial preview response without redirecting', () => {
    const { request, response } = createHttpDoubles();
    const stream = Readable.from(['test']);

    const result = writeDownloadResponse(
      {
        acceptRanges: 'bytes',
        contentLength: 4,
        contentRange: 'bytes 0-3/10',
        contentType: 'text/plain',
        etag: '"etag"',
        filename: '测试.txt',
        lastModified: new Date('2026-07-11T00:00:00.000Z'),
        method: 'stream',
        purpose: 'preview',
        statusCode: 206,
        stream,
      },
      request as never,
      response as never,
    );

    expect(result).toBeInstanceOf(StreamableFile);
    expect((result as StreamableFile).getStream()).toBe(stream);
    expect(response.status).toHaveBeenCalledWith(206);
    expect(response.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining('inline;'),
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      'Content-Range',
      'bytes 0-3/10',
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'private, no-cache',
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      'Referrer-Policy',
      'no-referrer',
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      'X-Content-Type-Options',
      'nosniff',
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      'Content-Security-Policy',
      "sandbox; default-src 'none'; frame-ancestors 'none'",
    );
  });

  it('destroys the upstream stream when the client aborts', () => {
    const { request, response } = createHttpDoubles();
    const stream = new Readable({ read() {} });
    const destroy = jest.spyOn(stream, 'destroy');
    writeDownloadResponse(
      {
        acceptRanges: 'bytes',
        contentLength: 10,
        contentRange: null,
        contentType: 'application/octet-stream',
        etag: null,
        filename: 'download.bin',
        lastModified: null,
        method: 'stream',
        purpose: 'download',
        statusCode: 200,
        stream,
      },
      request as never,
      response as never,
    );

    request.emit('aborted');
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('writes the object size for an unsatisfied range', () => {
    const { response } = createHttpDoubles();

    applyDownloadErrorHeaders(
      new RangeNotSatisfiableException(10),
      response as never,
    );

    expect(response.setHeader).toHaveBeenCalledWith(
      'Content-Range',
      'bytes */10',
    );
  });

  it('uses private, no-store when neither ETag nor Last-Modified validators are present', () => {
    const { request, response } = createHttpDoubles();
    const stream = Readable.from(['hello']);

    writeDownloadResponse(
      {
        acceptRanges: 'bytes',
        contentLength: 5,
        contentRange: null,
        contentType: 'text/plain',
        etag: null,
        filename: 'plain.txt',
        lastModified: null,
        method: 'stream',
        purpose: 'download',
        statusCode: 200,
        stream,
      },
      request as never,
      response as never,
    );

    expect(response.setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'private, no-store',
    );
  });

  it('evaluates If-None-Match before Range/206 and returns 304 without body representation headers', () => {
    const { request, response } = createHttpDoubles();
    (request as unknown as { headers: Record<string, string> }).headers = {
      'if-none-match': '"etag-v1"',
      range: 'bytes=0-3',
    };
    const stream = new Readable({ read() {} });
    const destroy = jest.spyOn(stream, 'destroy');

    const result = writeDownloadResponse(
      {
        acceptRanges: 'bytes',
        contentLength: 4,
        contentRange: 'bytes 0-3/10',
        contentType: 'text/plain',
        etag: '"etag-v1"',
        filename: 'range.txt',
        lastModified: new Date('2026-07-11T00:00:00.000Z'),
        method: 'stream',
        purpose: 'download',
        statusCode: 206,
        stream,
      },
      request as never,
      response as never,
    );

    expect(result).toBeUndefined();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(response.status).toHaveBeenCalledWith(304);
    expect(response.setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'private, no-cache',
    );
    expect(response.setHeader).toHaveBeenCalledWith('ETag', '"etag-v1"');
    expect(response.setHeader).not.toHaveBeenCalledWith(
      'Content-Length',
      expect.anything(),
    );
    expect(response.setHeader).not.toHaveBeenCalledWith(
      'Content-Range',
      expect.anything(),
    );
  });

  it('returns 304 on HEAD when request If-None-Match matches', () => {
    const { request, response } = createHttpDoubles();
    (request as unknown as { headers: Record<string, string> }).headers = {
      'if-none-match': 'W/"etag-head"',
    };

    writeDownloadHeadResponse(
      {
        acceptRanges: 'bytes',
        contentLength: 100,
        contentRange: null,
        contentType: 'application/pdf',
        etag: '"etag-head"',
        filename: 'doc.pdf',
        lastModified: new Date('2026-07-11T00:00:00.000Z'),
        method: 'stream',
        purpose: 'download',
        statusCode: 200,
      },
      response as never,
      request as never,
    );

    expect(response.status).toHaveBeenCalledWith(304);
    expect(response.setHeader).toHaveBeenCalledWith('ETag', '"etag-head"');
    expect(response.setHeader).not.toHaveBeenCalledWith(
      'Content-Length',
      expect.anything(),
    );
  });
});
