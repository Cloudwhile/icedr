import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import nodemailer from 'nodemailer';
import {
  isBlockedOutboundAddress,
  resolveValidatedOutboundAddresses,
} from '../../../common/security/outbound-http-policy';
import type {
  MailSettings,
  MailSettingsResponse,
  UpdateMailSettingsDto,
} from '../settings/settings.dto';
import { SettingsService } from '../settings/settings.service';
import { toSanitizedMailHttpException } from './mail-error-classifier';
import {
  normalizeMailAuthMethod,
  normalizeMailProviderPreset,
  type MailSecurityMode,
} from './mail-provider-presets';
import {
  assertSmtpHostNotBlocked,
  deriveEhloDomain,
  extractEmailDomain,
  isPrivateOrLoopbackAddress,
  normalizeRfcEmailAddress,
  normalizeSmtpHost,
  resolveMailSecurityMode,
} from './mail-rfc-validation';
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

export type MailVerifyResult = {
  ok: true;
  isDraft: boolean;
  host: string;
  port: number;
  securityMode: MailSecurityMode;
  ehloDomain: string;
  authenticated: boolean;
  latencyMs: number;
  verifiedAt: string | null;
};

export type MailTestDeliveryResult = MailSettingsResponse & {
  testResult: {
    isDraft: boolean;
    testedAt: string;
    latencyMs: number;
    messageId: string;
  };
};

type SendTestMessageOptions = {
  locale?: MailLocale;
  draft?: UpdateMailSettingsDto;
};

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

  async resolveEffectiveMailSettings(draft?: UpdateMailSettingsDto): Promise<{
    saved: MailSettings;
    effective: MailSettings;
    isDraft: boolean;
  }> {
    const saved = await this.settingsService.getMailSettings();
    if (!draft || Object.keys(draft).length === 0) {
      return { saved, effective: saved, isDraft: false };
    }
    const effective = await this.settingsService.previewMailSettings(
      draft,
      saved,
    );
    const transportChanged =
      typeof this.settingsService.mailTransportChanged === 'function'
        ? this.settingsService.mailTransportChanged(saved, effective)
        : true;
    const isDraft = transportChanged || saved.enabled !== effective.enabled;
    return { saved, effective, isDraft };
  }

  async resolveSettingsForDiagnostics(
    draft?: UpdateMailSettingsDto,
  ): Promise<MailSettings> {
    const saved = await this.settingsService.getMailSettings();
    if (!draft || Object.keys(draft).length === 0) {
      return saved;
    }
    try {
      return await this.settingsService.previewMailSettings(draft, saved);
    } catch {
      const resolvedSecurity = resolveMailSecurityMode({
        securityMode: draft.securityMode,
        secure: draft.secure,
        fallbackMode: this.effectiveSecurityMode(saved),
      });
      const host = (draft.host ?? saved.host).trim();
      return {
        ...saved,
        enabled: draft.enabled ?? saved.enabled,
        providerPreset:
          draft.providerPreset !== undefined
            ? normalizeMailProviderPreset(draft.providerPreset, host)
            : saved.providerPreset,
        host,
        port: draft.port ?? saved.port,
        securityMode: resolvedSecurity.securityMode,
        secure: resolvedSecurity.secure,
        username: (draft.username ?? saved.username).trim(),
        password: draft.clearPassword
          ? ''
          : draft.password === undefined || draft.password === ''
            ? (saved.password ?? '')
            : draft.password,
        authMethod:
          draft.authMethod !== undefined
            ? normalizeMailAuthMethod(draft.authMethod)
            : saved.authMethod,
        ehloDomain: (draft.ehloDomain ?? saved.ehloDomain).trim(),
        fromName: (draft.fromName ?? saved.fromName).trim() || 'ICEDR',
        fromEmail: (draft.fromEmail ?? saved.fromEmail).trim().toLowerCase(),
        envelopeFrom:
          draft.envelopeFrom === undefined
            ? saved.envelopeFrom
            : draft.envelopeFrom === null
              ? ''
              : draft.envelopeFrom.trim().toLowerCase(),
        replyTo:
          draft.replyTo === undefined
            ? saved.replyTo
            : draft.replyTo === null
              ? ''
              : draft.replyTo.trim().toLowerCase(),
      };
    }
  }

  async verifyTransportSettings(
    draft?: UpdateMailSettingsDto,
  ): Promise<MailVerifyResult> {
    const { saved, effective, isDraft } =
      await this.resolveEffectiveMailSettings(draft);
    if (!this.settingsService.mailConfigured(effective)) {
      throw new ServiceUnavailableException({
        code: 'MAIL_NOT_CONFIGURED',
        message: 'Mail delivery is not configured',
      });
    }
    const securityMode = this.effectiveSecurityMode(effective);
    const target = await this.resolveAllowedMailTarget(
      effective.host,
      securityMode,
    );
    const ehloDomain = deriveEhloDomain({
      ehloDomain: effective.ehloDomain,
      envelopeFrom: effective.envelopeFrom,
      fromEmail: effective.fromEmail,
      fallbackOrigin: this.mailWebBaseUrl(),
    });
    const startedAt = Date.now();
    const transporter = this.createSmtpTransport(effective, target, {
      connectionTimeout: 4_000,
      greetingTimeout: 4_000,
      socketTimeout: 6_000,
    });
    try {
      await transporter.verify();
      return {
        ok: true,
        isDraft,
        host: target.servername ?? target.connectHost,
        port: effective.port,
        securityMode,
        ehloDomain,
        authenticated:
          securityMode !== 'none' &&
          Boolean(effective.username && effective.password),
        latencyMs: Math.max(0, Date.now() - startedAt),
        verifiedAt: saved.verifiedAt,
      };
    } catch (error) {
      this.logger.warn(
        `Mail transport verification failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw toSanitizedMailHttpException(error, 'verify');
    } finally {
      this.closeTransportSafely(transporter);
    }
  }

  async sendTestMessage(
    recipientEmail: string,
    localeOrOptions: MailLocale | SendTestMessageOptions = 'en',
  ): Promise<MailTestDeliveryResult> {
    const options: SendTestMessageOptions =
      typeof localeOrOptions === 'string'
        ? { locale: localeOrOptions }
        : localeOrOptions;
    const locale = options.locale ?? 'en';
    const normalizedRecipient = normalizeRfcEmailAddress(
      recipientEmail,
      'Recipient email',
    );
    const [{ saved, effective, isDraft }, siteName] = await Promise.all([
      this.resolveEffectiveMailSettings(options.draft),
      this.resolveSiteName(),
    ]);
    const securityMode = this.effectiveSecurityMode(effective);
    const testedAt = new Date().toISOString();
    const content = renderSmtpTestMail({
      siteName,
      recipientEmail: normalizedRecipient,
      smtpHost: effective.host,
      smtpPort: effective.port,
      securityMode,
      fromEmail: effective.fromEmail,
      testedAt,
      isDraft,
      locale,
      footer: this.buildMailFooter(
        siteName,
        locale,
        Boolean(effective.replyTo?.trim()),
      ),
    });
    const startedAt = Date.now();
    const { messageId } = await this.sendWithSettings(effective, {
      to: normalizedRecipient,
      subject: content.subject,
      text: content.text,
      html: content.html,
      locale,
    });
    const latencyMs = Math.max(0, Date.now() - startedAt);
    const responseSettings = isDraft
      ? this.settingsService.toMailResponse(saved)
      : await this.settingsService.markMailVerified(saved);
    return {
      ...responseSettings,
      testResult: {
        isDraft,
        testedAt,
        latencyMs,
        messageId,
      },
    };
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
      throw new ServiceUnavailableException({
        code: 'MAIL_NOT_CONFIGURED',
        message: 'Mail delivery is not configured',
      });
    }
    const securityMode = this.effectiveSecurityMode(settings);
    const target = await this.resolveAllowedMailTarget(
      settings.host,
      securityMode,
    );
    const transporter = this.createSmtpTransport(settings, target, {
      connectionTimeout: 2_000,
      greetingTimeout: 2_000,
      socketTimeout: 3_000,
    });
    try {
      await transporter.verify();
    } catch (error) {
      this.logger.warn(
        `Mail transport check failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw toSanitizedMailHttpException(error, 'verify');
    } finally {
      this.closeTransportSafely(transporter);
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
      locale,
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
      locale: input.locale,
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
      locale: input.locale,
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
      locale: input.locale,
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
      locale: input.locale,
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
      locale: input.locale,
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
      locale: input.locale,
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
      locale: input.locale,
    });
  }

  async sendMail(message: {
    to: string;
    subject: string;
    text: string;
    html?: string;
    locale?: MailLocale;
    autoSubmitted?: 'auto-generated' | 'auto-replied' | 'no';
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
      locale?: MailLocale;
      autoSubmitted?: 'auto-generated' | 'auto-replied' | 'no';
    },
  ): Promise<{ messageId: string }> {
    if (!this.settingsService.mailConfigured(settings)) {
      throw new ServiceUnavailableException({
        code: 'MAIL_NOT_CONFIGURED',
        message: 'Mail delivery is not configured',
      });
    }
    const securityMode = this.effectiveSecurityMode(settings);
    const recipientAddress = normalizeRfcEmailAddress(
      message.to,
      'Recipient email',
    );
    const target = await this.resolveAllowedMailTarget(
      settings.host,
      securityMode,
    );
    const fromDomain =
      extractEmailDomain(settings.fromEmail) || 'localhost.localdomain';
    const messageId = `<${randomUUID()}@${fromDomain}>`;
    const envelopeFrom = settings.envelopeFrom?.trim() || settings.fromEmail;
    const locale = message.locale ?? 'en';
    const transporter = this.createSmtpTransport(settings, target, {
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 10_000,
    });

    try {
      await transporter.sendMail({
        to: recipientAddress,
        from: {
          name: sanitizeMailHeader(settings.fromName) || 'ICEDR',
          address: settings.fromEmail,
        },
        envelope: {
          from: envelopeFrom,
          to: recipientAddress,
        },
        replyTo: settings.replyTo || undefined,
        subject: sanitizeMailHeader(message.subject),
        text: message.text,
        html: message.html,
        date: new Date(),
        messageId,
        headers: {
          'Auto-Submitted': message.autoSubmitted ?? 'auto-generated',
          'X-Auto-Response-Suppress': 'OOF, AutoReply',
          'Content-Language': locale === 'zh' ? 'zh-CN' : 'en',
        },
      });
      return { messageId };
    } catch (error) {
      this.logger.warn(
        `Mail delivery failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw toSanitizedMailHttpException(error, 'send');
    } finally {
      this.closeTransportSafely(transporter);
    }
  }

  private createSmtpTransport(
    settings: MailSettings,
    target: { connectHost: string; servername?: string },
    timeouts: {
      connectionTimeout: number;
      greetingTimeout: number;
      socketTimeout: number;
    },
  ) {
    const securityMode = this.effectiveSecurityMode(settings);
    const hasAuth =
      securityMode !== 'none' &&
      Boolean(settings.username && settings.password);
    const ehloDomain = deriveEhloDomain({
      ehloDomain: settings.ehloDomain,
      envelopeFrom: settings.envelopeFrom,
      fromEmail: settings.fromEmail,
      fallbackOrigin: this.mailWebBaseUrl(),
    });
    const authMethod =
      settings.authMethod && settings.authMethod !== 'auto'
        ? settings.authMethod
        : undefined;

    return nodemailer.createTransport({
      host: target.connectHost,
      port: settings.port,
      name: ehloDomain,
      secure: securityMode === 'tls',
      ...(securityMode === 'starttls' ? { requireTLS: true } : {}),
      ...(securityMode === 'none' ? { ignoreTLS: true } : {}),
      ...(target.servername ? { servername: target.servername } : {}),
      ...(securityMode !== 'none'
        ? {
            tls: {
              minVersion: 'TLSv1.2',
              rejectUnauthorized: true,
              ...(target.servername ? { servername: target.servername } : {}),
            },
          }
        : {}),
      ...(hasAuth
        ? {
            auth: {
              user: settings.username,
              pass: settings.password,
            },
            ...(authMethod ? { authMethod } : {}),
          }
        : {}),
      connectionTimeout: timeouts.connectionTimeout,
      greetingTimeout: timeouts.greetingTimeout,
      socketTimeout: timeouts.socketTimeout,
    } as nodemailer.TransportOptions);
  }

  private closeTransportSafely(
    transporter: ReturnType<typeof nodemailer.createTransport>,
  ) {
    try {
      if (typeof transporter.close === 'function') {
        transporter.close();
      }
    } catch {
      // Ignore cleanup errors on already-closed sockets
    }
  }

  private effectiveSecurityMode(settings: MailSettings): MailSecurityMode {
    if (
      settings.securityMode === 'tls' ||
      settings.securityMode === 'starttls' ||
      settings.securityMode === 'none'
    ) {
      return settings.securityMode;
    }
    return settings.secure ? 'tls' : 'starttls';
  }

  private async resolveAllowedMailTarget(
    host: string,
    securityMode: MailSecurityMode,
  ): Promise<{
    connectHost: string;
    servername?: string;
  }> {
    const normalized = normalizeSmtpHost(host);
    if (!normalized) {
      throw new BadRequestException({
        code: 'MAIL_HOST_REQUIRED',
        message: 'SMTP host is required',
      });
    }
    assertSmtpHostNotBlocked(normalized);
    const production = Boolean(this.config.get<boolean>('app.production'));

    if (isIP(normalized) !== 0) {
      if (
        production &&
        securityMode === 'none' &&
        !isPrivateOrLoopbackAddress(normalized)
      ) {
        throw new BadRequestException({
          code: 'MAIL_PLAINTEXT_PUBLIC_FORBIDDEN',
          message:
            'Unencrypted SMTP (securityMode: none) in production is only permitted for private or loopback relays (RFC 8314)',
        });
      }
      return { connectHost: normalized };
    }
    try {
      const addresses = await this.resolveOutboundHost(normalized);
      const selected = addresses[0];
      if (
        !selected?.address ||
        addresses.some((entry) => isBlockedOutboundAddress(entry.address))
      ) {
        throw new BadRequestException({
          code: 'MAIL_HOST_BLOCKED',
          message: 'SMTP host points to a blocked internal or metadata address',
        });
      }
      if (
        production &&
        securityMode === 'none' &&
        !addresses.every((entry) => isPrivateOrLoopbackAddress(entry.address))
      ) {
        throw new BadRequestException({
          code: 'MAIL_PLAINTEXT_PUBLIC_FORBIDDEN',
          message:
            'Unencrypted SMTP (securityMode: none) in production is only permitted for private or loopback relays (RFC 8314)',
        });
      }
      return {
        connectHost: selected.address,
        servername: normalized,
      };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: unknown }).code === 'EHOSTUNREACH'
      ) {
        throw new BadRequestException({
          code: 'MAIL_HOST_BLOCKED',
          message: 'SMTP host points to a blocked internal or metadata address',
        });
      }
      throw toSanitizedMailHttpException(error, 'send');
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
