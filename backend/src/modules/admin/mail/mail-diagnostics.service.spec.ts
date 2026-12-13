import type { MailSettings } from '../settings/settings.dto';
import {
  MailDiagnosticsService,
  type MailDnsDiagnosticsResolver,
} from './mail-diagnostics.service';

describe('MailDiagnosticsService', () => {
  const baseSettings: MailSettings = {
    enabled: true,
    providerPreset: 'cloudflare-email',
    host: 'smtp.mx.cloudflare.net',
    port: 465,
    securityMode: 'tls',
    secure: true,
    username: 'api_token',
    password: 'cf-secret-token',
    authMethod: 'auto',
    ehloDomain: '',
    fromName: 'ICEDR',
    fromEmail: 'noreply@mail.example.com',
    envelopeFrom: '',
    replyTo: '',
    verifiedAt: null,
  };

  function createService(resolver: MailDnsDiagnosticsResolver) {
    const config = {
      get: jest.fn((key: string) =>
        key === 'api.corsOrigin' ? 'https://drive.example.com' : undefined,
      ),
    };
    return new MailDiagnosticsService(config as never, resolver);
  }

  it('passes transport, Cloudflare fixed username, MX, SPF, and organizational DMARC fallback checks', async () => {
    const service = createService({
      resolveMx: jest
        .fn()
        .mockResolvedValue([
          { exchange: 'route1.mx.cloudflare.net', priority: 10 },
        ]),
      resolveTxt: jest.fn((hostname: string) => {
        if (hostname === 'mail.example.com') {
          return Promise.resolve([
            ['v=spf1 include:_spf.mx.cloudflare.net ~all'],
          ]);
        }
        if (hostname === '_dmarc.mail.example.com') {
          return Promise.reject(
            Object.assign(new Error('ENODATA'), { code: 'ENODATA' }),
          );
        }
        if (hostname === '_dmarc.example.com') {
          return Promise.resolve([
            ['v=DMARC1; p=reject; rua=mailto:dmarc@example.com'],
          ]);
        }
        return Promise.resolve([]);
      }),
    });

    const report = await service.diagnose(baseSettings);

    expect(report.effectiveEhloDomain).toBe('mail.example.com');
    const byId = Object.fromEntries(
      report.checks.map((item) => [item.id, item]),
    );
    expect(byId['transport-security'].status).toBe('pass');
    expect(byId['provider-alignment'].status).toBe('pass');
    expect(byId['envelope-alignment'].status).toBe('pass');
    expect(byId['dns-mx'].status).toBe('pass');
    expect(byId['dns-spf'].status).toBe('pass');
    expect(byId['dns-dmarc'].status).toBe('pass');
    expect(byId['dns-dmarc'].target).toBe('_dmarc.example.com');
    expect(byId['dkim-advisory'].status).toBe('info');
  });

  it('flags RFC 7208 multiple SPF records, Cloudflare wrong port/username, and unaligned envelope domain', async () => {
    const service = createService({
      resolveMx: jest
        .fn()
        .mockRejectedValue(
          Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }),
        ),
      resolveTxt: jest.fn((hostname: string) => {
        if (hostname === 'bounce.other.org') {
          return Promise.resolve([
            ['v=spf1 include:a.example ~all'],
            ['v=spf1 include:b.example -all'],
          ]);
        }
        return Promise.resolve([['v=DMARC1; p=none']]);
      }),
    });

    const report = await service.diagnose({
      ...baseSettings,
      port: 587,
      securityMode: 'starttls',
      secure: false,
      username: 'wrong@example.com',
      envelopeFrom: 'bounces@bounce.other.org',
    });

    const byId = Object.fromEntries(
      report.checks.map((item) => [item.id, item]),
    );
    expect(byId['provider-alignment'].code).toBe('CLOUDFLARE_REQUIRES_TLS_465');
    expect(byId['envelope-alignment'].status).toBe('warn');
    expect(byId['dns-mx'].status).toBe('warn');
    expect(byId['dns-spf'].status).toBe('fail');
    expect(byId['dns-spf'].code).toBe('DNS_SPF_MULTIPLE');
    expect(byId['dns-dmarc'].status).toBe('warn');
    expect(byId['dns-dmarc'].code).toBe('DNS_DMARC_MONITOR_ONLY');
  });

  it('gracefully degrades DNS checks to unavailable without throwing on network errors', async () => {
    const service = createService({
      resolveMx: jest.fn().mockRejectedValue(new Error('EAI_AGAIN')),
      resolveTxt: jest.fn().mockRejectedValue(new Error('EAI_AGAIN')),
    });

    const report = await service.diagnose(baseSettings);
    const byId = Object.fromEntries(
      report.checks.map((item) => [item.id, item]),
    );
    expect(byId['dns-mx'].status).toBe('unavailable');
    expect(byId['dns-spf'].status).toBe('unavailable');
    expect(byId['dns-dmarc'].status).toBe('unavailable');
  });
});
