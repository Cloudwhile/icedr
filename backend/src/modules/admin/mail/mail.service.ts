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
import {
  buildMailFooterContent,
  renderEmailVerificationMail,
  renderLoginVerificationMail,
  renderPasswordResetMail,
  renderRegistrationWelcomeMail,
  renderSecurityNotificationMail,
  renderSecurityVerificationMail,
  renderShareAccessCodeMail,
  renderSmtpTestMail,
  renderUserEventMail,
  sanitizeMailHeader,
  type LoginAnomalyReason,
  type MailAuthMethod,
  type MailDetailRow,
  type MailLocale,
  type MailTone,
  type SecurityNotificationEvent,
  type UserNotificationEvent,
} from './mail-templates';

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

  async sendTestMessage(recipientEmail: string, locale: MailLocale = 'en') {
    const [settings, siteName] = await Promise.all([
      this.settingsService.getMailSettings(),
      this.resolveSiteName(),
    ]);
    const content = renderSmtpTestMail({
      siteName,
      recipientEmail,
      smtpHost: settings.host,
      fromEmail: settings.fromEmail,
      testedAt: new Date().toISOString(),
      locale,
      footer: this.buildMailFooter(
        siteName,
        locale,
        Boolean(settings.replyTo?.trim()),
      ),
    });
    await this.sendWithSettings(settings, {
      to: recipientEmail,
      subject: content.subject,
      text: content.text,
      html: content.html,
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
    locale?: MailLocale;
  }) {
    const locale = input.locale ?? 'en';
    const [siteName, settings] = await Promise.all([
      this.resolveSiteName(),
      this.settingsService.getMailSettings(),
    ]);
    const content = renderShareAccessCodeMail({
      siteName,
      shareTitle: input.shareTitle,
      code: input.code,
      expiresAt: input.expiresAt,
      locale,
      footer: this.buildMailFooter(
        siteName,
        locale,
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

  async sendEmailVerificationCode(input: {
    email: string;
    code: string;
    expiresAt: string;
    expiresInMinutes: number;
    locale: MailLocale;
    ipAddress?: string;
    deviceName?: string;
  }) {
    const [siteName, settings] = await Promise.all([
      this.resolveSiteName(),
      this.settingsService.getMailSettings(),
    ]);
    const content = renderEmailVerificationMail({
      siteName,
      email: input.email,
      code: input.code,
      expiresInMinutes: input.expiresInMinutes,
      locale: input.locale,
      ipAddress: input.ipAddress,
      deviceName: input.deviceName,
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

  async sendPasswordReset(input: {
    email: string;
    code: string;
    expiresAt: string;
    expiresInMinutes: number;
    locale: MailLocale;
    ipAddress?: string;
    deviceName?: string;
  }) {
    const [siteName, settings] = await Promise.all([
      this.resolveSiteName(),
      this.settingsService.getMailSettings(),
    ]);
    const content = renderPasswordResetMail({
      siteName,
      code: input.code,
      expiresInMinutes: input.expiresInMinutes,
      locale: input.locale,
      ipAddress: input.ipAddress,
      deviceName: input.deviceName,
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

  async sendLoginVerificationCode(input: {
    email: string;
    code: string;
    expiresInMinutes: number;
    locale: MailLocale;
    occurredAt?: string;
    deviceName?: string;
    ipAddress?: string;
    location?: string;
    reason?: 'unusual-location' | 'new-device' | 'step-up';
  }) {
    const [siteName, settings] = await Promise.all([
      this.resolveSiteName(),
      this.settingsService.getMailSettings(),
    ]);
    const content = renderLoginVerificationMail({
      siteName,
      code: input.code,
      expiresInMinutes: input.expiresInMinutes,
      locale: input.locale,
      occurredAt: input.occurredAt ?? new Date().toISOString(),
      deviceName: input.deviceName,
      ipAddress: input.ipAddress,
      location: input.location,
      reason: input.reason,
      securityUrl: `${this.mailWebBaseUrl()}/settings?tab=security`,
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

  async sendSecurityVerificationCode(input: {
    email: string;
    purpose: string;
    code: string;
    expiresInMinutes: number;
    locale: MailLocale;
    occurredAt?: string;
    deviceName?: string;
    ipAddress?: string;
  }) {
    const [siteName, settings] = await Promise.all([
      this.resolveSiteName(),
      this.settingsService.getMailSettings(),
    ]);
    const content = renderSecurityVerificationMail({
      siteName,
      purpose: input.purpose,
      code: input.code,
      expiresInMinutes: input.expiresInMinutes,
      locale: input.locale,
      occurredAt: input.occurredAt ?? new Date().toISOString(),
      deviceName: input.deviceName,
      ipAddress: input.ipAddress,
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

  async sendRegistrationWelcome(input: {
    email: string;
    displayName: string;
    locale: MailLocale;
    registeredAt?: string;
    requiresEmailVerification?: boolean;
  }) {
    const [siteName, settings] = await Promise.all([
      this.resolveSiteName(),
      this.settingsService.getMailSettings(),
    ]);
    const baseUrl = this.mailWebBaseUrl();
    const content = renderRegistrationWelcomeMail({
      siteName,
      displayName: input.displayName,
      email: input.email,
      registeredAt: input.registeredAt ?? new Date().toISOString(),
      locale: input.locale,
      workspaceUrl: baseUrl,
      securityUrl: `${baseUrl}/settings?tab=security`,
      requiresEmailVerification: input.requiresEmailVerification,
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
    event: SecurityNotificationEvent;
    locale: MailLocale;
    occurredAt: string;
    deviceName: string;
    ipAddress: string;
    authMethod?: MailAuthMethod;
    location?: string;
    anomalyReason?: LoginAnomalyReason;
    previousIpAddress?: string;
    previousDeviceName?: string;
    providerName?: string;
    remainingRecoveryCodes?: number;
  }) {
    const [siteName, settings] = await Promise.all([
      this.resolveSiteName(),
      this.settingsService.getMailSettings(),
    ]);
    const content = renderSecurityNotificationMail({
      siteName,
      event: input.event,
      locale: input.locale,
      occurredAt: input.occurredAt,
      deviceName: input.deviceName,
      ipAddress: input.ipAddress,
      accountEmail: input.email,
      authMethod: input.authMethod,
      location: input.location,
      anomalyReason: input.anomalyReason,
      previousIpAddress: input.previousIpAddress,
      previousDeviceName: input.previousDeviceName,
      providerName: input.providerName,
      remainingRecoveryCodes: input.remainingRecoveryCodes,
      securityUrl: `${this.mailWebBaseUrl()}/settings?tab=security`,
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

  async sendUserEventNotification(input: {
    email: string;
    event: UserNotificationEvent;
    locale: MailLocale;
    occurredAt?: string;
    customTitle?: string;
    customSummary?: string;
    customCategory?: string;
    customTone?: MailTone;
    details?: MailDetailRow[];
    actionLabel?: string;
    actionUrl?: string;
  }) {
    const [siteName, settings] = await Promise.all([
      this.resolveSiteName(),
      this.settingsService.getMailSettings(),
    ]);
    const content = renderUserEventMail({
      siteName,
      event: input.event,
      locale: input.locale,
      occurredAt: input.occurredAt ?? new Date().toISOString(),
      accountEmail: input.email,
      customTitle: input.customTitle,
      customSummary: input.customSummary,
      customCategory: input.customCategory,
      customTone: input.customTone,
      details: input.details,
      actionLabel: input.actionLabel,
      actionUrl: input.actionUrl,
      securityUrl: `${this.mailWebBaseUrl()}/settings?tab=security`,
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
          name: sanitizeMailHeader(settings.fromName) || 'ICEDR',
          address: settings.fromEmail,
        },
        replyTo: settings.replyTo || undefined,
        subject: sanitizeMailHeader(message.subject),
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

  private buildMailFooter(
    siteName: string,
    locale: MailLocale,
    hasReplyTo = false,
  ) {
    return buildMailFooterContent({
      siteName,
      baseUrl: this.mailWebBaseUrl(),
      locale,
      hasReplyTo,
    });
  }

  private mailWebBaseUrl() {
    const origin =
      this.config.get<string>('api.corsOrigin') ?? 'http://localhost:13000';
    return origin.trim().replace(/\/$/, '') || 'http://localhost:13000';
  }
}
