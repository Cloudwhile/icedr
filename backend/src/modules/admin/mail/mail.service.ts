import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isIP } from 'node:net';
import nodemailer from 'nodemailer';
import {
  isBlockedOutboundAddress,
  isBlockedOutboundHostname,
  resolveValidatedOutboundAddresses,
} from '../../../common/security/outbound-http-policy';
import type { MailSettings } from '../settings/settings.dto';
import { SettingsService } from '../settings/settings.service';

export const MAIL_HOST_RESOLVER = 'MAIL_HOST_RESOLVER';

type MailHostResolver = typeof resolveValidatedOutboundAddresses;

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly resolveOutboundHost: MailHostResolver;

  constructor(
    private readonly settingsService: SettingsService,
    private readonly config: ConfigService,
    @Optional()
    @Inject(MAIL_HOST_RESOLVER)
    hostResolver?: MailHostResolver,
  ) {
    this.resolveOutboundHost =
      hostResolver ?? resolveValidatedOutboundAddresses;
  }

  async sendTestMessage(recipientEmail: string) {
    const settings = await this.settingsService.getMailSettings();
    const siteName = await this.resolveSiteName();
    const safeSiteName = this.escapeHtml(siteName);
    await this.sendWithSettings(settings, {
      to: recipientEmail,
      subject: `${siteName} SMTP test`,
      text: `${siteName} mail delivery is configured and ready.`,
      html: `<p>${safeSiteName} mail delivery is configured and ready.</p>`,
    });
    return this.settingsService.markMailVerified(settings);
  }

  async assertReady(settings?: MailSettings) {
    const resolvedSettings =
      settings ?? (await this.settingsService.getMailSettings());
    if (
      !this.settingsService.mailConfigured(resolvedSettings) ||
      !resolvedSettings.verifiedAt
    ) {
      throw new BadRequestException(
        'SMTP must be configured and verified before setup can be completed',
      );
    }
  }

  async verifyCurrentTransport() {
    const settings = await this.settingsService.getMailSettings();
    if (!this.settingsService.mailConfigured(settings)) {
      throw new ServiceUnavailableException('Mail delivery is not configured');
    }
    const target = await this.resolveAllowedMailTarget(settings.host);
    try {
      const production = Boolean(this.config.get<boolean>('app.production'));
      const requireStartTls =
        !settings.secure && (production || settings.port === 587);
      const hasAuth = Boolean(settings.username || settings.password);
      const transporter = nodemailer.createTransport({
        host: target.connectHost,
        port: settings.port,
        secure: settings.secure,
        ...(target.servername
          ? {
              servername: target.servername,
              tls: { servername: target.servername },
            }
          : {}),
        ...(requireStartTls ? { requireTLS: true } : {}),
        ...(hasAuth
          ? {
              auth: {
                user: settings.username,
                pass: settings.password,
              },
            }
          : {}),
        connectionTimeout: 2_000,
        greetingTimeout: 2_000,
        socketTimeout: 3_000,
      } as nodemailer.TransportOptions);
      await transporter.verify();
    } catch (error) {
      this.logger.warn(
        `Mail transport check failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw new ServiceUnavailableException('Mail transport check failed');
    }
  }

  async sendShareAccessCode(input: {
    email: string;
    code: string;
    expiresAt: string;
    shareTitle: string;
    locale?: 'en' | 'zh';
  }) {
    const siteName = await this.resolveSiteName();
    const safeSiteName = this.escapeHtml(siteName);
    const safeTitle = this.sanitizeHeaderText(input.shareTitle) || siteName;
    const formattedExpiresAt = this.formatEmailTimestamp(
      input.expiresAt,
      input.locale ?? 'en',
    );
    if (input.locale === 'zh') {
      await this.sendMail({
        to: input.email,
        subject: `${siteName} 分享验证码：${safeTitle}`,
        text: [
          `你的 ${siteName} 分享访问验证码是 ${input.code}。`,
          `有效期至 ${formattedExpiresAt}。`,
        ].join('\n'),
        html: [
          `<p>你的 ${safeSiteName} 分享访问验证码为：</p>`,
          `<p style="font-size:24px;font-weight:700;letter-spacing:4px">${this.escapeHtml(input.code)}</p>`,
          `<p>有效期至 ${this.escapeHtml(formattedExpiresAt)}。</p>`,
        ].join(''),
      });
      return;
    }
    await this.sendMail({
      to: input.email,
      subject: `Your ${siteName} access code for ${safeTitle}`,
      text: [
        `Your ${siteName} access code is ${input.code}.`,
        `It expires at ${formattedExpiresAt}.`,
      ].join('\n'),
      html: [
        `<p>Your ${safeSiteName} access code is:</p>`,
        `<p style="font-size:24px;font-weight:700;letter-spacing:4px">${this.escapeHtml(input.code)}</p>`,
        `<p>It expires at ${this.escapeHtml(formattedExpiresAt)}.</p>`,
      ].join(''),
    });
  }

  async sendEmailVerificationCode(input: {
    email: string;
    code: string;
    expiresAt: string;
    expiresInMinutes: number;
    locale: 'en' | 'zh';
  }) {
    const [siteName, settings] = await Promise.all([
      this.resolveSiteName(),
      this.settingsService.getMailSettings(),
    ]);
    const footer = this.buildMailFooter(
      siteName,
      input.locale,
      Boolean(settings.replyTo?.trim()),
    );
    const safeSiteName = this.escapeHtml(siteName);
    const safeCode = this.escapeHtml(input.code);
    const expiresIn = this.escapeHtml(
      input.locale === 'zh'
        ? `${input.expiresInMinutes} 分钟`
        : `${input.expiresInMinutes} minutes`,
    );
    const content =
      input.locale === 'zh'
        ? {
            subject: `${siteName} 邮箱验证`,
            text: [
              `你的 ${siteName} 邮箱验证码是 ${input.code}。`,
              `该验证码 ${input.expiresInMinutes} 分钟内有效。`,
              '如果不是你本人操作，请忽略这封邮件。',
            ].join('\n'),
            html: this.wrapPasswordResetHtml({
              siteName: safeSiteName,
              eyebrow: '邮箱验证',
              title: '验证你的邮箱地址',
              intro: `使用下面的验证码完成 ${safeSiteName} 账号邮箱验证。`,
              code: safeCode,
              expiresLabel: '有效期',
              expiresValue: expiresIn,
              notesTitle: '注意事项',
              notes: [
                '请勿将验证码告诉任何人。',
                '验证码仅可使用一次；重新发送后旧验证码会自动失效。',
                '如果不是你本人操作，请忽略这封邮件。',
              ],
              footer,
            }),
          }
        : {
            subject: `${siteName} email verification`,
            text: [
              `Your ${siteName} email verification code is ${input.code}.`,
              `This code is valid for ${input.expiresInMinutes} minutes.`,
              'If you did not request this, you can ignore this email.',
            ].join('\n'),
            html: this.wrapPasswordResetHtml({
              siteName: safeSiteName,
              eyebrow: 'Email verification',
              title: 'Verify your email address',
              intro: `Use the code below to verify your email address on ${safeSiteName}.`,
              code: safeCode,
              expiresLabel: 'Valid for',
              expiresValue: expiresIn,
              notesTitle: 'Security notes',
              notes: [
                'Do not share this code with anyone.',
                'This code can be used only once; requesting a new code invalidates the old one.',
                'If you did not request this, you can ignore this email.',
              ],
              footer,
            }),
          };

    await this.sendWithSettings(settings, {
      to: input.email,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
  }

  async sendPasswordReset(input: {
    email: string;
    code: string;
    expiresAt: string;
    expiresInMinutes: number;
    locale: 'en' | 'zh';
  }) {
    const [siteName, settings] = await Promise.all([
      this.resolveSiteName(),
      this.settingsService.getMailSettings(),
    ]);
    const content = this.buildPasswordResetMessage({
      ...input,
      siteName,
      footer: this.buildMailFooter(
        siteName,
        input.locale,
        Boolean(settings.replyTo?.trim()),
      ),
    });

    await this.sendWithSettings(settings, {
      to: input.email,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
  }

  async sendSecurityNotification(input: {
    email: string;
    event: 'login' | 'passkey-added' | 'passkey-removed' | 'password-changed';
    locale: 'en' | 'zh';
    occurredAt: string;
    deviceName: string;
    ipAddress: string;
  }) {
    const siteName = await this.resolveSiteName();
    const content = this.buildSecurityNotificationMessage({
      ...input,
      siteName,
    });
    await this.sendMail({
      to: input.email,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
  }

  async sendMail(message: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }) {
    const settings = await this.settingsService.getMailSettings();
    await this.sendWithSettings(settings, message);
  }

  private async sendWithSettings(
    settings: MailSettings,
    message: {
      to: string;
      subject: string;
      text: string;
      html?: string;
    },
  ) {
    if (!this.settingsService.mailConfigured(settings)) {
      throw new ServiceUnavailableException('Mail delivery is not configured');
    }
    const target = await this.resolveAllowedMailTarget(settings.host);

    try {
      const production = Boolean(this.config.get<boolean>('app.production'));
      const requireStartTls =
        !settings.secure && (production || settings.port === 587);
      const hasAuth = Boolean(settings.username || settings.password);
      const transporter = nodemailer.createTransport({
        host: target.connectHost,
        port: settings.port,
        secure: settings.secure,
        ...(target.servername
          ? {
              servername: target.servername,
              tls: { servername: target.servername },
            }
          : {}),
        ...(requireStartTls ? { requireTLS: true } : {}),
        ...(hasAuth
          ? {
              auth: {
                user: settings.username,
                pass: settings.password,
              },
            }
          : {}),
        connectionTimeout: 5_000,
        greetingTimeout: 5_000,
        socketTimeout: 10_000,
      } as nodemailer.TransportOptions);
      await transporter.sendMail({
        to: message.to,
        from: {
          name: this.sanitizeHeaderText(settings.fromName) || 'ICEDR',
          address: settings.fromEmail,
        },
        replyTo: settings.replyTo || undefined,
        subject: this.sanitizeHeaderText(message.subject),
        text: message.text,
        html: message.html,
      });
    } catch (error) {
      this.logger.warn(
        `Mail delivery failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw new ServiceUnavailableException(
        'Mail delivery failed. Check SMTP settings and try again.',
      );
    }
  }

  private async resolveAllowedMailTarget(host: string): Promise<{
    connectHost: string;
    servername?: string;
  }> {
    const trimmed = host.trim();
    if (
      !trimmed ||
      isBlockedOutboundHostname(trimmed) ||
      isBlockedOutboundAddress(trimmed)
    ) {
      throw new BadRequestException(
        'SMTP host points to a blocked internal or metadata address',
      );
    }
    const bare = trimmed.replace(/^\[|\]$/g, '');
    if (isIP(bare) !== 0) {
      return { connectHost: bare };
    }
    try {
      const addresses = await this.resolveOutboundHost(bare);
      const selected = addresses[0];
      if (!selected?.address || isBlockedOutboundAddress(selected.address)) {
        throw new BadRequestException(
          'SMTP host points to a blocked internal or metadata address',
        );
      }
      return {
        connectHost: selected.address,
        servername: bare,
      };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: unknown }).code === 'EHOSTUNREACH'
      ) {
        throw new BadRequestException(
          'SMTP host points to a blocked internal or metadata address',
        );
      }
      throw new ServiceUnavailableException(
        'Mail delivery failed. Check SMTP settings and try again.',
      );
    }
  }

  private async resolveSiteName() {
    const site = await this.settingsService.getPublicSiteSettings();
    return site.siteName.trim() || 'ICEDR';
  }

  private sanitizeHeaderText(value: string) {
    return value
      .replace(/[\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private formatEmailTimestamp(iso: string, locale: 'en' | 'zh') {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return `${new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(date)} UTC`;
  }

  private escapeHtml(value: string) {
    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  private buildPasswordResetMessage(input: {
    siteName: string;
    code: string;
    expiresAt: string;
    expiresInMinutes: number;
    footer: MailFooterContent;
    locale: 'en' | 'zh';
  }) {
    const siteName = this.escapeHtml(input.siteName);
    const code = this.escapeHtml(input.code);
    const expiresIn = this.escapeHtml(
      input.locale === 'zh'
        ? `${input.expiresInMinutes} 分钟`
        : `${input.expiresInMinutes} minutes`,
    );

    if (input.locale === 'zh') {
      return {
        subject: `${input.siteName} 密码重置请求`,
        text: [
          `你的 ${input.siteName} 密码重置验证码是 ${input.code}。`,
          `该验证码 ${input.expiresInMinutes} 分钟内有效。`,
          '注意事项：',
          '请勿将验证码告诉任何人。',
          '验证码只能使用一次；重新发送后，旧验证码会失效。',
          '如果不是你本人操作，请忽略这封邮件。',
          ...(input.footer.systemNoticeText
            ? [input.footer.systemNoticeText]
            : []),
          input.footer.copyrightText,
          `${input.footer.termsLabel}: ${input.footer.termsUrl}`,
          `${input.footer.privacyLabel}: ${input.footer.privacyUrl}`,
        ].join('\n'),
        html: this.wrapPasswordResetHtml({
          siteName,
          eyebrow: '密码重置',
          title: '验证码',
          intro: `使用下面的验证码为 ${siteName} 设置新密码。`,
          code,
          expiresLabel: '有效期',
          expiresValue: expiresIn,
          notesTitle: '注意事项',
          notes: [
            '请勿将验证码告诉任何人。',
            '验证码只能使用一次；重新发送后，旧验证码会失效。',
            '如果不是你本人操作，请忽略这封邮件。',
          ],
          footer: input.footer,
        }),
      };
    }

    return {
      subject: `${input.siteName} password reset request`,
      text: [
        `Your ${input.siteName} password reset code is ${input.code}.`,
        `This code is valid for ${input.expiresInMinutes} minutes.`,
        'Security notes:',
        'Do not share this code with anyone.',
        'This code can be used only once; requesting a new code invalidates the old one.',
        'If you did not request this, you can ignore this email.',
        ...(input.footer.systemNoticeText
          ? [input.footer.systemNoticeText]
          : []),
        input.footer.copyrightText,
        `${input.footer.termsLabel}: ${input.footer.termsUrl}`,
        `${input.footer.privacyLabel}: ${input.footer.privacyUrl}`,
      ].join('\n'),
      html: this.wrapPasswordResetHtml({
        siteName,
        eyebrow: 'Password reset',
        title: 'Verification code',
        intro: `Use the code below to set a new password for ${siteName}.`,
        code,
        expiresLabel: 'Valid for',
        expiresValue: expiresIn,
        notesTitle: 'Security notes',
        notes: [
          'Do not share this code with anyone.',
          'This code can be used only once; requesting a new code invalidates the old one.',
          'If you did not request this, you can ignore this email.',
        ],
        footer: input.footer,
      }),
    };
  }

  private buildSecurityNotificationMessage(input: {
    siteName: string;
    event: 'login' | 'passkey-added' | 'passkey-removed' | 'password-changed';
    locale: 'en' | 'zh';
    occurredAt: string;
    deviceName: string;
    ipAddress: string;
  }) {
    const zhTitles = {
      login: '账号刚刚完成登录',
      'passkey-added': '账号添加了新的 Passkey',
      'passkey-removed': '账号移除了 Passkey',
      'password-changed': '账号密码已被重置',
    } as const;
    const enTitles = {
      login: 'A sign-in just completed',
      'passkey-added': 'A new Passkey was added',
      'passkey-removed': 'A Passkey was removed',
      'password-changed': 'Your account password was changed',
    } as const;
    const title =
      input.locale === 'zh' ? zhTitles[input.event] : enTitles[input.event];
    const labels =
      input.locale === 'zh'
        ? {
            device: '设备',
            ip: 'IP 地址',
            time: '时间',
            note: '如果这不是你的操作，请立即检查账号安全设置并撤销未知认证方式。',
          }
        : {
            device: 'Device',
            ip: 'IP address',
            time: 'Time',
            note: 'If this was not you, review account security and remove unknown authentication methods immediately.',
          };
    const rows = [
      `${labels.device}: ${input.deviceName}`,
      `${labels.ip}: ${input.ipAddress}`,
      `${labels.time}: ${input.occurredAt}`,
    ];
    return {
      subject: `${input.siteName}: ${title}`,
      text: [title, ...rows, labels.note].join('\n'),
      html: [
        `<h1 style="font-size:20px;line-height:1.4">${this.escapeHtml(title)}</h1>`,
        `<p>${this.escapeHtml(rows[0])}</p>`,
        `<p>${this.escapeHtml(rows[1])}</p>`,
        `<p>${this.escapeHtml(rows[2])}</p>`,
        `<p>${this.escapeHtml(labels.note)}</p>`,
      ].join(''),
    };
  }

  private wrapPasswordResetHtml(input: {
    siteName: string;
    eyebrow: string;
    title: string;
    intro: string;
    code: string;
    expiresLabel: string;
    expiresValue: string;
    notesTitle: string;
    notes: string[];
    footer: MailFooterContent;
  }) {
    const notes = input.notes
      .map(
        (note) =>
          `<li style="margin:0 0 6px;color:#5f6368;font-size:13px;line-height:1.6;">${this.escapeHtml(note)}</li>`,
      )
      .join('');

    return `
      <div style="margin:0;padding:0;background:#f5f6f6;color:#111217;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:#f5f6f6;">
          <tr>
            <td align="center" style="padding:28px 16px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;max-width:540px;border-collapse:collapse;background:#ffffff;border:1px solid #dadce0;border-radius:8px;overflow:hidden;">
                <tr>
                  <td style="padding:16px 24px 14px;background:#ffffff;border-bottom:1px solid #eceff3;">
                    <div style="font-size:15px;line-height:1.35;color:#202124;font-weight:600;">${input.siteName}</div>
                    <div style="margin-top:4px;font-size:12px;line-height:1.4;color:#6b7280;">${input.eyebrow}</div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:24px;">
                    <h1 style="margin:0 0 12px;font-size:21px;line-height:1.35;font-weight:600;color:#202124;">${input.title}</h1>
                    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3c4043;">${input.intro}</p>
                    <div style="margin:0 0 18px;padding:18px 16px;border:1px solid #dfe3ea;border-radius:8px;background:#f8fafc;text-align:center;">
                      <div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',monospace;font-size:30px;line-height:1.2;font-weight:700;letter-spacing:5px;color:#202124;">${input.code}</div>
                    </div>
                    <table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;margin:0 0 18px;">
                      <tr>
                        <td style="font-size:13px;line-height:1.5;color:#5f6368;">${input.expiresLabel}</td>
                        <td align="right" style="font-size:13px;line-height:1.5;color:#202124;font-weight:600;">${input.expiresValue}</td>
                      </tr>
                    </table>
                    <div style="margin:0;padding-top:16px;border-top:1px solid #eceff3;">
                      <div style="margin:0 0 8px;color:#202124;font-size:13px;line-height:1.5;font-weight:600;">${input.notesTitle}</div>
                      <ul style="margin:0;padding-left:18px;">${notes}</ul>
                    </div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:18px 24px 22px;background:#f8fafc;border-top:1px solid #eceff3;color:#6b7280;font-size:12px;line-height:1.6;">
                    ${input.footer.systemNotice ? `<p style="margin:0 0 8px;">${input.footer.systemNotice}</p>` : ''}
                    <p style="margin:0 0 10px;">${input.footer.copyright}</p>
                    <p style="margin:0;">
                      <a href="${input.footer.termsUrl}" style="color:#5e6ad2;text-decoration:none;">${input.footer.termsLabel}</a>
                      <span style="color:#c4c8d0;"> · </span>
                      <a href="${input.footer.privacyUrl}" style="color:#5e6ad2;text-decoration:none;">${input.footer.privacyLabel}</a>
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </div>
    `;
  }

  private buildMailFooter(
    siteName: string,
    locale: 'en' | 'zh',
    hasReplyTo = false,
  ): MailFooterContent {
    const baseUrl = this.mailWebBaseUrl();
    const year = new Date().getUTCFullYear();
    const safeSiteName = this.escapeHtml(siteName);
    const termsUrl = this.escapeHtml(`${baseUrl}/terms`);
    const privacyUrl = this.escapeHtml(`${baseUrl}/privacy`);

    if (locale === 'zh') {
      return {
        systemNotice: hasReplyTo
          ? ''
          : `这是一封来自 ${safeSiteName} 的系统邮件，请不要直接回复。`,
        systemNoticeText: hasReplyTo
          ? ''
          : `这是一封来自 ${siteName} 的系统邮件，请不要直接回复。`,
        copyright: `Copyright &copy; ${year} ${safeSiteName}. All rights reserved.`,
        copyrightText: `Copyright (c) ${year} ${siteName}. All rights reserved.`,
        termsLabel: '用户协议',
        termsUrl,
        privacyLabel: '隐私政策',
        privacyUrl,
      };
    }

    return {
      systemNotice: hasReplyTo
        ? ''
        : `This is an automated system email from ${safeSiteName}. Replies are not monitored.`,
      systemNoticeText: hasReplyTo
        ? ''
        : `This is an automated system email from ${siteName}. Replies are not monitored.`,
      copyright: `Copyright &copy; ${year} ${safeSiteName}. All rights reserved.`,
      copyrightText: `Copyright (c) ${year} ${siteName}. All rights reserved.`,
      termsLabel: 'User Agreement',
      termsUrl,
      privacyLabel: 'Privacy Policy',
      privacyUrl,
    };
  }

  private mailWebBaseUrl() {
    const origin =
      this.config.get<string>('api.corsOrigin') ?? 'http://localhost:13000';
    return origin.trim().replace(/\/$/, '') || 'http://localhost:13000';
  }
}

type MailFooterContent = {
  systemNotice: string;
  systemNoticeText: string;
  copyright: string;
  copyrightText: string;
  termsLabel: string;
  termsUrl: string;
  privacyLabel: string;
  privacyUrl: string;
};
