const strictBearerPattern = /^Bearer[ \t]+([A-Za-z0-9._~+/=-]+)$/i;

/**
 * Extracts a Bearer token strictly according to RFC 6750 §2.1 (b64token syntax).
 * Rejects extra whitespace segments, malformed characters, and non-Bearer schemes.
 */
export function extractStrictBearerToken(
  authorization?: string,
): string | null {
  if (!authorization) return null;
  const match = strictBearerPattern.exec(authorization.trim());
  return match?.[1] ?? null;
}
