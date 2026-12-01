import {
  randomBytes,
  scrypt,
  timingSafeEqual,
  type ScryptOptions,
} from 'crypto';

const DEFAULT_SCRYPT_N = 32_768;
const DEFAULT_SCRYPT_R = 8;
const DEFAULT_SCRYPT_P = 1;
const KEY_LENGTH = 64;
const MAX_SCRYPT_N = 131_072;
const MAX_SCRYPT_R = 16;
const MAX_SCRYPT_P = 4;

function deriveScryptKey(
  password: string,
  salt: string,
  options?: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const callback = (error: Error | null, derivedKey: Buffer) => {
      if (error) reject(error);
      else resolve(derivedKey);
    };
    if (options) {
      scrypt(password, salt, KEY_LENGTH, options, callback);
    } else {
      scrypt(password, salt, KEY_LENGTH, callback);
    }
  });
}

function parseScryptParams(segment: string): {
  N: number;
  r: number;
  p: number;
} | null {
  const match = /^N=(\d+),r=(\d+),p=(\d+)$/.exec(segment);
  if (!match) return null;
  const N = Number(match[1]);
  const r = Number(match[2]);
  const p = Number(match[3]);
  const isPowerOfTwo = N >= 1024 && N <= MAX_SCRYPT_N && (N & (N - 1)) === 0;
  if (
    !isPowerOfTwo ||
    !Number.isInteger(r) ||
    r < 1 ||
    r > MAX_SCRYPT_R ||
    !Number.isInteger(p) ||
    p < 1 ||
    p > MAX_SCRYPT_P
  ) {
    return null;
  }
  return { N, r, p };
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('base64url');
  const maxmem = 128 * DEFAULT_SCRYPT_N * DEFAULT_SCRYPT_R * 2;
  const derivedKey = await deriveScryptKey(password, salt, {
    N: DEFAULT_SCRYPT_N,
    r: DEFAULT_SCRYPT_R,
    p: DEFAULT_SCRYPT_P,
    maxmem,
  });
  return `scrypt$N=${DEFAULT_SCRYPT_N},r=${DEFAULT_SCRYPT_R},p=${DEFAULT_SCRYPT_P}$${salt}$${derivedKey.toString('base64url')}`;
}

export function needsPasswordRehash(passwordHash: string): boolean {
  const parts = passwordHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt') return true;
  const params = parseScryptParams(parts[1]);
  if (!params) return true;
  return (
    params.N < DEFAULT_SCRYPT_N ||
    params.r < DEFAULT_SCRYPT_R ||
    params.p < DEFAULT_SCRYPT_P
  );
}

export async function verifyPasswordHash(
  password: string,
  passwordHash: string,
) {
  const parts = passwordHash.split('$');
  if (parts[0] !== 'scrypt') return false;

  let salt: string;
  let expected: string;
  let options: ScryptOptions | undefined;

  if (parts.length === 3) {
    [, salt, expected] = parts;
  } else if (parts.length === 4) {
    const params = parseScryptParams(parts[1]);
    if (!params) return false;
    [, , salt, expected] = parts;
    options = {
      N: params.N,
      r: params.r,
      p: params.p,
      maxmem: Math.max(64 * 1024 * 1024, 128 * params.N * params.r * 2),
    };
  } else {
    return false;
  }

  if (!salt || !expected) return false;
  const derivedKey = await deriveScryptKey(password, salt, options);
  const expectedBuffer = Buffer.from(expected, 'base64url');
  if (derivedKey.length !== expectedBuffer.length) return false;
  return timingSafeEqual(derivedKey, expectedBuffer);
}
