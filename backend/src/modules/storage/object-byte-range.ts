import { HttpException, HttpStatus } from '@nestjs/common';

export type ObjectByteRange = {
  end: number;
  length: number;
  start: number;
};

export class RangeNotSatisfiableException extends HttpException {
  readonly contentRange: string;

  constructor(sizeBytes: number) {
    super(
      'Requested range is not satisfiable',
      HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
    );
    this.contentRange = `bytes */${sizeBytes}`;
  }
}

export function matchesIfRange(
  ifRangeHeader: string | undefined,
  resource: {
    etag: string | null;
    lastModified: Date | null;
  },
) {
  const value = ifRangeHeader?.trim();
  if (!value) return true;
  if (value.startsWith('W/') || value.startsWith('w/')) {
    return false;
  }
  if (value.startsWith('"')) {
    const resourceEtag = resource.etag?.trim();
    if (
      !resourceEtag ||
      resourceEtag.startsWith('W/') ||
      resourceEtag.startsWith('w/')
    ) {
      return false;
    }
    return resourceEtag === value;
  }
  const parsedDate = Date.parse(value);
  if (!Number.isFinite(parsedDate) || !resource.lastModified) {
    return false;
  }
  return (
    Math.floor(resource.lastModified.getTime() / 1000) ===
    Math.floor(parsedDate / 1000)
  );
}

export function resolveObjectByteRange(
  rangeHeader: string | undefined,
  sizeBytes: number,
): ObjectByteRange | null {
  const trimmed = rangeHeader?.trim();
  if (!trimmed) return null;
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
    throw new RangeNotSatisfiableException(Math.max(0, sizeBytes));
  }

  // RFC 9110 §14.1.2: unknown range units MUST be ignored (serve 200 OK).
  const unitMatch = /^([a-z0-9!#$%&'*+.^_`|~-]+)=(.*)$/i.exec(trimmed);
  if (!unitMatch) {
    return null;
  }
  const [, unit, rangeSet] = unitMatch;
  if (unit.toLowerCase() !== 'bytes') {
    return null;
  }
  // RFC 9110 §14.2: server does not generate multipart/byteranges; ignore multi-range and serve full 200 OK.
  if (rangeSet.includes(',')) {
    return null;
  }

  const match = /^(\d*)-(\d*)$/.exec(rangeSet.trim());
  if (!match) {
    throw new RangeNotSatisfiableException(sizeBytes);
  }

  const [, startValue, endValue] = match;
  if (!startValue && !endValue) {
    throw new RangeNotSatisfiableException(sizeBytes);
  }

  if (!startValue) {
    const suffixLength = parseRangeInteger(endValue, sizeBytes);
    if (suffixLength <= 0 || sizeBytes === 0) {
      throw new RangeNotSatisfiableException(sizeBytes);
    }
    const length = Math.min(suffixLength, sizeBytes);
    return {
      end: sizeBytes - 1,
      length,
      start: sizeBytes - length,
    };
  }

  const start = parseRangeInteger(startValue, sizeBytes);
  if (start >= sizeBytes) {
    throw new RangeNotSatisfiableException(sizeBytes);
  }
  const end = endValue
    ? Math.min(parseRangeInteger(endValue, sizeBytes), sizeBytes - 1)
    : sizeBytes - 1;
  if (end < start) {
    throw new RangeNotSatisfiableException(sizeBytes);
  }

  return {
    end,
    length: end - start + 1,
    start,
  };
}

function parseRangeInteger(value: string, sizeBytes: number) {
  if (!/^\d+$/.test(value)) {
    throw new RangeNotSatisfiableException(sizeBytes);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new RangeNotSatisfiableException(sizeBytes);
  }
  return parsed;
}
