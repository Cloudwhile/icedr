export const MAIL_SECURITY_MODES = ['starttls', 'tls', 'none'] as const;
export type MailSecurityMode = (typeof MAIL_SECURITY_MODES)[number];

export const MAIL_AUTH_METHODS = [
  'auto',
  'PLAIN',
  'LOGIN',
  'CRAM-MD5',
] as const;
export type MailAuthMethodOption = (typeof MAIL_AUTH_METHODS)[number];

export const MAIL_PROVIDER_PRESETS = [
  'custom',
  'cloudflare-email',
  'resend',
  'aws-ses',
  'aliyun-dm',
  'tencent-exmail',
  'qq-mail',
  'netease-163',
  'gmail',
  'outlook',
] as const;
export type MailProviderPreset = (typeof MAIL_PROVIDER_PRESETS)[number];

export type MailProviderPresetSpec = {
  id: MailProviderPreset;
  defaultHost: string;
  defaultPort: number;
  defaultSecurityMode: MailSecurityMode;
  fixedUsername?: string;
  strictSenderMatchesUsername: boolean;
  requiresImplicitTls465?: boolean;
  matchesHost: (hostname: string) => boolean;
};

export const MAIL_PROVIDER_PRESET_LIST: readonly MailProviderPresetSpec[] = [
  {
    id: 'cloudflare-email',
    defaultHost: 'smtp.mx.cloudflare.net',
    defaultPort: 465,
    defaultSecurityMode: 'tls',
    fixedUsername: 'api_token',
    strictSenderMatchesUsername: false,
    requiresImplicitTls465: true,
    matchesHost: (hostname) =>
      /^smtp\.mx\.cloudflare\.net$/i.test(hostname.trim()),
  },
  {
    id: 'resend',
    defaultHost: 'smtp.resend.com',
    defaultPort: 465,
    defaultSecurityMode: 'tls',
    fixedUsername: 'resend',
    strictSenderMatchesUsername: false,
    matchesHost: (hostname) => /^smtp\.resend\.com$/i.test(hostname.trim()),
  },
  {
    id: 'aws-ses',
    defaultHost: 'email-smtp.us-east-1.amazonaws.com',
    defaultPort: 587,
    defaultSecurityMode: 'starttls',
    strictSenderMatchesUsername: false,
    matchesHost: (hostname) =>
      /^email-smtp\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?$/i.test(
        hostname.trim(),
      ),
  },
  {
    id: 'aliyun-dm',
    defaultHost: 'smtpdm.aliyun.com',
    defaultPort: 465,
    defaultSecurityMode: 'tls',
    strictSenderMatchesUsername: false,
    matchesHost: (hostname) =>
      /^smtpdm(?:-[a-z0-9-]+)?\.aliyun\.com$/i.test(hostname.trim()),
  },
  {
    id: 'tencent-exmail',
    defaultHost: 'smtp.exmail.qq.com',
    defaultPort: 465,
    defaultSecurityMode: 'tls',
    strictSenderMatchesUsername: true,
    matchesHost: (hostname) => /^smtp\.exmail\.qq\.com$/i.test(hostname.trim()),
  },
  {
    id: 'qq-mail',
    defaultHost: 'smtp.qq.com',
    defaultPort: 465,
    defaultSecurityMode: 'tls',
    strictSenderMatchesUsername: true,
    matchesHost: (hostname) => /^smtp\.qq\.com$/i.test(hostname.trim()),
  },
  {
    id: 'netease-163',
    defaultHost: 'smtp.163.com',
    defaultPort: 465,
    defaultSecurityMode: 'tls',
    strictSenderMatchesUsername: true,
    matchesHost: (hostname) =>
      /^smtp\.(?:163|126|yeah)\.com$/i.test(hostname.trim()),
  },
  {
    id: 'gmail',
    defaultHost: 'smtp.gmail.com',
    defaultPort: 587,
    defaultSecurityMode: 'starttls',
    strictSenderMatchesUsername: true,
    matchesHost: (hostname) =>
      /^smtp(?:-relay)?\.gmail\.com$/i.test(hostname.trim()),
  },
  {
    id: 'outlook',
    defaultHost: 'smtp.office365.com',
    defaultPort: 587,
    defaultSecurityMode: 'starttls',
    strictSenderMatchesUsername: true,
    matchesHost: (hostname) =>
      /^smtp(?:-mail)?\.(?:office365|outlook)\.com$/i.test(hostname.trim()),
  },
  {
    id: 'custom',
    defaultHost: '',
    defaultPort: 587,
    defaultSecurityMode: 'starttls',
    strictSenderMatchesUsername: false,
    matchesHost: () => false,
  },
] as const;

export const MAIL_PROVIDER_PRESET_MAP: Record<
  MailProviderPreset,
  MailProviderPresetSpec
> = MAIL_PROVIDER_PRESET_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<MailProviderPreset, MailProviderPresetSpec>,
);

export function normalizeMailProviderPreset(
  value: unknown,
  fallbackHost?: string,
): MailProviderPreset {
  if (
    typeof value === 'string' &&
    (MAIL_PROVIDER_PRESETS as readonly string[]).includes(value)
  ) {
    return value as MailProviderPreset;
  }
  if (fallbackHost?.trim()) {
    const matched = MAIL_PROVIDER_PRESET_LIST.find(
      (preset) => preset.id !== 'custom' && preset.matchesHost(fallbackHost),
    );
    if (matched) return matched.id;
  }
  return 'custom';
}

export function normalizeMailAuthMethod(value: unknown): MailAuthMethodOption {
  if (
    typeof value === 'string' &&
    (MAIL_AUTH_METHODS as readonly string[]).includes(value)
  ) {
    return value as MailAuthMethodOption;
  }
  return 'auto';
}
