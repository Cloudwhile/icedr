import { IncrementalSha256 } from "./incremental-sha256";

const fingerprintChunkBytes = 1024 * 1024;

type FingerprintRequest = {
  file: File;
};

type FingerprintResponse =
  | { digest: string; ok: true }
  | { error: string; ok: false };

self.onmessage = async (event: MessageEvent<FingerprintRequest>) => {
  try {
    const { file } = event.data;
    const hasher = new IncrementalSha256();
    for (let start = 0; start < file.size; start += fingerprintChunkBytes) {
      const end = Math.min(file.size, start + fingerprintChunkBytes);
      const buffer = await file.slice(start, end).arrayBuffer();
      hasher.update(new Uint8Array(buffer));
    }
    const digest = Array.from(hasher.digest(), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const response: FingerprintResponse = {
      digest: `sha256:${digest}`,
      ok: true,
    };
    self.postMessage(response);
  } catch (error) {
    const response: FingerprintResponse = {
      error: error instanceof Error ? error.message : "Fingerprint worker failed",
      ok: false,
    };
    self.postMessage(response);
  }
};
