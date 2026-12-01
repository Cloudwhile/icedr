import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'crypto';

const ENVELOPE_PREFIX = 'enc:v1:';
const HKDF_SALT = Buffer.from('icedr-secret-at-rest-v1', 'utf8');
const IV_BYTES = 12;

function deriveKey(masterSecret: string, context: string): Buffer {
  const normalizedSecret =
    masterSecret.trim() || 'icedr-dev-auth-security-secret';
  return Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(normalizedSecret, 'utf8'),
      HKDF_SALT,
      Buffer.from(`icedr:${context}`, 'utf8'),
      32,
    ),
  );
}

export function isEncryptedSecret(value: string): boolean {
  return value.startsWith(ENVELOPE_PREFIX);
}

export function encryptSecretValue(
  plaintext: string,
  masterSecret: string,
  context: string,
): string {
  if (!plaintext) return '';
  if (isEncryptedSecret(plaintext)) return plaintext;
  const key = deriveKey(masterSecret, context);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
}

export function decryptSecretValue(
  stored: string,
  masterSecret: string,
  context: string,
): string {
  if (!stored) return '';
  if (!isEncryptedSecret(stored)) return stored;
  const parts = stored.slice(ENVELOPE_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted secret envelope');
  }
  const [ivB64, tagB64, ctB64] = parts;
  const key = deriveKey(masterSecret, context);
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivB64, 'base64url'),
  );
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ctB64, 'base64url')),
    decipher.final(),
  ]);
  return plaintext.toString('utf8');
}
