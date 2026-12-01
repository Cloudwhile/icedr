import { Readable, Transform, type TransformCallback } from 'stream';

export function wrapStreamWithSpeedLimit(
  source: Readable,
  bytesPerSecond: number,
): Readable {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return source;
  }

  const rate = Math.max(1, Math.floor(bytesPerSecond));
  const sliceSize = Math.max(1024, Math.min(64 * 1024, Math.ceil(rate / 10)));
  let availableTokens = sliceSize;
  let lastRefillMs = Date.now();
  let timer: NodeJS.Timeout | null = null;
  let pendingCallback: TransformCallback | null = null;

  const clearPendingTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const throttle = new Transform({
    transform(chunk: Buffer | string, encoding, callback) {
      const buffer = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(chunk, encoding);
      let offset = 0;

      const pump = () => {
        if (throttle.destroyed) {
          pendingCallback = null;
          callback();
          return;
        }
        const now = Date.now();
        const elapsedMs = Math.max(0, now - lastRefillMs);
        if (elapsedMs > 0) {
          availableTokens = Math.min(
            sliceSize,
            availableTokens + (elapsedMs / 1000) * rate,
          );
          lastRefillMs = now;
        }

        if (offset >= buffer.length) {
          pendingCallback = null;
          callback();
          return;
        }

        const remaining = buffer.length - offset;
        const chunkLen = Math.min(remaining, sliceSize);
        if (availableTokens >= chunkLen) {
          availableTokens -= chunkLen;
          throttle.push(buffer.subarray(offset, offset + chunkLen));
          offset += chunkLen;
          if (offset >= buffer.length) {
            pendingCallback = null;
            callback();
            return;
          }
        }

        const deficit = Math.max(1, chunkLen - availableTokens);
        const waitMs = Math.max(5, Math.ceil((deficit / rate) * 1000));
        pendingCallback = callback;
        clearPendingTimer();
        timer = setTimeout(() => {
          timer = null;
          pump();
        }, waitMs);
        timer.unref?.();
      };

      pump();
    },
    destroy(error, callback) {
      clearPendingTimer();
      const pending = pendingCallback;
      pendingCallback = null;
      if (!source.destroyed) {
        source.destroy(error ?? undefined);
      }
      if (pending) pending(error ?? undefined);
      callback(error);
    },
  });

  const onSourceError = (error: Error) => {
    if (!throttle.destroyed) throttle.destroy(error);
  };
  source.once('error', onSourceError);
  throttle.once('close', () => {
    clearPendingTimer();
    source.off('error', onSourceError);
    if (!source.destroyed) source.destroy();
  });

  source.pipe(throttle);
  return throttle;
}
