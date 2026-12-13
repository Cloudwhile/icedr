import type {
  MailProviderPreset,
  MailSecurityMode,
  MailSettings,
} from "@/lib/drive-api-types";

export type MailPresetSpec = {
  id: MailProviderPreset;
  labelKey: string;
  captionKey: string;
  hintKey: string;
  defaultHost: string;
  defaultPort: number;
  defaultSecurityMode: MailSecurityMode;
  fixedUsername?: string;
  usernamePlaceholderKey?: string;
  passwordPlaceholderKey?: string;
  strictSenderMatchesUsername: boolean;
  requiresImplicitTls465?: boolean;
  matchesHost: (hostname: string) => boolean;
};

export const MAIL_PROVIDER_PRESET_LIST: readonly MailPresetSpec[] = [
  {
    id: "cloudflare-email",
    labelKey: "admin.mailPresetCloudflare",
    captionKey: "admin.mailPresetCloudflareCaption",
    hintKey: "admin.mailPresetCloudflareHint",
    defaultHost: "smtp.mx.cloudflare.net",
    defaultPort: 465,
    defaultSecurityMode: "tls",
    fixedUsername: "api_token",
    usernamePlaceholderKey: "admin.mailPresetCloudflareUserPlaceholder",
    passwordPlaceholderKey: "admin.mailPresetCloudflarePassPlaceholder",
    strictSenderMatchesUsername: false,
    requiresImplicitTls465: true,
    matchesHost: (hostname) =>
      /^smtp\.mx\.cloudflare\.net$/i.test(hostname.trim()),
  },
  {
    id: "resend",
    labelKey: "admin.mailPresetResend",
    captionKey: "admin.mailPresetResendCaption",
    hintKey: "admin.mailPresetResendHint",
    defaultHost: "smtp.resend.com",
    defaultPort: 465,
    defaultSecurityMode: "tls",
    fixedUsername: "resend",
    strictSenderMatchesUsername: false,
    matchesHost: (hostname) => /^smtp\.resend\.com$/i.test(hostname.trim()),
  },
  {
    id: "aws-ses",
    labelKey: "admin.mailPresetAwsSes",
    captionKey: "admin.mailPresetAwsSesCaption",
    hintKey: "admin.mailPresetAwsSesHint",
    defaultHost: "email-smtp.us-east-1.amazonaws.com",
    defaultPort: 587,
    defaultSecurityMode: "starttls",
    strictSenderMatchesUsername: false,
    matchesHost: (hostname) =>
      /^email-smtp\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?$/i.test(
        hostname.trim(),
      ),
  },
  {
    id: "aliyun-dm",
    labelKey: "admin.mailPresetAliyunDm",
    captionKey: "admin.mailPresetAliyunDmCaption",
    hintKey: "admin.mailPresetAliyunDmHint",
    defaultHost: "smtpdm.aliyun.com",
    defaultPort: 465,
    defaultSecurityMode: "tls",
    strictSenderMatchesUsername: false,
    matchesHost: (hostname) =>
      /^smtpdm(?:-[a-z0-9-]+)?\.aliyun\.com$/i.test(hostname.trim()),
  },
  {
    id: "tencent-exmail",
    labelKey: "admin.mailPresetTencentExmail",
    captionKey: "admin.mailPresetTencentExmailCaption",
    hintKey: "admin.mailPresetTencentExmailHint",
    defaultHost: "smtp.exmail.qq.com",
    defaultPort: 465,
    defaultSecurityMode: "tls",
    strictSenderMatchesUsername: true,
    matchesHost: (hostname) =>
      /^smtp\.exmail\.qq\.com$/i.test(hostname.trim()),
  },
  {
    id: "qq-mail",
    labelKey: "admin.mailPresetQqMail",
    captionKey: "admin.mailPresetQqMailCaption",
    hintKey: "admin.mailPresetQqMailHint",
    defaultHost: "smtp.qq.com",
    defaultPort: 465,
    defaultSecurityMode: "tls",
    strictSenderMatchesUsername: true,
    matchesHost: (hostname) => /^smtp\.qq\.com$/i.test(hostname.trim()),
  },
  {
    id: "netease-163",
    labelKey: "admin.mailPresetNetease163",
    captionKey: "admin.mailPresetNetease163Caption",
    hintKey: "admin.mailPresetNetease163Hint",
    defaultHost: "smtp.163.com",
    defaultPort: 465,
    defaultSecurityMode: "tls",
    strictSenderMatchesUsername: true,
    matchesHost: (hostname) =>
      /^smtp\.(?:163|126|yeah)\.com$/i.test(hostname.trim()),
  },
  {
    id: "gmail",
    labelKey: "admin.mailPresetGmail",
    captionKey: "admin.mailPresetGmailCaption",
    hintKey: "admin.mailPresetGmailHint",
    defaultHost: "smtp.gmail.com",
    defaultPort: 587,
    defaultSecurityMode: "starttls",
    strictSenderMatchesUsername: true,
    matchesHost: (hostname) =>
      /^smtp(?:-relay)?\.gmail\.com$/i.test(hostname.trim()),
  },
  {
    id: "outlook",
    labelKey: "admin.mailPresetOutlook",
    captionKey: "admin.mailPresetOutlookCaption",
    hintKey: "admin.mailPresetOutlookHint",
    defaultHost: "smtp.office365.com",
    defaultPort: 587,
    defaultSecurityMode: "starttls",
    strictSenderMatchesUsername: true,
    matchesHost: (hostname) =>
      /^smtp(?:-mail)?\.(?:office365|outlook)\.com$/i.test(hostname.trim()),
  },
  {
    id: "custom",
    labelKey: "admin.mailPresetCustom",
    captionKey: "admin.mailPresetCustomCaption",
    hintKey: "admin.mailPresetCustomHint",
    defaultHost: "",
    defaultPort: 587,
    defaultSecurityMode: "starttls",
    strictSenderMatchesUsername: false,
    matchesHost: () => false,
  },
] as const;

export const MAIL_PROVIDER_PRESET_MAP: Record<
  MailProviderPreset,
  MailPresetSpec
> = MAIL_PROVIDER_PRESET_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<MailProviderPreset, MailPresetSpec>,
);

const fixedPresetUsernames = new Set(
  MAIL_PROVIDER_PRESET_LIST.map((item) => item.fixedUsername).filter(
    (value): value is string => Boolean(value),
  ),
);

export function resolveMailSecurityMode(input: {
  securityMode?: MailSecurityMode;
  secure?: boolean;
}): MailSecurityMode {
  if (
    input.securityMode === "starttls" ||
    input.securityMode === "tls" ||
    input.securityMode === "none"
  ) {
    return input.securityMode;
  }
  return input.secure ? "tls" : "starttls";
}

export function resolveMailPreset(input: {
  providerPreset?: MailProviderPreset;
  host?: string;
}): MailProviderPreset {
  if (input.providerPreset && input.providerPreset in MAIL_PROVIDER_PRESET_MAP) {
    return input.providerPreset;
  }
  const host = input.host?.trim();
  if (host) {
    const matched = MAIL_PROVIDER_PRESET_LIST.find(
      (preset) => preset.id !== "custom" && preset.matchesHost(host),
    );
    if (matched) return matched.id;
  }
  return "custom";
}

export function syncPortForSecurityModeChange(
  currentPort: number,
  nextSecurityMode: MailSecurityMode,
): number {
  const isStandardPort =
    !Number.isInteger(currentPort) ||
    currentPort === 25 ||
    currentPort === 465 ||
    currentPort === 587;
  if (nextSecurityMode === "tls") {
    return isStandardPort ? 465 : currentPort;
  }
  if (nextSecurityMode === "starttls") {
    return isStandardPort ? 587 : currentPort;
  }
  if (currentPort === 465 || currentPort === 587) {
    return 25;
  }
  return currentPort || 25;
}

export function applyMailPresetSelection(
  current: Pick<
    MailSettings,
    "host" | "port" | "securityMode" | "secure" | "username" | "providerPreset"
  >,
  nextPreset: MailProviderPreset,
): Partial<MailSettings> {
  const spec = MAIL_PROVIDER_PRESET_MAP[nextPreset];
  if (!spec) return { providerPreset: "custom" };
  if (nextPreset === "custom") {
    return { providerPreset: "custom" };
  }
  const currentUsername = current.username.trim();
  const nextUsername = spec.fixedUsername
    ? !currentUsername || fixedPresetUsernames.has(currentUsername)
      ? spec.fixedUsername
      : current.username
    : fixedPresetUsernames.has(currentUsername)
      ? ""
      : current.username;

  return {
    providerPreset: nextPreset,
    host: spec.defaultHost,
    port: spec.defaultPort,
    securityMode: spec.defaultSecurityMode,
    secure: spec.defaultSecurityMode === "tls",
    username: nextUsername,
  };
}
