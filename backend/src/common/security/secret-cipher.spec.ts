import {
  decryptSecretValue,
  encryptSecretValue,
  isEncryptedSecret,
} from './secret-cipher';

describe('secret-cipher', () => {
  const masterSecret = 'test-master-secret-value-for-hkdf';

  it('encrypts and decrypts secrets with authenticated AES-256-GCM envelopes', () => {
    const encrypted = encryptSecretValue(
      'super-secret-token',
      masterSecret,
      'oauth.clientSecret',
    );
    expect(isEncryptedSecret(encrypted)).toBe(true);
    expect(encrypted).not.toContain('super-secret-token');
    expect(
      decryptSecretValue(encrypted, masterSecret, 'oauth.clientSecret'),
    ).toBe('super-secret-token');
  });

  it('reads legacy plaintext values transparently without breaking upgrades', () => {
    expect(
      decryptSecretValue('legacy-plain-secret', masterSecret, 'mail.password'),
    ).toBe('legacy-plain-secret');
  });

  it('rejects tampering or cross-context ciphertext reuse', () => {
    const encrypted = encryptSecretValue(
      'db-secret',
      masterSecret,
      'storage.secretAccessKey',
    );
    expect(() =>
      decryptSecretValue(encrypted, masterSecret, 'oauth.clientSecret'),
    ).toThrow();
  });
});
