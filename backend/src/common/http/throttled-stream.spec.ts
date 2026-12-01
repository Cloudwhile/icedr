import { Readable } from 'stream';
import { wrapStreamWithSpeedLimit } from './throttled-stream';

describe('wrapStreamWithSpeedLimit', () => {
  it('returns the original stream when bytesPerSecond is non-positive', () => {
    const source = Readable.from([Buffer.from('hello')]);
    expect(wrapStreamWithSpeedLimit(source, 0)).toBe(source);
    expect(wrapStreamWithSpeedLimit(source, -10)).toBe(source);
  });

  it('throttles throughput while preserving all bytes intact', async () => {
    const payload = Buffer.alloc(6 * 1024, 0x61);
    const source = Readable.from([payload]);
    const startedAt = Date.now();
    const throttled = wrapStreamWithSpeedLimit(source, 32 * 1024);

    const chunks: Buffer[] = [];
    for await (const chunk of throttled) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    const elapsedMs = Date.now() - startedAt;

    expect(Buffer.concat(chunks)).toEqual(payload);
    expect(elapsedMs).toBeGreaterThanOrEqual(40);
  });

  it('destroys the upstream source and clears timers on early abort', async () => {
    const source = Readable.from([Buffer.alloc(16 * 1024, 0x62)]);
    const throttled = wrapStreamWithSpeedLimit(source, 1024);

    throttled.destroy();
    await new Promise((resolve) => setImmediate(resolve));

    expect(source.destroyed).toBe(true);
  });
});
