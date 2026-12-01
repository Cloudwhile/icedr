import { validateOutboundHttpUrl } from '../../common/security/outbound-http-policy';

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
  return url;
}
