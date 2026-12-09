import { StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Readable } from 'stream';
import {
  createAttachmentContentDisposition,
  createInlineContentDisposition,
} from '../security/file-name-policy';

type DownloadPurpose = 'download' | 'preview';

type StreamDownloadResponse = {
  acceptRanges: 'bytes' | 'none';
  contentLength: number;
  contentRange: string | null;
  contentType: string;
  etag: string | null;
  filename: string;
  lastModified: Date | null;
  method: 'stream';
  purpose: DownloadPurpose;
  statusCode: 200 | 206;
  stream: Readable;
};

type ManifestDownloadResponse = {
  content: string;
  contentType: string;
  filename: string;
  method: 'manifest';
  purpose: DownloadPurpose;
};

export type DownloadResponsePayload =
  | ManifestDownloadResponse
  | StreamDownloadResponse;

type HeadDownloadResponse = Omit<StreamDownloadResponse, 'stream'>;

export type DownloadHeadPayload =
  | ManifestDownloadResponse
  | HeadDownloadResponse;

export function writeDownloadHeadResponse(
  download: DownloadHeadPayload,
  response: Response,
  request?: Request,
) {
  if (download.method === 'manifest') {
    setPrivateDownloadHeaders(download, response, false);
    response.status(200);
    response.setHeader('Content-Length', Buffer.byteLength(download.content));
    return;
  }

  const hasValidators = Boolean(download.etag || download.lastModified);
  if (
    request &&
    isNotModifiedConditionalRequest(
      request,
      download.etag,
      download.lastModified,
    )
  ) {
    setNotModifiedDownloadHeaders(download, response);
    response.status(304);
    return;
  }

  setPrivateDownloadHeaders(download, response, hasValidators);
  response.status(download.statusCode);
  response.setHeader('Accept-Ranges', download.acceptRanges);
  response.setHeader('Content-Length', download.contentLength);
  if (download.contentRange) {
    response.setHeader('Content-Range', download.contentRange);
  }
  if (download.etag) response.setHeader('ETag', download.etag);
  if (download.lastModified) {
    response.setHeader('Last-Modified', download.lastModified.toUTCString());
  }
}

export function writeDownloadResponse(
  download: DownloadResponsePayload,
  request: Request,
  response: Response,
) {
  if (download.method === 'manifest') {
    setPrivateDownloadHeaders(download, response, false);
    response.status(200);
    response.setHeader('Content-Length', Buffer.byteLength(download.content));
    return download.content;
  }

  const hasValidators = Boolean(download.etag || download.lastModified);
  if (
    isNotModifiedConditionalRequest(
      request,
      download.etag,
      download.lastModified,
    )
  ) {
    if (!download.stream.destroyed) download.stream.destroy();
    setNotModifiedDownloadHeaders(download, response);
    response.status(304);
    return undefined;
  }

  setPrivateDownloadHeaders(download, response, hasValidators);
  response.status(download.statusCode);
  response.setHeader('Accept-Ranges', download.acceptRanges);
  response.setHeader('Content-Length', download.contentLength);
  if (download.contentRange) {
    response.setHeader('Content-Range', download.contentRange);
  }
  if (download.etag) response.setHeader('ETag', download.etag);
  if (download.lastModified) {
    response.setHeader('Last-Modified', download.lastModified.toUTCString());
  }
  attachStreamAbort(request, response, download.stream);
  return new StreamableFile(download.stream);
}

function readHeaderString(request: Request, name: string): string | undefined {
  const value = request.headers?.[name];
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.length > 0) return value.join(', ');
  return undefined;
}

function stripWeakAndQuotes(value: string): string {
  const trimmed = value.trim();
  const strippedWeak = trimmed.startsWith('W/')
    ? trimmed.slice(2).trim()
    : trimmed;
  if (
    strippedWeak.length >= 2 &&
    strippedWeak.startsWith('"') &&
    strippedWeak.endsWith('"')
  ) {
    return strippedWeak.slice(1, -1);
  }
  return strippedWeak;
}

function isNotModifiedConditionalRequest(
  request: Request,
  etag: string | null,
  lastModified: Date | null,
): boolean {
  const ifNoneMatch = readHeaderString(request, 'if-none-match')?.trim();
  if (ifNoneMatch) {
    if (ifNoneMatch === '*') return Boolean(etag || lastModified);
    if (!etag) return false;
    const target = stripWeakAndQuotes(etag);
    return ifNoneMatch
      .split(',')
      .map((candidate) => stripWeakAndQuotes(candidate))
      .some((candidate) => candidate === target);
  }
  const ifModifiedSince = readHeaderString(
    request,
    'if-modified-since',
  )?.trim();
  if (ifModifiedSince && lastModified) {
    const sinceMs = Date.parse(ifModifiedSince);
    if (!Number.isNaN(sinceMs)) {
      const resourceSeconds = Math.floor(lastModified.getTime() / 1000);
      const sinceSeconds = Math.floor(sinceMs / 1000);
      return resourceSeconds <= sinceSeconds;
    }
  }
  return false;
}

export function applyDownloadErrorHeaders(error: unknown, response: Response) {
  if (
    error &&
    typeof error === 'object' &&
    'contentRange' in error &&
    typeof error.contentRange === 'string'
  ) {
    response.setHeader('Content-Range', error.contentRange);
  }
}

function setNotModifiedDownloadHeaders(
  download: Pick<HeadDownloadResponse, 'etag' | 'lastModified'>,
  response: Response,
) {
  response.setHeader('Cache-Control', 'private, no-cache');
  response.setHeader('Cross-Origin-Resource-Policy', resolveResourcePolicy());
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (download.etag) response.setHeader('ETag', download.etag);
  if (download.lastModified) {
    response.setHeader('Last-Modified', download.lastModified.toUTCString());
  }
}

function setPrivateDownloadHeaders(
  download: Pick<
    DownloadResponsePayload,
    'contentType' | 'filename' | 'purpose'
  >,
  response: Response,
  supportsConditionalRevalidation = false,
) {
  response.setHeader(
    'Cache-Control',
    supportsConditionalRevalidation ? 'private, no-cache' : 'private, no-store',
  );
  response.setHeader(
    'Content-Type',
    sanitizeResponseContentType(download.contentType),
  );
  response.setHeader(
    'Content-Disposition',
    download.purpose === 'preview'
      ? createInlineContentDisposition(download.filename)
      : createAttachmentContentDisposition(download.filename),
  );
  response.setHeader('Cross-Origin-Resource-Policy', resolveResourcePolicy());
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (download.purpose === 'preview') {
    response.setHeader(
      'Content-Security-Policy',
      "sandbox; default-src 'none'; frame-ancestors 'none'",
    );
  }
}

function resolveResourcePolicy() {
  const corsOrigin = process.env.API_CORS_ORIGIN?.trim();
  const publicBase = process.env.API_PUBLIC_BASE_URL?.trim();
  if (corsOrigin && publicBase) {
    try {
      if (new URL(corsOrigin).origin !== new URL(publicBase).origin) {
        return 'cross-origin';
      }
    } catch {
      return 'same-origin';
    }
  }
  return 'same-origin';
}

function sanitizeResponseContentType(value: string) {
  if (!value || /[\r\n\0]/.test(value)) return 'application/octet-stream';
  const trimmed = value.trim();
  const essence = trimmed.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (
    !/^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/.test(
      essence,
    )
  ) {
    return 'application/octet-stream';
  }
  return trimmed;
}

function attachStreamAbort(
  request: Request,
  response: Response,
  stream: Readable,
) {
  const abort = () => {
    if (!response.writableEnded && !stream.destroyed) stream.destroy();
  };
  const cleanup = () => {
    request.off('aborted', abort);
    response.off('close', abort);
    stream.off('close', cleanup);
  };
  request.once('aborted', abort);
  response.once('close', abort);
  stream.once('close', cleanup);
}
