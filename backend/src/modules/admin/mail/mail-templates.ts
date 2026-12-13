import type { MailSecurityMode } from './mail-provider-presets';
import { stripAsciiControlChars } from './mail-rfc-validation';

export type MailLocale = 'en' | 'zh';
export type MailTone = 'accent' | 'success' | 'warning' | 'danger';
export type MailAuthMethod = 'local' | 'oauth' | 'passkey' | 'recovery';
export type LoginAnomalyReason = 'new-ip' | 'new-device' | 'new-ip-and-device';

export type SecurityNotificationEvent =
  | 'login'
  | 'unusual-login'
  | 'passkey-added'
  | 'passkey-removed'
  | 'password-changed'
  | 'recovery-codes-generated'
  | 'recovery-code-used'
  | 'oauth-linked';

export type UserNotificationEvent =
  | 'email-verified'
  | 'profile-updated'
  | 'sessions-revoked'
  | 'custom';

export type MailFooterContent = {
  systemNotice: string;
  systemNoticeText: string;
  copyright: string;
  copyrightText: string;
  termsLabel: string;
  termsUrl: string;
  privacyLabel: string;
  privacyUrl: string;
};

export type RenderedMailMessage = {
  subject: string;
  text: string;
  html: string;
};

export type MailDetailRow = {
  label: string;
  value: string;
  badge?: {
    text: string;
    tone: MailTone;
  };
};

type MailCallout = {
  tone: MailTone;
  title: string;
  body: string;
};

type MailAction = {
  label: string;
  url: string;
  tone?: MailTone;
};

type MailCodeBlock = {
  label: string;
  code: string;
  expiresLabel: string;
  expiresValue: string;
};

type MailLayoutInput = {
  locale: MailLocale;
  siteName: string;
  preheader: string;
  categoryLabel: string;
  tone: MailTone;
  title: string;
  intro: string;
  codeBlock?: MailCodeBlock;
  detailsTitle?: string;
  details?: MailDetailRow[];
  callout?: MailCallout;
  action?: MailAction;
  notesTitle?: string;
  notes?: string[];
  footer: MailFooterContent;
};

const toneStyles: Record<
  MailTone,
  {
    bar: string;
    badgeBg: string;
    badgeBorder: string;
    badgeText: string;
    calloutBg: string;
    calloutBorder: string;
    calloutTitle: string;
    calloutBody: string;
    buttonBg: string;
  }
> = {
  accent: {
    bar: '#0062e6',
    badgeBg: '#eef5ff',
    badgeBorder: '#c7ddff',
    badgeText: '#004fc2',
    calloutBg: '#f1f6ff',
    calloutBorder: '#0062e6',
    calloutTitle: '#0042a3',
    calloutBody: '#1e3a5f',
    buttonBg: '#0062e6',
  },
  success: {
    bar: '#059669',
    badgeBg: '#ecfdf5',
    badgeBorder: '#a7f3d0',
    badgeText: '#047857',
    calloutBg: '#ecfdf5',
    calloutBorder: '#059669',
    calloutTitle: '#065f46',
    calloutBody: '#14532d',
    buttonBg: '#047857',
  },
  warning: {
    bar: '#d97706',
    badgeBg: '#fffbeb',
    badgeBorder: '#fde68a',
    badgeText: '#b45309',
    calloutBg: '#fffbeb',
    calloutBorder: '#d97706',
    calloutTitle: '#92400e',
    calloutBody: '#78350f',
    buttonBg: '#d97706',
  },
  danger: {
    bar: '#dc2626',
    badgeBg: '#fef2f2',
    badgeBorder: '#fecaca',
    badgeText: '#b91c1c',
    calloutBg: '#fef2f2',
    calloutBorder: '#dc2626',
    calloutTitle: '#991b1b',
    calloutBody: '#7f1d1d',
    buttonBg: '#dc2626',
  },
};

export function escapeMailHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export function sanitizeMailHeader(value: string): string {
  return stripAsciiControlChars(value).replace(/\s+/g, ' ').trim();
}

export function formatMailTimestamp(iso: string, locale: MailLocale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(date)} UTC`;
}

export function formatFriendlyDeviceLabel(
  rawValue: string | null | undefined,
  locale: MailLocale,
): string {
  const value = rawValue?.trim() ?? '';
  if (!value || /^unknown(\s+device)?$/i.test(value)) {
    return locale === 'zh' ? '未知设备' : 'Unknown device';
  }
  const looksLikeUserAgent =
    /mozilla\/|applewebkit\/|gecko\/|chrome\/|safari\/|firefox\/|edg\//i.test(
      value,
    );
  if (!looksLikeUserAgent) {
    return value.slice(0, 80);
  }
  const platform = detectDevicePlatform(value);
  const browser = detectDeviceBrowser(value);
  const label = [platform, browser].filter(Boolean).join(' · ');
  return label || (locale === 'zh' ? 'Web 浏览器' : 'Web browser');
}

export function formatNetworkLocationLabel(
  location: string | null | undefined,
  ipAddress: string | null | undefined,
  locale: MailLocale,
): string | null {
  const explicit = location?.trim();
  if (explicit) return explicit;
  const ip = ipAddress?.trim() ?? '';
  if (!ip || ip === 'unknown') return null;
  if (isLocalOrPrivateIp(ip)) {
    return locale === 'zh' ? '本地 / 内网环境' : 'Local / private network';
  }
  return null;
}

export function buildMailFooterContent(input: {
  siteName: string;
  baseUrl: string;
  locale: MailLocale;
  hasReplyTo?: boolean;
}): MailFooterContent {
  const normalizedBase =
    input.baseUrl.trim().replace(/\/$/, '') || 'http://localhost:13000';
  const year = new Date().getUTCFullYear();
  const safeSiteName = escapeMailHtml(input.siteName);
  const termsUrl = `${normalizedBase}/terms`;
  const privacyUrl = `${normalizedBase}/privacy`;

  if (input.locale === 'zh') {
    return {
      systemNotice: input.hasReplyTo
        ? ''
        : `这是一封来自 ${safeSiteName} 的系统通知邮件，请勿直接回复。`,
      systemNoticeText: input.hasReplyTo
        ? ''
        : `这是一封来自 ${input.siteName} 的系统通知邮件，请勿直接回复。`,
      copyright: `Copyright &copy; ${year} ${safeSiteName}. All rights reserved.`,
      copyrightText: `Copyright (c) ${year} ${input.siteName}. All rights reserved.`,
      termsLabel: '用户协议',
      termsUrl,
      privacyLabel: '隐私政策',
      privacyUrl,
    };
  }

  return {
    systemNotice: input.hasReplyTo
      ? ''
      : `This is an automated system email from ${safeSiteName}. Replies are not monitored.`,
    systemNoticeText: input.hasReplyTo
      ? ''
      : `This is an automated system email from ${input.siteName}. Replies are not monitored.`,
    copyright: `Copyright &copy; ${year} ${safeSiteName}. All rights reserved.`,
    copyrightText: `Copyright (c) ${year} ${input.siteName}. All rights reserved.`,
    termsLabel: 'User Agreement',
    termsUrl,
    privacyLabel: 'Privacy Policy',
    privacyUrl,
  };
}

export function renderSmtpTestMail(input: {
  siteName: string;
  recipientEmail: string;
  smtpHost: string;
  smtpPort?: number;
  securityMode?: MailSecurityMode;
  fromEmail: string;
  testedAt: string;
  isDraft?: boolean;
  locale: MailLocale;
  footer: MailFooterContent;
}): RenderedMailMessage {
  const formattedTime = formatMailTimestamp(input.testedAt, input.locale);
  const endpointLabel = input.smtpPort
    ? `${input.smtpHost}:${input.smtpPort}`
    : input.smtpHost;
  const securityLabel =
    input.securityMode === 'tls'
      ? input.locale === 'zh'
        ? '隐式 TLS (SMTPS)'
        : 'Implicit TLS (SMTPS)'
      : input.securityMode === 'none'
        ? input.locale === 'zh'
          ? '无加密（内网中继）'
          : 'None (internal relay)'
        : 'STARTTLS (TLSv1.2+)';
  if (input.locale === 'zh') {
    const title = input.isDraft ? '草稿邮件配置测试成功' : '邮件服务已就绪';
    const intro = input.isDraft
      ? `${input.siteName} 尚未保存的邮件草稿配置已通过连通性测试；保存后将应用于验证码与账号安全通知。`
      : `${input.siteName} 邮件发送配置已通过连通性测试，可正常投递验证码与账号安全通知。`;
    const details: MailDetailRow[] = [
      { label: '收件地址', value: input.recipientEmail },
      { label: '发件地址', value: input.fromEmail },
      { label: 'SMTP 服务器', value: endpointLabel },
      ...(input.securityMode
        ? [{ label: '传输加密', value: securityLabel }]
        : []),
      { label: '测试时间', value: formattedTime },
    ];
    return {
      subject: `${input.siteName} SMTP 连通性测试`,
      text: buildPlainText({
        title: `${input.siteName} - ${title}`,
        intro,
        details,
        footer: input.footer,
      }),
      html: renderMailLayout({
        locale: 'zh',
        siteName: input.siteName,
        preheader: `${input.siteName} SMTP 邮件服务测试成功。`,
        categoryLabel: '系统诊断',
        tone: 'success',
        title,
        intro,
        detailsTitle: '测试详情',
        details,
        callout: {
          tone: 'success',
          title: input.isDraft ? '草稿配置已通过测试' : '配置已验证',
          body: input.isDraft
            ? '本次测试基于未保存的草稿配置，如需生效请返回管理后台点击保存。'
            : '如果你在管理后台触发了此次测试，说明发信链路与认证凭据均正常工作，无需进一步操作。',
        },
        footer: input.footer,
      }),
    };
  }

  const title = input.isDraft
    ? 'Draft mail settings test succeeded'
    : 'Mail delivery is ready';
  const intro = input.isDraft
    ? `${input.siteName} draft SMTP settings delivered this test message. Save the settings in the admin console to apply them.`
    : `${input.siteName} mail delivery is configured and ready.`;
  const details: MailDetailRow[] = [
    { label: 'Recipient', value: input.recipientEmail },
    { label: 'Sender', value: input.fromEmail },
    { label: 'SMTP host', value: endpointLabel },
    ...(input.securityMode
      ? [{ label: 'Transport', value: securityLabel }]
      : []),
    { label: 'Tested at', value: formattedTime },
  ];
  return {
    subject: `${input.siteName} SMTP test`,
    text: buildPlainText({
      title: `${input.siteName} - ${title}`,
      intro,
      details,
      footer: input.footer,
    }),
    html: renderMailLayout({
      locale: 'en',
      siteName: input.siteName,
      preheader: `${input.siteName} mail delivery is configured and ready.`,
      categoryLabel: 'System check',
      tone: 'success',
      title,
      intro,
      detailsTitle: 'Delivery details',
      details,
      callout: {
        tone: 'success',
        title: input.isDraft ? 'Draft SMTP verified' : 'SMTP verified',
        body: input.isDraft
          ? 'This test used unsaved draft settings. Save your changes in the admin console to activate them.'
          : 'Transactional codes, sign-in alerts, and account notifications can now be delivered from this server.',
      },
      footer: input.footer,
    }),
  };
}

export function renderEmailVerificationMail(input: {
  siteName: string;
  email: string;
  code: string;
  expiresInMinutes: number;
  locale: MailLocale;
  ipAddress?: string;
  deviceName?: string;
  footer: MailFooterContent;
}): RenderedMailMessage {
  const details = buildOptionalRequestDetails(input, input.locale);

  if (input.locale === 'zh') {
    const expiresValue = `${input.expiresInMinutes} 分钟`;
    const intro = `请在验证页面输入以下一次性验证码，以确认 ${input.email} 归属于你的 ${input.siteName} 账号。`;
    const notes = [
      '请勿向任何人泄露此验证码，官方人员不会索要验证码。',
      '验证码仅限单次使用；重新发送后旧验证码将立即失效。',
      '如果不是你本人发起的验证，请直接忽略此邮件。',
    ];
    return {
      subject: `${input.siteName} 邮箱验证`,
      text: buildPlainText({
        title: `验证你的 ${input.siteName} 邮箱地址`,
        intro: `你的 ${input.siteName} 邮箱验证码是 ${input.code}。`,
        extraLines: [`该验证码 ${input.expiresInMinutes} 分钟内有效。`],
        details,
        notesTitle: '注意事项',
        notes,
        footer: input.footer,
      }),
      html: renderMailLayout({
        locale: 'zh',
        siteName: input.siteName,
        preheader: `你的 ${input.siteName} 邮箱验证码为 ${input.code}（${expiresValue}内有效）。`,
        categoryLabel: '邮箱验证',
        tone: 'accent',
        title: '验证你的邮箱地址',
        intro,
        codeBlock: {
          label: '一次性验证码',
          code: input.code,
          expiresLabel: '有效期',
          expiresValue,
        },
        detailsTitle: details.length ? '请求信息' : undefined,
        details: details.length ? details : undefined,
        notesTitle: '注意事项',
        notes,
        footer: input.footer,
      }),
    };
  }

  const expiresValue = `${input.expiresInMinutes} minutes`;
  const intro = `Enter the one-time verification code below to confirm ${input.email} on ${input.siteName}.`;
  const notes = [
    'Never share this code with anyone.',
    'This code can be used only once; requesting a new code invalidates the previous one.',
    'If you did not request email verification, you can safely ignore this email.',
  ];
  return {
    subject: `${input.siteName} email verification`,
    text: buildPlainText({
      title: `Verify your ${input.siteName} email address`,
      intro: `Your ${input.siteName} email verification code is ${input.code}.`,
      extraLines: [`This code is valid for ${input.expiresInMinutes} minutes.`],
      details,
      notesTitle: 'Security notes',
      notes,
      footer: input.footer,
    }),
    html: renderMailLayout({
      locale: 'en',
      siteName: input.siteName,
      preheader: `Your ${input.siteName} email verification code is ${input.code} (valid for ${expiresValue}).`,
      categoryLabel: 'Email verification',
      tone: 'accent',
      title: 'Verify your email address',
      intro,
      codeBlock: {
        label: 'One-time code',
        code: input.code,
        expiresLabel: 'Valid for',
        expiresValue,
      },
      detailsTitle: details.length ? 'Request context' : undefined,
      details: details.length ? details : undefined,
      notesTitle: 'Security notes',
      notes,
      footer: input.footer,
    }),
  };
}

export function renderPasswordResetMail(input: {
  siteName: string;
  code: string;
  expiresInMinutes: number;
  locale: MailLocale;
  ipAddress?: string;
  deviceName?: string;
  footer: MailFooterContent;
}): RenderedMailMessage {
  const details = buildOptionalRequestDetails(input, input.locale);

  if (input.locale === 'zh') {
    const expiresValue = `${input.expiresInMinutes} 分钟`;
    const intro = `我们收到了重置你 ${input.siteName} 账号密码的请求。请使用下方验证码设置新密码。`;
    const notes = [
      '请勿将验证码告诉任何人。',
      '验证码只能使用一次；重新发送后，旧验证码会失效。',
      '密码重置完成后，所有历史登录会话将被自动注销。',
      '如果不是你本人操作，请忽略这封邮件，你的原密码不会被更改。',
    ];
    return {
      subject: `${input.siteName} 密码重置请求`,
      text: buildPlainText({
        title: `${input.siteName} 密码重置`,
        intro: `你的 ${input.siteName} 密码重置验证码是 ${input.code}。`,
        extraLines: [`该验证码 ${input.expiresInMinutes} 分钟内有效。`],
        details,
        notesTitle: '注意事项',
        notes,
        footer: input.footer,
      }),
      html: renderMailLayout({
        locale: 'zh',
        siteName: input.siteName,
        preheader: `你的 ${input.siteName} 密码重置验证码为 ${input.code}（${expiresValue}内有效）。`,
        categoryLabel: '密码重置',
        tone: 'warning',
        title: '重置你的账号密码',
        intro,
        codeBlock: {
          label: '验证码',
          code: input.code,
          expiresLabel: '有效期',
          expiresValue,
        },
        detailsTitle: details.length ? '请求来源' : undefined,
        details: details.length ? details : undefined,
        notesTitle: '注意事项',
        notes,
        footer: input.footer,
      }),
    };
  }

  const expiresValue = `${input.expiresInMinutes} minutes`;
  const intro = `We received a request to reset the password for your ${input.siteName} account. Use the code below to set a new password.`;
  const notes = [
    'Do not share this code with anyone.',
    'This code can be used only once; requesting a new code invalidates the old one.',
    'Once reset, all previous sign-in sessions are automatically signed out.',
    'If you did not request this, you can ignore this email and your password will remain unchanged.',
  ];
  return {
    subject: `${input.siteName} password reset request`,
    text: buildPlainText({
      title: `${input.siteName} password reset`,
      intro: `Your ${input.siteName} password reset code is ${input.code}.`,
      extraLines: [`This code is valid for ${input.expiresInMinutes} minutes.`],
      details,
      notesTitle: 'Security notes',
      notes,
      footer: input.footer,
    }),
    html: renderMailLayout({
      locale: 'en',
      siteName: input.siteName,
      preheader: `Your ${input.siteName} password reset code is ${input.code} (valid for ${expiresValue}).`,
      categoryLabel: 'Password reset',
      tone: 'warning',
      title: 'Reset your password',
      intro,
      codeBlock: {
        label: 'Verification code',
        code: input.code,
        expiresLabel: 'Valid for',
        expiresValue,
      },
      detailsTitle: details.length ? 'Request context' : undefined,
      details: details.length ? details : undefined,
      notesTitle: 'Security notes',
      notes,
      footer: input.footer,
    }),
  };
}

export function renderLoginVerificationMail(input: {
  siteName: string;
  code: string;
  expiresInMinutes: number;
  locale: MailLocale;
  occurredAt: string;
  deviceName?: string;
  ipAddress?: string;
  location?: string;
  reason?: 'unusual-location' | 'new-device' | 'step-up';
  securityUrl: string;
  footer: MailFooterContent;
}): RenderedMailMessage {
  const formattedTime = formatMailTimestamp(input.occurredAt, input.locale);
  const friendlyDevice = formatFriendlyDeviceLabel(
    input.deviceName,
    input.locale,
  );
  const locationLabel = formatNetworkLocationLabel(
    input.location,
    input.ipAddress,
    input.locale,
  );
  const isRisky =
    input.reason === 'unusual-location' || input.reason === 'new-device';

  if (input.locale === 'zh') {
    const expiresValue = `${input.expiresInMinutes} 分钟`;
    const reasonLabel =
      input.reason === 'unusual-location'
        ? '异地 / 新网络登录校验'
        : input.reason === 'new-device'
          ? '新设备登录校验'
          : '登录安全验证';
    const title = isRisky ? '请确认异地或新设备登录' : '登录安全验证';
    const intro = isRisky
      ? `系统检测到来自新网络或新设备的 ${input.siteName} 登录尝试。如确为你本人操作，请输入以下一次性验证码继续。`
      : `请使用以下一次性验证码完成你的 ${input.siteName} 账号安全登录校验。`;
    const details: MailDetailRow[] = [
      {
        label: '触发原因',
        value: reasonLabel,
        badge: isRisky ? { text: '安全提醒', tone: 'warning' } : undefined,
      },
      { label: '设备', value: friendlyDevice },
      ...(input.ipAddress
        ? [{ label: 'IP 地址', value: input.ipAddress }]
        : []),
      ...(locationLabel
        ? [{ label: '网络 / 位置', value: locationLabel }]
        : []),
      { label: '时间', value: formattedTime },
    ];
    return {
      subject: `${input.siteName} ${title}`,
      text: buildPlainText({
        title: `${input.siteName} - ${title}`,
        intro: `${intro}\n验证码：${input.code}（${expiresValue}内有效）`,
        details,
        notesTitle: '安全提示',
        notes: [
          '请核对上方设备与 IP 地址，确认无误后再输入验证码。',
          '如果不是你本人发起的登录，请切勿泄露验证码，并立即修改账号密码。',
        ],
        action: { label: '前往安全设置', url: input.securityUrl },
        footer: input.footer,
      }),
      html: renderMailLayout({
        locale: 'zh',
        siteName: input.siteName,
        preheader: `${reasonLabel}验证码：${input.code}（${expiresValue}内有效）。`,
        categoryLabel: isRisky ? '异地安全验证' : '登录验证',
        tone: isRisky ? 'warning' : 'accent',
        title,
        intro,
        codeBlock: {
          label: '登录安全验证码',
          code: input.code,
          expiresLabel: '有效期',
          expiresValue,
        },
        detailsTitle: '登录请求详情',
        details,
        callout: {
          tone: isRisky ? 'warning' : 'accent',
          title: '非本人操作？',
          body: '请勿将此验证码提供给任何人，并立即检查你的账号密码与已绑定的认证方式。',
        },
        action: {
          label: '检查账号安全设置',
          url: input.securityUrl,
          tone: isRisky ? 'warning' : 'accent',
        },
        footer: input.footer,
      }),
    };
  }

  const expiresValue = `${input.expiresInMinutes} minutes`;
  const reasonLabel =
    input.reason === 'unusual-location'
      ? 'Unusual network sign-in check'
      : input.reason === 'new-device'
        ? 'New device sign-in check'
        : 'Sign-in security verification';
  const title = isRisky
    ? 'Verify sign-in from a new device or network'
    : 'Sign-in verification code';
  const intro = isRisky
    ? `We detected a sign-in attempt on ${input.siteName} from an unrecognized device or network. Enter the one-time code below if this was you.`
    : `Use the one-time verification code below to complete signing in to ${input.siteName}.`;
  const details: MailDetailRow[] = [
    {
      label: 'Trigger',
      value: reasonLabel,
      badge: isRisky ? { text: 'Attention', tone: 'warning' } : undefined,
    },
    { label: 'Device', value: friendlyDevice },
    ...(input.ipAddress
      ? [{ label: 'IP address', value: input.ipAddress }]
      : []),
    ...(locationLabel
      ? [{ label: 'Network / location', value: locationLabel }]
      : []),
    { label: 'Time', value: formattedTime },
  ];
  return {
    subject: `${input.siteName}: ${title}`,
    text: buildPlainText({
      title: `${input.siteName} - ${title}`,
      intro: `${intro}\nVerification code: ${input.code} (valid for ${expiresValue})`,
      details,
      notesTitle: 'Security notes',
      notes: [
        'Verify that the device and IP address above match your current session before entering the code.',
        'If this was not you, do not share this code and change your password immediately.',
      ],
      action: { label: 'Review security settings', url: input.securityUrl },
      footer: input.footer,
    }),
    html: renderMailLayout({
      locale: 'en',
      siteName: input.siteName,
      preheader: `Your ${input.siteName} sign-in code is ${input.code} (valid for ${expiresValue}).`,
      categoryLabel: isRisky ? 'Security check' : 'Sign-in verification',
      tone: isRisky ? 'warning' : 'accent',
      title,
      intro,
      codeBlock: {
        label: 'Sign-in verification code',
        code: input.code,
        expiresLabel: 'Valid for',
        expiresValue,
      },
      detailsTitle: 'Sign-in request details',
      details,
      callout: {
        tone: isRisky ? 'warning' : 'accent',
        title: 'Did not try to sign in?',
        body: 'Do not share this code. Someone may have your credentials—update your password and review linked authenticators right away.',
      },
      action: {
        label: 'Review security settings',
        url: input.securityUrl,
        tone: isRisky ? 'warning' : 'accent',
      },
      footer: input.footer,
    }),
  };
}

export function renderSecurityVerificationMail(input: {
  siteName: string;
  purpose: string;
  code: string;
  expiresInMinutes: number;
  locale: MailLocale;
  occurredAt: string;
  deviceName?: string;
  ipAddress?: string;
  footer: MailFooterContent;
}): RenderedMailMessage {
  const formattedTime = formatMailTimestamp(input.occurredAt, input.locale);
  const friendlyDevice = formatFriendlyDeviceLabel(
    input.deviceName,
    input.locale,
  );

  if (input.locale === 'zh') {
    const expiresValue = `${input.expiresInMinutes} 分钟`;
    const details: MailDetailRow[] = [
      { label: '验证操作', value: input.purpose },
      { label: '设备', value: friendlyDevice },
      ...(input.ipAddress
        ? [{ label: 'IP 地址', value: input.ipAddress }]
        : []),
      { label: '时间', value: formattedTime },
    ];
    return {
      subject: `${input.siteName} 安全操作验证`,
      text: buildPlainText({
        title: `${input.siteName} 安全操作验证`,
        intro: `你正在执行敏感安全操作（${input.purpose}）。一次性验证码为 ${input.code}，${expiresValue}内有效。`,
        details,
        notesTitle: '注意事项',
        notes: [
          '仅在确认本次操作由你本人发起时输入此验证码。',
          '若非本人操作，请立即忽略并修改账号密码。',
        ],
        footer: input.footer,
      }),
      html: renderMailLayout({
        locale: 'zh',
        siteName: input.siteName,
        preheader: `安全操作验证码：${input.code}（${input.purpose}）。`,
        categoryLabel: '安全验证',
        tone: 'warning',
        title: '确认敏感安全操作',
        intro: `你正在 ${input.siteName} 上执行敏感操作，请输入下方一次性验证码以完成身份复核。`,
        codeBlock: {
          label: '安全验证码',
          code: input.code,
          expiresLabel: '有效期',
          expiresValue,
        },
        detailsTitle: '操作详情',
        details,
        notesTitle: '注意事项',
        notes: [
          '验证码仅限本次操作单次有效，请勿向他人泄露。',
          '如果不是你本人发起，请立即检查账号安全并重置密码。',
        ],
        footer: input.footer,
      }),
    };
  }

  const expiresValue = `${input.expiresInMinutes} minutes`;
  const details: MailDetailRow[] = [
    { label: 'Action', value: input.purpose },
    { label: 'Device', value: friendlyDevice },
    ...(input.ipAddress
      ? [{ label: 'IP address', value: input.ipAddress }]
      : []),
    { label: 'Time', value: formattedTime },
  ];
  return {
    subject: `${input.siteName} security verification`,
    text: buildPlainText({
      title: `${input.siteName} security verification`,
      intro: `Use code ${input.code} (valid for ${expiresValue}) to verify this sensitive action: ${input.purpose}.`,
      details,
      notesTitle: 'Security notes',
      notes: [
        'Only enter this code if you initiated the action listed above.',
        'If this was not you, ignore this code and update your password immediately.',
      ],
      footer: input.footer,
    }),
    html: renderMailLayout({
      locale: 'en',
      siteName: input.siteName,
      preheader: `Security verification code ${input.code} for ${input.purpose}.`,
      categoryLabel: 'Security verification',
      tone: 'warning',
      title: 'Confirm sensitive security action',
      intro: `Enter the one-time verification code below to confirm your identity on ${input.siteName}.`,
      codeBlock: {
        label: 'Security code',
        code: input.code,
        expiresLabel: 'Valid for',
        expiresValue,
      },
      detailsTitle: 'Action details',
      details,
      notesTitle: 'Security notes',
      notes: [
        'This code can be used only once for the requested action.',
        'If you did not initiate this action, review your account security immediately.',
      ],
      footer: input.footer,
    }),
  };
}

export function renderShareAccessCodeMail(input: {
  siteName: string;
  shareTitle: string;
  code: string;
  expiresAt: string;
  locale: MailLocale;
  footer: MailFooterContent;
}): RenderedMailMessage {
  const safeTitle = sanitizeMailHeader(input.shareTitle) || input.siteName;
  const formattedExpiresAt = formatMailTimestamp(input.expiresAt, input.locale);

  if (input.locale === 'zh') {
    const details: MailDetailRow[] = [
      { label: '分享资源', value: safeTitle },
      { label: '失效时间', value: formattedExpiresAt },
    ];
    return {
      subject: `${input.siteName} 分享验证码：${safeTitle}`,
      text: buildPlainText({
        title: `${input.siteName} 分享访问验证`,
        intro: `你的 ${input.siteName} 分享访问验证码是 ${input.code}。`,
        extraLines: [
          `分享内容：${safeTitle}`,
          `有效期至 ${formattedExpiresAt}。`,
        ],
        notesTitle: '提示',
        notes: [
          '请仅在访问受保护外链页面时输入此验证码。',
          '如果这不是你本人请求的访问，可以忽略此邮件。',
        ],
        footer: input.footer,
      }),
      html: renderMailLayout({
        locale: 'zh',
        siteName: input.siteName,
        preheader: `你的 ${input.siteName} 分享访问验证码为 ${input.code}。`,
        categoryLabel: '外链访问',
        tone: 'accent',
        title: '分享访问验证码',
        intro: `你的 ${input.siteName} 分享访问验证码为：`,
        codeBlock: {
          label: '访客验证码',
          code: input.code,
          expiresLabel: '有效期至',
          expiresValue: formattedExpiresAt,
        },
        detailsTitle: '分享详情',
        details,
        notesTitle: '安全提示',
        notes: [
          '验证码仅用于验证当前外链访客身份，请勿转发给无关人员。',
          '如果不是你本人发起的访问请求，请忽略此邮件。',
        ],
        footer: input.footer,
      }),
    };
  }

  const details: MailDetailRow[] = [
    { label: 'Shared item', value: safeTitle },
    { label: 'Expires at', value: formattedExpiresAt },
  ];
  return {
    subject: `Your ${input.siteName} access code for ${safeTitle}`,
    text: buildPlainText({
      title: `${input.siteName} shared link verification`,
      intro: `Your ${input.siteName} access code is ${input.code}.`,
      extraLines: [
        `Shared item: ${safeTitle}`,
        `It expires at ${formattedExpiresAt}.`,
      ],
      notesTitle: 'Notes',
      notes: [
        'Enter this code on the shared link page to verify your visitor session.',
        'If you did not request access, you can ignore this email.',
      ],
      footer: input.footer,
    }),
    html: renderMailLayout({
      locale: 'en',
      siteName: input.siteName,
      preheader: `Your ${input.siteName} access code for ${safeTitle} is ${input.code}.`,
      categoryLabel: 'Shared link',
      tone: 'accent',
      title: 'Shared access code',
      intro: `Your ${input.siteName} access code is:`,
      codeBlock: {
        label: 'Visitor access code',
        code: input.code,
        expiresLabel: 'Expires at',
        expiresValue: formattedExpiresAt,
      },
      detailsTitle: 'Share details',
      details,
      notesTitle: 'Security notes',
      notes: [
        'Use this one-time code to unlock the shared resource listed above.',
        'If you did not request access, you can safely ignore this message.',
      ],
      footer: input.footer,
    }),
  };
}

export function renderRegistrationWelcomeMail(input: {
  siteName: string;
  displayName: string;
  email: string;
  registeredAt: string;
  locale: MailLocale;
  workspaceUrl: string;
  securityUrl: string;
  requiresEmailVerification?: boolean;
  footer: MailFooterContent;
}): RenderedMailMessage {
  const formattedTime = formatMailTimestamp(input.registeredAt, input.locale);
  const greetingName = input.displayName.trim() || input.email;

  if (input.locale === 'zh') {
    const details: MailDetailRow[] = [
      { label: '用户名', value: greetingName },
      { label: '注册邮箱', value: input.email },
      { label: '注册时间', value: formattedTime },
    ];
    const notes = [
      ...(input.requiresEmailVerification
        ? ['建议尽快完成邮箱验证，以便启用密码找回与关键安全通知。']
        : []),
      '前往「个人设置 → 账号安全」可添加 Passkey 通行密钥并备份一次性恢复码。',
      `安全设置快捷入口：${input.securityUrl}`,
    ];
    return {
      subject: `欢迎加入 ${input.siteName}`,
      text: buildPlainText({
        title: `欢迎加入 ${input.siteName}，${greetingName}`,
        intro: `你的 ${input.siteName} 账号已成功创建，现在可以开始安全地管理、预览与分享工作区文件。`,
        details,
        notesTitle: '快速开始与安全建议',
        notes,
        action: { label: '进入工作区', url: input.workspaceUrl },
        footer: input.footer,
      }),
      html: renderMailLayout({
        locale: 'zh',
        siteName: input.siteName,
        preheader: `欢迎加入 ${input.siteName}，你的工作区账号已准备就绪。`,
        categoryLabel: '欢迎注册',
        tone: 'success',
        title: `欢迎加入 ${input.siteName}`,
        intro: `${greetingName}，你好！你的账号已成功注册并激活，现在可以直接进入工作区使用文件存储与协作能力。`,
        detailsTitle: '账号信息',
        details,
        callout: {
          tone: 'accent',
          title: '建议完成账号安全加固',
          body: input.requiresEmailVerification
            ? '请先验证你的邮箱地址，并前往安全设置添加 Passkey 或下载恢复码，进一步保护账号安全。'
            : '建议前往安全设置添加 Passkey 通行密钥并妥善保存恢复码，进一步保护账号安全。',
        },
        action: {
          label: '打开工作区',
          url: input.workspaceUrl,
          tone: 'accent',
        },
        notesTitle: '下一步建议',
        notes: [
          '使用强密码，避免与其他服务重复使用相同口令。',
          '开启 Passkey 后可实现免密快速登录与高危操作身份确认。',
        ],
        footer: input.footer,
      }),
    };
  }

  const details: MailDetailRow[] = [
    { label: 'Name', value: greetingName },
    { label: 'Account email', value: input.email },
    { label: 'Created at', value: formattedTime },
  ];
  const notes = [
    ...(input.requiresEmailVerification
      ? [
          'Verify your email address soon to enable password recovery and security alerts.',
        ]
      : []),
    'Visit Settings → Security to add a Passkey and save one-time recovery codes.',
    `Security settings: ${input.securityUrl}`,
  ];
  return {
    subject: `Welcome to ${input.siteName}`,
    text: buildPlainText({
      title: `Welcome to ${input.siteName}, ${greetingName}`,
      intro: `Your ${input.siteName} account is ready. You can now securely upload, preview, and share files in your workspace.`,
      details,
      notesTitle: 'Getting started & security tips',
      notes,
      action: { label: 'Open workspace', url: input.workspaceUrl },
      footer: input.footer,
    }),
    html: renderMailLayout({
      locale: 'en',
      siteName: input.siteName,
      preheader: `Welcome to ${input.siteName} — your account is ready.`,
      categoryLabel: 'Welcome',
      tone: 'success',
      title: `Welcome to ${input.siteName}`,
      intro: `Hi ${greetingName}, your account has been created. You can now open your workspace to organize, preview, and share files.`,
      detailsTitle: 'Account summary',
      details,
      callout: {
        tone: 'accent',
        title: 'Recommended security setup',
        body: input.requiresEmailVerification
          ? 'Verify your email address first, then enroll a Passkey and store recovery codes in Settings → Security.'
          : 'Enroll a Passkey and save your one-time recovery codes in Settings → Security to protect your account.',
      },
      action: {
        label: 'Open workspace',
        url: input.workspaceUrl,
        tone: 'accent',
      },
      notesTitle: 'Quick tips',
      notes: [
        'Use a unique password that you do not reuse on other services.',
        'Passkeys provide phishing-resistant sign-in and fast security confirmation.',
      ],
      footer: input.footer,
    }),
  };
}

export function renderSecurityNotificationMail(input: {
  siteName: string;
  event: SecurityNotificationEvent;
  locale: MailLocale;
  occurredAt: string;
  deviceName: string;
  ipAddress: string;
  accountEmail?: string;
  authMethod?: MailAuthMethod;
  location?: string;
  anomalyReason?: LoginAnomalyReason;
  previousIpAddress?: string;
  previousDeviceName?: string;
  providerName?: string;
  remainingRecoveryCodes?: number;
  securityUrl: string;
  footer: MailFooterContent;
}): RenderedMailMessage {
  const formattedTime = formatMailTimestamp(input.occurredAt, input.locale);
  const friendlyDevice = formatFriendlyDeviceLabel(
    input.deviceName,
    input.locale,
  );
  const locationLabel = formatNetworkLocationLabel(
    input.location,
    input.ipAddress,
    input.locale,
  );
  const methodLabel = formatAuthMethodLabel(input.authMethod, input.locale);
  const meta = resolveSecurityEventSpec(input);

  const details: MailDetailRow[] = [];
  if (input.accountEmail) {
    details.push({
      label: input.locale === 'zh' ? '账号' : 'Account',
      value: input.accountEmail,
    });
  }
  if (methodLabel) {
    details.push({
      label: input.locale === 'zh' ? '认证方式' : 'Method',
      value: methodLabel,
    });
  }
  if (input.providerName) {
    details.push({
      label: input.locale === 'zh' ? 'OAuth 服务商' : 'OAuth provider',
      value: input.providerName,
    });
  }
  details.push({
    label: input.locale === 'zh' ? '设备' : 'Device',
    value: friendlyDevice,
    badge:
      input.event === 'unusual-login' &&
      (input.anomalyReason === 'new-device' ||
        input.anomalyReason === 'new-ip-and-device')
        ? {
            text: input.locale === 'zh' ? '新设备' : 'New device',
            tone: 'warning',
          }
        : undefined,
  });
  details.push({
    label: input.locale === 'zh' ? 'IP 地址' : 'IP address',
    value: input.ipAddress,
    badge:
      input.event === 'unusual-login' &&
      (input.anomalyReason === 'new-ip' ||
        input.anomalyReason === 'new-ip-and-device')
        ? {
            text: input.locale === 'zh' ? '异地 / 新网络' : 'New IP',
            tone: 'warning',
          }
        : undefined,
  });
  if (locationLabel) {
    details.push({
      label: input.locale === 'zh' ? '网络 / 位置' : 'Network / location',
      value: locationLabel,
    });
  }
  if (
    input.event === 'unusual-login' &&
    input.previousIpAddress &&
    input.previousIpAddress !== input.ipAddress
  ) {
    details.push({
      label: input.locale === 'zh' ? '上次登录 IP' : 'Previous IP',
      value: input.previousIpAddress,
    });
  }
  if (
    input.event === 'unusual-login' &&
    input.previousDeviceName &&
    formatFriendlyDeviceLabel(input.previousDeviceName, input.locale) !==
      friendlyDevice
  ) {
    details.push({
      label: input.locale === 'zh' ? '上次登录设备' : 'Previous device',
      value: formatFriendlyDeviceLabel(input.previousDeviceName, input.locale),
    });
  }
  if (
    input.event === 'recovery-code-used' &&
    typeof input.remainingRecoveryCodes === 'number'
  ) {
    details.push({
      label: input.locale === 'zh' ? '剩余恢复码' : 'Remaining codes',
      value:
        input.locale === 'zh'
          ? `${input.remainingRecoveryCodes} 个`
          : `${input.remainingRecoveryCodes} left`,
    });
  }
  details.push({
    label: input.locale === 'zh' ? '时间' : 'Time',
    value: formattedTime,
  });

  return {
    subject: `${input.siteName}: ${meta.title}`,
    text: buildPlainText({
      title: meta.title,
      intro: meta.intro,
      details,
      extraLines: [meta.callout.body],
      action: { label: meta.actionLabel, url: input.securityUrl },
      footer: input.footer,
    }),
    html: renderMailLayout({
      locale: input.locale,
      siteName: input.siteName,
      preheader: `${meta.title} · ${friendlyDevice} (${input.ipAddress})`,
      categoryLabel: meta.categoryLabel,
      tone: meta.tone,
      title: meta.title,
      intro: meta.intro,
      detailsTitle: input.locale === 'zh' ? '活动详情' : 'Activity details',
      details,
      callout: meta.callout,
      action: {
        label: meta.actionLabel,
        url: input.securityUrl,
        tone:
          meta.tone === 'danger'
            ? 'danger'
            : meta.tone === 'warning'
              ? 'warning'
              : 'accent',
      },
      footer: input.footer,
    }),
  };
}

export function renderUserEventMail(input: {
  siteName: string;
  event: UserNotificationEvent;
  locale: MailLocale;
  occurredAt: string;
  accountEmail?: string;
  customTitle?: string;
  customSummary?: string;
  customCategory?: string;
  customTone?: MailTone;
  details?: MailDetailRow[];
  actionLabel?: string;
  actionUrl?: string;
  securityUrl: string;
  footer: MailFooterContent;
}): RenderedMailMessage {
  const formattedTime = formatMailTimestamp(input.occurredAt, input.locale);
  const spec = resolveUserEventSpec(input);
  const details: MailDetailRow[] = [
    ...(input.accountEmail
      ? [
          {
            label: input.locale === 'zh' ? '账号' : 'Account',
            value: input.accountEmail,
          },
        ]
      : []),
    ...(input.details ?? []),
    {
      label: input.locale === 'zh' ? '时间' : 'Time',
      value: formattedTime,
    },
  ];
  const actionUrl = input.actionUrl || input.securityUrl;
  const actionLabel = input.actionLabel || spec.actionLabel;

  return {
    subject: `${input.siteName}: ${spec.title}`,
    text: buildPlainText({
      title: spec.title,
      intro: spec.intro,
      details,
      extraLines: spec.callout ? [spec.callout.body] : [],
      action: actionUrl ? { label: actionLabel, url: actionUrl } : undefined,
      footer: input.footer,
    }),
    html: renderMailLayout({
      locale: input.locale,
      siteName: input.siteName,
      preheader: `${spec.title} — ${input.siteName}`,
      categoryLabel: spec.categoryLabel,
      tone: spec.tone,
      title: spec.title,
      intro: spec.intro,
      detailsTitle: input.locale === 'zh' ? '事件信息' : 'Event details',
      details,
      callout: spec.callout,
      action: actionUrl
        ? {
            label: actionLabel,
            url: actionUrl,
            tone: spec.tone === 'danger' ? 'danger' : 'accent',
          }
        : undefined,
      footer: input.footer,
    }),
  };
}

function resolveSecurityEventSpec(input: {
  siteName: string;
  event: SecurityNotificationEvent;
  locale: MailLocale;
  anomalyReason?: LoginAnomalyReason;
}): {
  categoryLabel: string;
  tone: MailTone;
  title: string;
  intro: string;
  callout: MailCallout;
  actionLabel: string;
} {
  if (input.locale === 'zh') {
    switch (input.event) {
      case 'unusual-login': {
        const reasonCopy =
          input.anomalyReason === 'new-ip-and-device'
            ? '我们检测到你的账号刚刚在新的设备与新的网络 IP 上完成了登录。'
            : input.anomalyReason === 'new-device'
              ? '我们检测到你的账号刚刚在之前未曾使用的新设备上完成了登录。'
              : '我们检测到你的账号刚刚在异地或新的网络 IP 地址上完成了登录。';
        return {
          categoryLabel: '异地登录预警',
          tone: 'warning',
          title: '检测到异地或新设备登录',
          intro: reasonCopy,
          callout: {
            tone: 'warning',
            title: '请确认是否为本人操作',
            body: '如果这不是你本人的登录，请立即修改密码、检查并移除未知的 Passkey 或 OAuth 绑定。',
          },
          actionLabel: '立即检查账号安全',
        };
      }
      case 'login':
        return {
          categoryLabel: '登录通知',
          tone: 'accent',
          title: '账号刚刚完成登录',
          intro: `你的 ${input.siteName} 账号刚刚成功登录。以下是本次登录的设备与网络记录。`,
          callout: {
            tone: 'accent',
            title: '安全提醒',
            body: '如果这不是你的操作，请立即检查账号安全设置并撤销未知认证方式。',
          },
          actionLabel: '管理安全设置',
        };
      case 'passkey-added':
        return {
          categoryLabel: '通行密钥',
          tone: 'success',
          title: '账号添加了新的 Passkey',
          intro: `你的 ${input.siteName} 账号刚刚绑定了一个新的 Passkey 通行密钥，现可用于免密登录与敏感操作校验。`,
          callout: {
            tone: 'warning',
            title: '如非本人添加',
            body: '如果你未曾添加此 Passkey，请立即前往安全设置将其删除并修改密码。',
          },
          actionLabel: '查看已绑定 Passkey',
        };
      case 'passkey-removed':
        return {
          categoryLabel: '安全告警',
          tone: 'danger',
          title: '账号移除了 Passkey',
          intro: `你的 ${input.siteName} 账号刚刚移除了一个 Passkey 通行密钥。`,
          callout: {
            tone: 'danger',
            title: '高危安全变更提醒',
            body: '如果不是你本人操作，说明账号可能存在未授权访问风险，请立即重置密码并核查认证方式。',
          },
          actionLabel: '立即检查安全设置',
        };
      case 'password-changed':
        return {
          categoryLabel: '安全告警',
          tone: 'warning',
          title: '账号密码已被重置',
          intro: `你的 ${input.siteName} 账号密码刚刚完成更改，原有登录会话已全部自动失效。`,
          callout: {
            tone: 'danger',
            title: '如果不是你本人操作',
            body: '请立即通过密码找回重新设置密码，并检查账号下的 Passkey 与外链分享状态。',
          },
          actionLabel: '查看账号安全',
        };
      case 'recovery-codes-generated':
        return {
          categoryLabel: '恢复码更新',
          tone: 'warning',
          title: '账号重新生成了恢复码',
          intro: `你的 ${input.siteName} 账号刚刚生成了一组新的一次性恢复码，之前生成的所有旧恢复码已立即失效。`,
          callout: {
            tone: 'warning',
            title: '请妥善离线保管',
            body: '恢复码仅在生成时展示一次。如果不是你本人操作，请立即重置密码并撤销未知认证方式。',
          },
          actionLabel: '管理安全设置',
        };
      case 'recovery-code-used':
        return {
          categoryLabel: '安全告警',
          tone: 'danger',
          title: '账号使用了一次性恢复码',
          intro: `你的 ${input.siteName} 账号刚刚使用一次性恢复码通过了安全身份核验，该恢复码已作废。`,
          callout: {
            tone: 'danger',
            title: '请确认此次验证',
            body: '如果剩余恢复码较少，建议重新生成备份；若非本人操作，请立即修改密码并审查账号安全。',
          },
          actionLabel: '检查恢复码与安全设置',
        };
      case 'oauth-linked':
        return {
          categoryLabel: '第三方绑定',
          tone: 'accent',
          title: '账号关联了第三方 OAuth 登录',
          intro: `你的 ${input.siteName} 账号刚刚通过已验证邮箱自动关联了第三方 OAuth 登录方式。`,
          callout: {
            tone: 'warning',
            title: '请核对绑定来源',
            body: '如果不是你本人授权此登录关联，请立即联系管理员并检查账号登录方式与密码。',
          },
          actionLabel: '查看登录方式',
        };
    }
  }

  switch (input.event) {
    case 'unusual-login': {
      const reasonCopy =
        input.anomalyReason === 'new-ip-and-device'
          ? 'Your account just signed in from both a new device and a new network IP address.'
          : input.anomalyReason === 'new-device'
            ? 'Your account just signed in from a device we have not seen before.'
            : 'Your account just signed in from a new network or location.';
      return {
        categoryLabel: 'Unusual sign-in',
        tone: 'warning',
        title: 'Sign-in from a new device or location',
        intro: reasonCopy,
        callout: {
          tone: 'warning',
          title: 'Was this you?',
          body: 'If you do not recognize this activity, reset your password immediately and review your Passkeys and linked sign-in methods.',
        },
        actionLabel: 'Review security settings',
      };
    }
    case 'login':
      return {
        categoryLabel: 'Sign-in alert',
        tone: 'accent',
        title: 'A sign-in just completed',
        intro: `Your ${input.siteName} account was just signed in. Review the session details below.`,
        callout: {
          tone: 'accent',
          title: 'Keep your account safe',
          body: 'If this was not you, review account security and remove unknown authentication methods immediately.',
        },
        actionLabel: 'Manage security settings',
      };
    case 'passkey-added':
      return {
        categoryLabel: 'Passkey',
        tone: 'success',
        title: 'A new Passkey was added',
        intro: `A new Passkey was registered on your ${input.siteName} account and can now be used for sign-in and security verification.`,
        callout: {
          tone: 'warning',
          title: 'Do not recognize this Passkey?',
          body: 'Remove the unrecognized Passkey immediately and change your account password.',
        },
        actionLabel: 'Manage Passkeys',
      };
    case 'passkey-removed':
      return {
        categoryLabel: 'Security alert',
        tone: 'danger',
        title: 'A Passkey was removed',
        intro: `A Passkey was just removed from your ${input.siteName} account.`,
        callout: {
          tone: 'danger',
          title: 'Critical security change',
          body: 'If this was not you, your account may be compromised—change your password and inspect your authentication methods right away.',
        },
        actionLabel: 'Review security settings',
      };
    case 'password-changed':
      return {
        categoryLabel: 'Security alert',
        tone: 'warning',
        title: 'Your account password was changed',
        intro: `Your ${input.siteName} password was just updated, and all previous sign-in sessions have been signed out automatically.`,
        callout: {
          tone: 'danger',
          title: 'Did not make this change?',
          body: 'Reset your password immediately and review your Passkeys and active shared links.',
        },
        actionLabel: 'Review security settings',
      };
    case 'recovery-codes-generated':
      return {
        categoryLabel: 'Recovery codes',
        tone: 'warning',
        title: 'New recovery codes were generated',
        intro: `A fresh set of one-time recovery codes was generated for your ${input.siteName} account. All previous recovery codes are now invalid.`,
        callout: {
          tone: 'warning',
          title: 'Store offline safely',
          body: 'If you did not generate these recovery codes, update your password and audit your sign-in methods immediately.',
        },
        actionLabel: 'Manage security settings',
      };
    case 'recovery-code-used':
      return {
        categoryLabel: 'Security alert',
        tone: 'danger',
        title: 'A recovery code was used',
        intro: `A one-time recovery code was just consumed to verify sensitive access on your ${input.siteName} account.`,
        callout: {
          tone: 'danger',
          title: 'Confirm this verification',
          body: 'Regenerate your recovery codes if running low. If this was not you, reset your password immediately.',
        },
        actionLabel: 'Review security settings',
      };
    case 'oauth-linked':
      return {
        categoryLabel: 'Account link',
        tone: 'accent',
        title: 'An OAuth sign-in provider was linked',
        intro: `A third-party OAuth identity was linked to your ${input.siteName} account via verified email matching.`,
        callout: {
          tone: 'warning',
          title: 'Verify this link',
          body: 'If you did not authorize linking this provider, contact your administrator and secure your account immediately.',
        },
        actionLabel: 'Review sign-in methods',
      };
  }
}

function resolveUserEventSpec(input: {
  siteName: string;
  event: UserNotificationEvent;
  locale: MailLocale;
  customTitle?: string;
  customSummary?: string;
  customCategory?: string;
  customTone?: MailTone;
}): {
  categoryLabel: string;
  tone: MailTone;
  title: string;
  intro: string;
  callout?: MailCallout;
  actionLabel: string;
} {
  if (input.locale === 'zh') {
    switch (input.event) {
      case 'email-verified':
        return {
          categoryLabel: '账号事件',
          tone: 'success',
          title: '邮箱地址已完成验证',
          intro: `你的 ${input.siteName} 账号邮箱已成功通过验证，密码找回、登录预警与安全事件通知均已生效。`,
          callout: {
            tone: 'success',
            title: '已激活完整通知保护',
            body: '后续登录异常或关键安全设置变更时，系统会第一时间发送邮件提醒你。',
          },
          actionLabel: '前往个人设置',
        };
      case 'profile-updated':
        return {
          categoryLabel: '账号变更',
          tone: 'accent',
          title: '账号资料已更新',
          intro: `你的 ${input.siteName} 账号基本资料刚刚发生了变更。`,
          callout: {
            tone: 'accent',
            title: '非本人修改？',
            body: '如果这不是你的操作，请尽快前往安全设置检查账号状态。',
          },
          actionLabel: '查看个人设置',
        };
      case 'sessions-revoked':
        return {
          categoryLabel: '会话安全',
          tone: 'warning',
          title: '所有活跃会话已下线',
          intro: `你的 ${input.siteName} 账号所有登录会话均已被撤销，其他设备需要重新登录才能访问工作区。`,
          callout: {
            tone: 'warning',
            title: '请确认此次下线操作',
            body: '如果这不是你本人或管理员预期执行的操作，请立即修改账号密码。',
          },
          actionLabel: '检查账号安全',
        };
      case 'custom':
        return {
          categoryLabel: input.customCategory || '用户事件',
          tone: input.customTone || 'accent',
          title: input.customTitle || '账号活动通知',
          intro:
            input.customSummary ||
            `你的 ${input.siteName} 账号产生了一条新的用户事件记录。`,
          actionLabel: '查看账号详情',
        };
    }
  }

  switch (input.event) {
    case 'email-verified':
      return {
        categoryLabel: 'Account event',
        tone: 'success',
        title: 'Your email address is verified',
        intro: `Your email address on ${input.siteName} has been verified. Password recovery and security alerts are now active.`,
        callout: {
          tone: 'success',
          title: 'Security alerts enabled',
          body: 'We will notify you right away if an unusual sign-in or sensitive security change occurs.',
        },
        actionLabel: 'Open account settings',
      };
    case 'profile-updated':
      return {
        categoryLabel: 'Account update',
        tone: 'accent',
        title: 'Your account profile was updated',
        intro: `Changes were just saved to your ${input.siteName} account profile.`,
        callout: {
          tone: 'accent',
          title: 'Did not make this change?',
          body: 'Review your account settings and active sign-in methods if this update was unexpected.',
        },
        actionLabel: 'View account settings',
      };
    case 'sessions-revoked':
      return {
        categoryLabel: 'Session security',
        tone: 'warning',
        title: 'All active sessions were signed out',
        intro: `All active sign-in sessions for your ${input.siteName} account have been revoked. Other devices will need to sign in again.`,
        callout: {
          tone: 'warning',
          title: 'Confirm this action',
          body: 'If you did not initiate this sign-out, update your password immediately.',
        },
        actionLabel: 'Review security settings',
      };
    case 'custom':
      return {
        categoryLabel: input.customCategory || 'Account event',
        tone: input.customTone || 'accent',
        title: input.customTitle || 'Account activity notification',
        intro:
          input.customSummary ||
          `A new account event was recorded on your ${input.siteName} account.`,
        actionLabel: 'Open account settings',
      };
  }
}

function renderMailLayout(input: MailLayoutInput): string {
  const palette = toneStyles[input.tone];
  const htmlLang = input.locale === 'zh' ? 'zh-CN' : 'en';
  const safeSiteName = escapeMailHtml(input.siteName);
  const safePreheader = escapeMailHtml(input.preheader);
  const safeCategory = escapeMailHtml(input.categoryLabel);
  const safeTitle = escapeMailHtml(input.title);
  const safeIntro = escapeMailHtml(input.intro);

  const codeHtml = input.codeBlock
    ? `
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;border-spacing:0;margin:0 0 20px;">
        <tr>
          <td style="padding:20px 18px 16px;background:#f8fafc;border:1px solid #d8e1ec;border-radius:10px;text-align:center;">
            <div style="margin:0 0 10px;font-size:12px;line-height:1.4;font-weight:600;color:#64748b;letter-spacing:0.04em;text-transform:uppercase;">${escapeMailHtml(input.codeBlock.label)}</div>
            <div style="margin:0 0 12px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:32px;line-height:1.2;font-weight:700;letter-spacing:6px;color:#0f172a;">${escapeMailHtml(input.codeBlock.code)}</div>
            <div style="font-size:12px;line-height:1.5;color:#475569;">${escapeMailHtml(input.codeBlock.expiresLabel)}${input.locale === 'zh' ? '：' : ': '}<strong style="color:#0f172a;font-weight:600;">${escapeMailHtml(input.codeBlock.expiresValue)}</strong></div>
          </td>
        </tr>
      </table>
    `
    : '';

  const detailsHtml =
    input.details && input.details.length > 0
      ? `
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;border-spacing:0;margin:0 0 20px;">
        ${
          input.detailsTitle
            ? `<tr><td style="padding:0 0 8px;font-size:12px;line-height:1.4;font-weight:600;color:#64748b;letter-spacing:0.03em;text-transform:uppercase;">${escapeMailHtml(input.detailsTitle)}</td></tr>`
            : ''
        }
        <tr>
          <td style="padding:4px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
              ${input.details
                .map((row, index) => {
                  const isLast = index === (input.details?.length ?? 0) - 1;
                  const borderStyle = isLast
                    ? ''
                    : 'border-bottom:1px solid #e7edf5;';
                  const badgeTone = row.badge
                    ? toneStyles[row.badge.tone]
                    : null;
                  const badgeHtml =
                    row.badge && badgeTone
                      ? `<span style="display:inline-block;margin-left:8px;padding:2px 7px;border-radius:6px;background:${badgeTone.badgeBg};border:1px solid ${badgeTone.badgeBorder};color:${badgeTone.badgeText};font-size:11px;line-height:1.3;font-weight:600;vertical-align:middle;">${escapeMailHtml(row.badge.text)}</span>`
                      : '';
                  return `
                    <tr>
                      <td style="padding:10px 10px 10px 0;${borderStyle}font-size:13px;line-height:1.5;color:#64748b;white-space:nowrap;vertical-align:top;">${escapeMailHtml(row.label)}</td>
                      <td align="right" style="padding:10px 0 10px 10px;${borderStyle}font-size:13px;line-height:1.5;color:#0f172a;font-weight:600;word-break:break-word;vertical-align:top;">${escapeMailHtml(row.value)}${badgeHtml}</td>
                    </tr>
                  `;
                })
                .join('')}
            </table>
          </td>
        </tr>
      </table>
    `
      : '';

  const calloutHtml = input.callout
    ? (() => {
        const calloutTone = toneStyles[input.callout.tone];
        return `
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;border-spacing:0;margin:0 0 20px;">
        <tr>
          <td style="padding:13px 16px;background:${calloutTone.calloutBg};border-left:3px solid ${calloutTone.calloutBorder};border-radius:0 8px 8px 0;">
            <div style="margin:0 0 4px;font-size:13px;line-height:1.45;font-weight:600;color:${calloutTone.calloutTitle};">${escapeMailHtml(input.callout.title)}</div>
            <div style="margin:0;font-size:13px;line-height:1.6;color:${calloutTone.calloutBody};">${escapeMailHtml(input.callout.body)}</div>
          </td>
        </tr>
      </table>
    `;
      })()
    : '';

  const actionHtml = input.action
    ? (() => {
        const buttonTone = toneStyles[input.action.tone ?? input.tone];
        return `
      <table role="presentation" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:0 0 20px;">
        <tr>
          <td align="center" style="border-radius:8px;background:${buttonTone.buttonBg};">
            <a href="${escapeMailHtml(input.action.url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 20px;font-size:14px;line-height:1.2;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">${escapeMailHtml(input.action.label)}</a>
          </td>
        </tr>
      </table>
    `;
      })()
    : '';

  const notesHtml =
    input.notes && input.notes.length > 0
      ? `
      <div style="margin:4px 0 0;padding-top:16px;border-top:1px solid #e7edf5;">
        ${
          input.notesTitle
            ? `<div style="margin:0 0 8px;font-size:13px;line-height:1.5;font-weight:600;color:#0f172a;">${escapeMailHtml(input.notesTitle)}</div>`
            : ''
        }
        <ul style="margin:0;padding-left:18px;color:#475569;font-size:13px;line-height:1.65;">
          ${input.notes
            .map(
              (note) =>
                `<li style="margin:0 0 6px;">${escapeMailHtml(note)}</li>`,
            )
            .join('')}
        </ul>
      </div>
    `
      : '';

  const safeTermsUrl = escapeMailHtml(input.footer.termsUrl);
  const safePrivacyUrl = escapeMailHtml(input.footer.privacyUrl);

  return `<!DOCTYPE html>
<html lang="${htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${safeTitle}</title>
  <style>
    @media only screen and (max-width: 600px) {
      .icedr-mail-outer { padding: 16px 10px !important; }
      .icedr-mail-pad { padding: 20px 18px !important; }
      .icedr-mail-header { padding: 16px 18px !important; }
      .icedr-mail-footer { padding: 16px 18px 20px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#f6f8fb;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#f6f8fb;">${safePreheader}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:#f6f8fb;">
    <tr>
      <td align="center" class="icedr-mail-outer" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;max-width:560px;border-collapse:separate;border-spacing:0;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="height:3px;line-height:3px;font-size:0;background:${palette.bar};">&nbsp;</td>
          </tr>
          <tr>
            <td class="icedr-mail-header" style="padding:18px 28px;border-bottom:1px solid #edf2f7;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
                <tr>
                  <td valign="middle" style="font-size:15px;line-height:1.3;font-weight:700;color:#0f172a;letter-spacing:-0.01em;">
                    <span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:#0062e6;margin-right:8px;vertical-align:middle;"></span><span style="vertical-align:middle;">${safeSiteName}</span>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;padding:3px 9px;border-radius:6px;background:${palette.badgeBg};border:1px solid ${palette.badgeBorder};color:${palette.badgeText};font-size:12px;line-height:1.3;font-weight:600;">${safeCategory}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="icedr-mail-pad" style="padding:26px 28px 24px;">
              <h1 style="margin:0 0 10px;font-size:20px;line-height:1.35;font-weight:700;letter-spacing:-0.015em;color:#0f172a;">${safeTitle}</h1>
              <p style="margin:0 0 20px;font-size:14px;line-height:1.65;color:#334155;">${safeIntro}</p>
              ${codeHtml}
              ${detailsHtml}
              ${calloutHtml}
              ${actionHtml}
              ${notesHtml}
            </td>
          </tr>
          <tr>
            <td class="icedr-mail-footer" style="padding:18px 28px 22px;background:#f8fafc;border-top:1px solid #edf2f7;color:#64748b;font-size:12px;line-height:1.6;">
              ${input.footer.systemNotice ? `<p style="margin:0 0 6px;">${input.footer.systemNotice}</p>` : ''}
              <p style="margin:0 0 8px;">${input.footer.copyright}</p>
              <p style="margin:0;">
                <a href="${safeTermsUrl}" style="color:#0062e6;text-decoration:none;font-weight:500;">${escapeMailHtml(input.footer.termsLabel)}</a>
                <span style="color:#cbd5e1;padding:0 6px;">&middot;</span>
                <a href="${safePrivacyUrl}" style="color:#0062e6;text-decoration:none;font-weight:500;">${escapeMailHtml(input.footer.privacyLabel)}</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildPlainText(input: {
  title: string;
  intro: string;
  extraLines?: string[];
  details?: MailDetailRow[];
  notesTitle?: string;
  notes?: string[];
  action?: { label: string; url: string };
  footer: MailFooterContent;
}): string {
  const lines: string[] = [input.title, '', input.intro];
  if (input.extraLines?.length) {
    lines.push(...input.extraLines);
  }
  if (input.details?.length) {
    lines.push('');
    for (const row of input.details) {
      const suffix = row.badge ? ` [${row.badge.text}]` : '';
      lines.push(`${row.label}: ${row.value}${suffix}`);
    }
  }
  if (input.action) {
    lines.push('', `${input.action.label}: ${input.action.url}`);
  }
  if (input.notes?.length) {
    lines.push('');
    if (input.notesTitle) lines.push(`${input.notesTitle}:`);
    for (const note of input.notes) {
      lines.push(`- ${note}`);
    }
  }
  lines.push('');
  if (input.footer.systemNoticeText) {
    lines.push(input.footer.systemNoticeText);
  }
  lines.push(
    input.footer.copyrightText,
    `${input.footer.termsLabel}: ${input.footer.termsUrl}`,
    `${input.footer.privacyLabel}: ${input.footer.privacyUrl}`,
  );
  return lines.join('\n');
}

function buildOptionalRequestDetails(
  input: { ipAddress?: string; deviceName?: string },
  locale: MailLocale,
): MailDetailRow[] {
  const rows: MailDetailRow[] = [];
  if (input.deviceName?.trim()) {
    rows.push({
      label: locale === 'zh' ? '设备' : 'Device',
      value: formatFriendlyDeviceLabel(input.deviceName, locale),
    });
  }
  if (input.ipAddress?.trim() && input.ipAddress.trim() !== 'unknown') {
    rows.push({
      label: locale === 'zh' ? 'IP 地址' : 'IP address',
      value: input.ipAddress.trim(),
    });
  }
  return rows;
}

function formatAuthMethodLabel(
  method: MailAuthMethod | undefined,
  locale: MailLocale,
): string | null {
  if (!method) return null;
  if (locale === 'zh') {
    if (method === 'local') return '密码登录';
    if (method === 'passkey') return 'Passkey 通行密钥';
    if (method === 'oauth') return '第三方 OAuth';
    if (method === 'recovery') return '一次性恢复码';
    return null;
  }
  if (method === 'local') return 'Password';
  if (method === 'passkey') return 'Passkey';
  if (method === 'oauth') return 'OAuth';
  if (method === 'recovery') return 'Recovery code';
  return null;
}

function detectDevicePlatform(userAgent: string): string {
  if (/iphone|ipad|ipod/i.test(userAgent)) return 'iPhone / iPad';
  if (/android/i.test(userAgent)) return 'Android';
  if (/windows/i.test(userAgent)) return 'Windows';
  if (/macintosh|mac os x/i.test(userAgent)) return 'macOS';
  if (/linux/i.test(userAgent)) return 'Linux';
  return '';
}

function detectDeviceBrowser(userAgent: string): string {
  if (/edg\//i.test(userAgent)) return 'Edge';
  if (/opr\//i.test(userAgent)) return 'Opera';
  if (/chrome\//i.test(userAgent) && !/chromium/i.test(userAgent)) {
    return 'Chrome';
  }
  if (/firefox\//i.test(userAgent)) return 'Firefox';
  if (
    /safari\//i.test(userAgent) &&
    !/chrome|chromium|android/i.test(userAgent)
  ) {
    return 'Safari';
  }
  return '';
}

export function detectLoginAnomaly(input: {
  previousIp?: string | null;
  previousDevice?: string | null;
  currentIp?: string | null;
  currentDevice?: string | null;
  locale: MailLocale;
}): LoginAnomalyReason | null {
  const prevIp = normalizeComparableIp(input.previousIp);
  const currIp = normalizeComparableIp(input.currentIp);
  const prevDevice = input.previousDevice?.trim()
    ? formatFriendlyDeviceLabel(input.previousDevice, input.locale)
    : '';
  const currDevice = input.currentDevice?.trim()
    ? formatFriendlyDeviceLabel(input.currentDevice, input.locale)
    : '';

  const ipChanged = Boolean(prevIp && currIp && prevIp !== currIp);
  const deviceChanged = Boolean(
    prevDevice &&
    currDevice &&
    prevDevice !== currDevice &&
    prevDevice !== (input.locale === 'zh' ? '未知设备' : 'Unknown device') &&
    currDevice !== (input.locale === 'zh' ? '未知设备' : 'Unknown device'),
  );

  if (ipChanged && deviceChanged) return 'new-ip-and-device';
  if (ipChanged) return 'new-ip';
  if (deviceChanged) return 'new-device';
  return null;
}

export function resolveGeoLocationFromHeaders(
  getHeader?: (name: string) => string | undefined,
): string | undefined {
  if (!getHeader) return undefined;
  const city =
    getHeader('cf-ipcity') ||
    getHeader('x-vercel-ip-city') ||
    getHeader('x-geo-city') ||
    '';
  const region =
    getHeader('cf-region') ||
    getHeader('x-vercel-ip-country-region') ||
    getHeader('x-geo-region') ||
    '';
  const country =
    getHeader('cloudfront-viewer-country-name') ||
    getHeader('cf-ipcountry') ||
    getHeader('x-vercel-ip-country') ||
    getHeader('x-geo-country') ||
    '';
  const parts = [city, region, country]
    .map((item) => {
      const trimmed = item.trim();
      if (!trimmed || trimmed === 'XX' || trimmed === 'T1') return '';
      try {
        return decodeURIComponent(trimmed);
      } catch {
        return trimmed;
      }
    })
    .filter(Boolean);
  if (parts.length === 0) return undefined;
  return Array.from(new Set(parts)).join(', ');
}

function normalizeComparableIp(raw: string | null | undefined): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed || trimmed === 'unknown') return '';
  return trimmed.replace(/^::ffff:/i, '');
}

function isLocalOrPrivateIp(rawIp: string): boolean {
  const ip = rawIp.replace(/^::ffff:/i, '').trim();
  if (ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip)) return true;
  return false;
}
