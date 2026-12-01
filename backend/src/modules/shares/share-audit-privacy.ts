export type ShareAuditPrivacyPolicy = {
  downloads: boolean;
  ip: boolean;
  userAgent: boolean;
};

export const defaultShareAuditPrivacyPolicy: ShareAuditPrivacyPolicy = {
  downloads: true,
  ip: true,
  userAgent: true,
};

export function maskShareToken(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return 'share:***';
  if (trimmed.length <= 10) return `share:${trimmed.slice(0, 3)}***`;
  return `share:${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

export function parseShareAuditPrivacyPolicy(
  value: unknown,
): ShareAuditPrivacyPolicy {
  let record: Record<string, unknown> | null = null;
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        record = parsed as Record<string, unknown>;
      }
    } catch {
      record = null;
    }
  } else if (value && typeof value === 'object' && !Array.isArray(value)) {
    record = value as Record<string, unknown>;
  }
  if (!record) return defaultShareAuditPrivacyPolicy;
  return {
    downloads: typeof record.downloads === 'boolean' ? record.downloads : true,
    ip: typeof record.ip === 'boolean' ? record.ip : true,
    userAgent: typeof record.userAgent === 'boolean' ? record.userAgent : true,
  };
}

export function sanitizeShareAuditMetadata(
  metadata: Record<string, unknown>,
  policy: ShareAuditPrivacyPolicy,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...metadata };
  if (!policy.ip) {
    delete next.ip;
    delete next.ipAddress;
    delete next.requestIp;
  }
  if (!policy.userAgent) {
    delete next.userAgent;
  }
  return next;
}
