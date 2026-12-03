import { validateOutboundHttpUrl } from '../../common/security/outbound-http-policy';

/**
 * Validates S3 endpoint URLs per RFC 3986 and outbound SSRF policy:
 * - Requires http/https scheme and valid host
 * - Rejects embedded userinfo (handled in validateOutboundHttpUrl), query parameters, and fragments
 */
export function validateStorageEndpoint(endpoint: string) {
  const url = validateOutboundHttpUrl(endpoint, {
    label: 'Object storage endpoint',
    production: false,
  });
  if (url.search) {
    throw new Error(
      'Object storage endpoint must not contain query parameters',
    );
  }
  if (url.hash) {
    throw new Error('Object storage endpoint must not contain a URI fragment');
  }
  return url;
}

export function normalizeStorageEndpoint(endpoint: string) {
  const trimmed = endpoint.trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '');
}
