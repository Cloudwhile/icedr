import { ConflictException } from '@nestjs/common';
import type { JsonRecord, OAuthSettings } from './settings.dto';
import { normalizeOAuthStore } from './settings-oauth.helpers';

export function assertOAuthStoreUnchanged(
  previous: unknown,
  expected: OAuthSettings[],
  createDefault: (options?: Partial<OAuthSettings>) => OAuthSettings,
  normalizeProvider?: (provider: OAuthSettings) => OAuthSettings,
) {
  let stored: unknown = previous;
  if (typeof stored === 'string') {
    try {
      stored = JSON.parse(stored) as unknown;
    } catch {
      stored = {};
    }
  }
  const record =
    stored && typeof stored === 'object' && !Array.isArray(stored)
      ? (stored as JsonRecord)
      : {};
  const rawCurrent = normalizeOAuthStore(record, createDefault).providers;
  const current = normalizeProvider
    ? rawCurrent.map(normalizeProvider)
    : rawCurrent;
  if (JSON.stringify(current) !== JSON.stringify(expected)) {
    throw new ConflictException(
      'OAuth settings changed. Refresh and try again.',
    );
  }
}
