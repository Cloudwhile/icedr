import { HttpStatus } from '@nestjs/common';
import {
  matchesIfRange,
  RangeNotSatisfiableException,
  resolveObjectByteRange,
} from './object-byte-range';

describe('resolveObjectByteRange', () => {
  it.each([
    ['bytes=2-5', { end: 5, length: 4, start: 2 }],
    ['BYTES=2-5', { end: 5, length: 4, start: 2 }],
    ['bytes=7-', { end: 9, length: 3, start: 7 }],
    ['bytes=-4', { end: 9, length: 4, start: 6 }],
  ])('resolves %s against the object size', (header, expected) => {
    expect(resolveObjectByteRange(header, 10)).toEqual(expected);
  });

  it('returns null when the client did not request a range', () => {
    expect(resolveObjectByteRange(undefined, 10)).toBeNull();
  });

  it.each(['bytes=0-1,4-5', 'items=0-1'])(
    'ignores unsupported units or multi-range headers per RFC 9110: %s',
    (header) => {
      expect(resolveObjectByteRange(header, 10)).toBeNull();
    },
  );

  it.each(['bytes=10-12', 'bytes=7-2', 'bytes=-0', 'bytes=abc-def'])(
    'rejects an unsatisfiable single byte range: %s',
    (header) => {
      expect(() => resolveObjectByteRange(header, 10)).toThrow(
        RangeNotSatisfiableException,
      );

      try {
        resolveObjectByteRange(header, 10);
      } catch (error) {
        expect(error).toBeInstanceOf(RangeNotSatisfiableException);
        expect((error as RangeNotSatisfiableException).getStatus()).toBe(
          HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
        );
        expect((error as RangeNotSatisfiableException).contentRange).toBe(
          'bytes */10',
        );
      }
    },
  );

  it('evaluates If-Range strictly against strong ETags and Last-Modified dates', () => {
    const lastModified = new Date('2026-07-18T12:00:00.000Z');
    const resource = { etag: '"abc123"', lastModified };
    expect(matchesIfRange(undefined, resource)).toBe(true);
    expect(matchesIfRange('"abc123"', resource)).toBe(true);
    expect(matchesIfRange('"other"', resource)).toBe(false);
    expect(matchesIfRange('W/"abc123"', resource)).toBe(false);
    expect(matchesIfRange(lastModified.toUTCString(), resource)).toBe(true);
    expect(
      matchesIfRange(
        new Date('2026-07-18T12:00:01.000Z').toUTCString(),
        resource,
      ),
    ).toBe(false);
  });
});
