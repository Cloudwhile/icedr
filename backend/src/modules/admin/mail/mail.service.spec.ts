import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import nodemailer from 'nodemailer';
import { MailService } from './mail.service';
import {
  detectLoginAnomaly,
  formatFriendlyDeviceLabel,
  resolveGeoLocationFromHeaders,
} from './mail-templates';

jest.mock('nodemailer', () => ({
  __esModule: true,
  default: {
    createTransport: jest.fn(),
  },
}));

describe('MailService', () => {
  const settings = {
    enabled: true,
    providerPreset: 'custom' as const,
    host: 'smtp.example.com',
    port: 587,
    securityMode: 'starttls' as const,
    secure: false,
    username: 'mailer',
    password: 'secret',
    authMethod: 'auto' as const,
    ehloDomain: '',
    fromName: 'Mail Sender',
    fromEmail: 'noreply@example.com',
    envelopeFrom: '',
    replyTo: '',
    verifiedAt: null,
  };

  function createService(
    configured = true,
    hostResolver: (
      hostname: string,
    ) => Promise<Array<{ address: string; family: number }>> = () =>
      Promise.resolve([{ address: '203.0.113.10', family: 4 }]),
    options?: {
      production?: boolean;
      overrideSettings?: Partial<typeof settings>;
    },
  ) {
    const activeSettings = {
      ...settings,
      ...(options?.overrideSettings ?? {}),
    };
    const sendMail = jest.fn(() => Promise.resolve());
    const verify = jest.fn(() => Promise.resolve(true));
    const close = jest.fn();
    jest.mocked(nodemailer.createTransport).mockReturnValue({
      sendMail,
      verify,
      close,
    } as never);
    const settingsService = {
      getMailSettings: jest.fn(() => Promise.resolve(activeSettings)),
      previewMailSettings: jest.fn(
        (
          draft: Partial<typeof settings>,
          base?: typeof settings,
        ): Promise<typeof settings> =>
          Promise.resolve({ ...(base ?? activeSettings), ...draft }),
      ),
      mailTransportChanged: jest.fn(
        (left: typeof settings, right: typeof settings) =>
          left.host !== right.host ||
          left.port !== right.port ||
          left.securityMode !== right.securityMode ||
          left.fromEmail !== right.fromEmail,
      ),
      toMailResponse: jest.fn((value: typeof settings) => {
        const { password, ...rest } = value;
        return {
          ...rest,
          configured,
          passwordConfigured: Boolean(password),
        };
      }),
      mailConfigured: jest.fn(() => configured),
      markMailVerified: jest.fn(() =>
        Promise.resolve({
          enabled: activeSettings.enabled,
          providerPreset: activeSettings.providerPreset,
          host: activeSettings.host,
          port: activeSettings.port,
          securityMode: activeSettings.securityMode,
          secure: activeSettings.secure,
          username: activeSettings.username,
          authMethod: activeSettings.authMethod,
          ehloDomain: activeSettings.ehloDomain,
          fromName: activeSettings.fromName,
          fromEmail: activeSettings.fromEmail,
          envelopeFrom: activeSettings.envelopeFrom,
          replyTo: activeSettings.replyTo,
          configured: true,
          passwordConfigured: Boolean(activeSettings.password),
          verifiedAt: new Date(0).toISOString(),
        }),
      ),
      getPublicSiteSettings: jest.fn(() =>
        Promise.resolve({
          siteName: 'Northstar',
          authLogoDataUrl: null,
        }),
      ),
    };
    const config = {
      get: jest.fn((key: string) => {
        if (key === 'api.corsOrigin') return 'https://drive.example.com';
        if (key === 'app.production') return Boolean(options?.production);
        return undefined;
      }),
    };
    return {
      service: new MailService(
        settingsService as never,
        config as never,
        hostResolver,
      ),
      sendMail,
      verify,
      close,
      settingsService,
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('verifies the current SMTP transport without sending a message and closes the transporter', async () => {
    const { service, sendMail, verify, close } = createService();

    await expect(service.verifyCurrentTransport()).resolves.toBeUndefined();

    expect(verify).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(sendMail).not.toHaveBeenCalled();
    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionTimeout: 2_000,
        greetingTimeout: 2_000,
        host: '203.0.113.10',
        name: 'example.com',
        requireTLS: true,
        servername: settings.host,
        tls: {
          minVersion: 'TLSv1.2',
          rejectUnauthorized: true,
          servername: settings.host,
        },
        socketTimeout: 3_000,
      }),
    );
  });

  it('supports draft transport verification and draft test emails without marking saved settings verified', async () => {
    const { service, verify, sendMail, close, settingsService } =
      createService();

    const verifyResult = await service.verifyTransportSettings({
      host: 'smtp.mx.cloudflare.net',
      port: 465,
      securityMode: 'tls',
      secure: true,
      username: 'api_token',
      password: 'cf-token',
    });
    expect(verifyResult).toMatchObject({
      ok: true,
      isDraft: true,
      host: 'smtp.mx.cloudflare.net',
      port: 465,
      securityMode: 'tls',
      authenticated: true,
    });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);

    const testResult = await service.sendTestMessage('admin@example.com', {
      locale: 'zh',
      draft: {
        host: 'smtp.mx.cloudflare.net',
        port: 465,
        securityMode: 'tls',
        secure: true,
      },
    });
    expect(settingsService.markMailVerified).not.toHaveBeenCalled();
    expect(testResult.testResult.isDraft).toBe(true);
    const sent = sendMail.mock.calls[0][0];
    expect(sent.subject).toBe('Northstar SMTP 连通性测试');
    expect(sent.headers).toEqual({
      'Auto-Submitted': 'auto-generated',
      'X-Auto-Response-Suppress': 'OOF, AutoReply',
      'Content-Language': 'zh-CN',
    });
    expect(sent.messageId).toMatch(/^<[^@]+@example\.com>$/);
    expect(sent.envelope).toEqual({
      from: 'noreply@example.com',
      to: 'admin@example.com',
    });
  });

  it('blocks unencrypted securityMode none to public hosts in production while permitting private relays', async () => {
    const publicSvc = createService(
      true,
      () => Promise.resolve([{ address: '203.0.113.10', family: 4 }]),
      {
        production: true,
        overrideSettings: {
          host: 'relay.public.example',
          port: 25,
          securityMode: 'none',
          secure: false,
          username: '',
          password: '',
        },
      },
    );
    let blockedError: unknown;
    try {
      await publicSvc.service.verifyCurrentTransport();
    } catch (error) {
      blockedError = error;
    }
    expect(blockedError).toBeInstanceOf(BadRequestException);
    expect((blockedError as BadRequestException).getResponse()).toMatchObject({
      code: 'MAIL_PLAINTEXT_PUBLIC_FORBIDDEN',
    });
    expect(nodemailer.createTransport).not.toHaveBeenCalled();

    const privateSvc = createService(
      true,
      () => Promise.resolve([{ address: '10.0.0.25', family: 4 }]),
      {
        production: true,
        overrideSettings: {
          host: 'postfix.internal',
          port: 25,
          securityMode: 'none',
          secure: false,
          username: '',
          password: '',
        },
      },
    );
    await expect(
      privateSvc.service.verifyCurrentTransport(),
    ).resolves.toBeUndefined();
    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: '10.0.0.25',
        ignoreTLS: true,
        secure: false,
      }),
    );
  });

  it('rejects SMTP hostnames resolving to blocked cloud metadata addresses before connecting', async () => {
    const { service } = createService(true, () =>
      Promise.resolve([{ address: '169.254.169.254', family: 4 }]),
    );

    await expect(service.verifyCurrentTransport()).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  it('sends a branded SMTP test message and returns safe settings without a password', async () => {
    const { service, sendMail, settingsService } = createService();

    const response = await service.sendTestMessage('admin@example.com');

    const message = sendMail.mock.calls[0][0];
    expect(message.to).toBe('admin@example.com');
    expect(message.from).toEqual({
      name: 'Mail Sender',
      address: 'noreply@example.com',
    });
    expect(message.subject).toBe('Northstar SMTP test');
    expect(message.text).toContain(
      'Northstar mail delivery is configured and ready.',
    );
    expect(message.html).toContain('<!DOCTYPE html>');
    expect(message.html).toContain(
      'Northstar mail delivery is configured and ready.',
    );
    expect(message.html).toContain('smtp.example.com');
    expect(settingsService.markMailVerified).toHaveBeenCalled();
    expect(response).not.toHaveProperty('password');
    expect(response.passwordConfigured).toBe(true);
  });

  it('rejects delivery when SMTP is not configured', async () => {
    const { service } = createService(false);

    await expect(
      service.sendShareAccessCode({
        email: 'reviewer@example.com',
        code: '123456',
        expiresAt: new Date(0).toISOString(),
        shareTitle: 'Roadmap',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('sends a branded share access code with the configured site name', async () => {
    const { service, sendMail } = createService();

    await service.sendShareAccessCode({
      email: 'reviewer@example.com',
      code: '123456',
      expiresAt: new Date(0).toISOString(),
      shareTitle: 'Roadmap',
    });

    const message = sendMail.mock.calls[0][0];
    expect(message.subject).toBe('Your Northstar access code for Roadmap');
    expect(message.text).toContain('Your Northstar access code is 123456.');
    expect(message.html).toContain('<!DOCTYPE html>');
    expect(message.html).toContain('Your Northstar access code is:');
    expect(message.html).toContain('123456');
    expect(message.html).toContain('Roadmap');
  });

  it('sends an English password reset code email with branded HTML', async () => {
    const { service, sendMail } = createService();

    await service.sendPasswordReset({
      email: 'user@example.com',
      code: 'A1B2C3',
      expiresAt: '2026-05-26T12:00:00.000Z',
      expiresInMinutes: 15,
      locale: 'en',
    });

    const message = sendMail.mock.calls[0][0];
    expect(message.subject).toBe('Northstar password reset request');
    expect(message.text).toContain('A1B2C3');
    expect(message.text).toContain('valid for 15 minutes');
    expect(message.text).toContain('Do not share this code with anyone.');
    expect(message.html).toContain('<!DOCTYPE html>');
    expect(message.html).toContain('Verification code');
    expect(message.html).toContain('A1B2C3');
    expect(message.html).toContain('15 minutes');
    expect(message.html).toContain('Security notes');
    expect(message.html).toContain('Copyright');
    expect(message.html).toContain('User Agreement');
    expect(message.html).toContain('https://drive.example.com/terms');
    expect(message.html).toContain('Privacy Policy');
    expect(message.html).not.toContain('2026-05-26T12:00:00.000Z');
  });

  it('sends a Chinese password reset code email and escapes HTML values', async () => {
    const { service, sendMail, settingsService } = createService();
    settingsService.getPublicSiteSettings.mockResolvedValue({
      siteName: 'Cloud <Portal>',
      authLogoDataUrl: null,
    });

    await service.sendPasswordReset({
      email: 'user@example.com',
      code: '<A&1>',
      expiresAt: '2026-05-26T12:00:00.000Z',
      expiresInMinutes: 15,
      locale: 'zh',
    });

    const message = sendMail.mock.calls[0][0];
    expect(message.subject).toBe('Cloud <Portal> 密码重置请求');
    expect(message.text).toContain('<A&1>');
    expect(message.text).toContain('15 分钟内有效');
    expect(message.text).toContain('请勿将验证码告诉任何人。');
    expect(message.html).toContain('Cloud &lt;Portal&gt;');
    expect(message.html).toContain('&lt;A&amp;1&gt;');
    expect(message.html).toContain('验证码');
    expect(message.html).toContain('15 分钟');
    expect(message.html).toContain('注意事项');
    expect(message.html).toContain('Copyright');
    expect(message.html).toContain('用户协议');
    expect(message.html).toContain('https://drive.example.com/terms');
    expect(message.html).toContain('隐私政策');
    expect(message.html).not.toContain('<A&1>');
    expect(message.html).not.toContain('2026-05-26T12:00:00.000Z');
  });

  it('sends an unusual-login security alert highlighting new IP and new device', async () => {
    const { service, sendMail } = createService();

    await service.sendSecurityNotification({
      email: 'alice@example.com',
      event: 'unusual-login',
      locale: 'zh',
      occurredAt: '2026-12-04T13:30:00.000Z',
      deviceName:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      ipAddress: '198.51.100.42',
      location: 'Tokyo, Japan',
      authMethod: 'local',
      anomalyReason: 'new-ip-and-device',
      previousIpAddress: '203.0.113.8',
      previousDeviceName: 'Windows · Edge',
    });

    const message = sendMail.mock.calls[0][0];
    expect(message.subject).toBe('Northstar: 检测到异地或新设备登录');
    expect(message.html).toContain('异地登录预警');
    expect(message.html).toContain('macOS · Chrome');
    expect(message.html).toContain('198.51.100.42');
    expect(message.html).toContain('Tokyo, Japan');
    expect(message.html).toContain('203.0.113.8');
    expect(message.html).toContain(
      'https://drive.example.com/settings?tab=security',
    );
    expect(message.html).not.toContain('Mozilla/5.0');
  });

  it('sends login verification and sensitive security verification code emails', async () => {
    const { service, sendMail } = createService();

    await service.sendLoginVerificationCode({
      email: 'alice@example.com',
      code: '849201',
      expiresInMinutes: 10,
      locale: 'zh',
      occurredAt: '2026-12-04T13:30:00.000Z',
      deviceName: 'Windows · Edge',
      ipAddress: '198.51.100.99',
      location: 'Singapore',
      reason: 'unusual-location',
    });

    await service.sendSecurityVerificationCode({
      email: 'alice@example.com',
      purpose: 'Remove Passkey',
      code: 'K9P2M4',
      expiresInMinutes: 10,
      locale: 'en',
      occurredAt: '2026-12-04T13:35:00.000Z',
      deviceName: 'macOS · Safari',
      ipAddress: '198.51.100.99',
    });

    const loginCodeMsg = sendMail.mock.calls[0][0];
    expect(loginCodeMsg.subject).toBe('Northstar 请确认异地或新设备登录');
    expect(loginCodeMsg.html).toContain('849201');
    expect(loginCodeMsg.html).toContain('异地 / 新网络登录校验');
    expect(loginCodeMsg.html).toContain('Singapore');

    const secCodeMsg = sendMail.mock.calls[1][0];
    expect(secCodeMsg.subject).toBe('Northstar security verification');
    expect(secCodeMsg.html).toContain('K9P2M4');
    expect(secCodeMsg.html).toContain('Remove Passkey');
  });

  it('sends registration welcome and user event notification emails', async () => {
    const { service, sendMail } = createService();

    await service.sendRegistrationWelcome({
      email: 'newuser@example.com',
      displayName: '林晓',
      locale: 'zh',
      registeredAt: '2026-12-04T13:40:00.000Z',
      requiresEmailVerification: true,
    });

    await service.sendUserEventNotification({
      email: 'newuser@example.com',
      event: 'email-verified',
      locale: 'zh',
      occurredAt: '2026-12-04T13:45:00.000Z',
    });

    const welcomeMsg = sendMail.mock.calls[0][0];
    expect(welcomeMsg.subject).toBe('欢迎加入 Northstar');
    expect(welcomeMsg.html).toContain('林晓');
    expect(welcomeMsg.html).toContain('欢迎注册');
    expect(welcomeMsg.html).toContain('https://drive.example.com');

    const verifiedMsg = sendMail.mock.calls[1][0];
    expect(verifiedMsg.subject).toBe('Northstar: 邮箱地址已完成验证');
    expect(verifiedMsg.html).toContain('已激活完整通知保护');
  });

  it('parses devices, geo headers, and login anomalies accurately', () => {
    expect(
      formatFriendlyDeviceLabel(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
        'zh',
      ),
    ).toBe('Windows · Edge');
    expect(formatFriendlyDeviceLabel('YubiKey 5C', 'en')).toBe('YubiKey 5C');

    expect(
      resolveGeoLocationFromHeaders(
        (header) =>
          ({
            'cf-ipcity': 'Shanghai',
            'cf-ipcountry': 'CN',
          })[header],
      ),
    ).toBe('Shanghai, CN');

    expect(
      detectLoginAnomaly({
        previousIp: '203.0.113.1',
        previousDevice: 'Windows · Chrome',
        currentIp: '198.51.100.9',
        currentDevice: 'macOS · Safari',
        locale: 'en',
      }),
    ).toBe('new-ip-and-device');
    expect(
      detectLoginAnomaly({
        previousIp: '203.0.113.1',
        previousDevice: 'Windows · Chrome',
        currentIp: '198.51.100.9',
        currentDevice: 'Windows · Chrome',
        locale: 'en',
      }),
    ).toBe('new-ip');
    expect(
      detectLoginAnomaly({
        previousIp: '203.0.113.1',
        previousDevice: 'Windows · Chrome',
        currentIp: '203.0.113.1',
        currentDevice: 'Windows · Chrome',
        locale: 'en',
      }),
    ).toBeNull();
  });
});
