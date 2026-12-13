import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MxRecord } from 'node:dns';
import { resolveMx, resolveTxt } from 'node:dns/promises';
import type { MailSettings } from '../settings/settings.dto';
import { MAIL_PROVIDER_PRESET_MAP } from './mail-provider-presets';
import {
  deriveEhloDomain,
  extractEmailDomain,
  getOrganizationalDomain,
} from './mail-rfc-validation';

export const MAIL_DNS_DIAGNOSTICS_RESOLVER = 'MAIL_DNS_DIAGNOSTICS_RESOLVER';

export type MailDnsDiagnosticsResolver = {
  resolveMx: (hostname: string) => Promise<MxRecord[]>;
  resolveTxt: (hostname: string) => Promise<string[][]>;
};

export type MailDiagnosticStatus =
  | 'pass'
  | 'warn'
  | 'fail'
  | 'info'
  | 'unavailable';

export type MailDiagnosticCheckId =
  | 'transport-security'
  | 'provider-alignment'
  | 'envelope-alignment'
  | 'ehlo-fqdn'
  | 'dns-mx'
  | 'dns-spf'
  | 'dns-dmarc'
  | 'dkim-advisory';

export type MailDiagnosticCheck = {
  id: MailDiagnosticCheckId;
  status: MailDiagnosticStatus;
  code: string;
  summary: string;
  target?: string;
  record?: string;
};

export type MailDiagnosticsReport = {
  checkedAt: string;
  fromDomain: string | null;
  envelopeDomain: string | null;
  effectiveEhloDomain: string;
  checks: MailDiagnosticCheck[];
};

const dnsLookupTimeoutMs = 2_500;

@Injectable()
export class MailDiagnosticsService {
  private readonly dnsResolver: MailDnsDiagnosticsResolver;

  constructor(
    private readonly config: ConfigService,
    @Optional()
    @Inject(MAIL_DNS_DIAGNOSTICS_RESOLVER)
    dnsResolver?: MailDnsDiagnosticsResolver,
  ) {
    this.dnsResolver = dnsResolver ?? { resolveMx, resolveTxt };
  }

  async diagnose(settings: MailSettings): Promise<MailDiagnosticsReport> {
    const fallbackOrigin =
      this.config.get<string>('api.corsOrigin') ??
      this.config.get<string>('api.publicBaseUrl') ??
      '';
    const effectiveEhloDomain = deriveEhloDomain({
      ehloDomain: settings.ehloDomain,
      envelopeFrom: settings.envelopeFrom,
      fromEmail: settings.fromEmail,
      fallbackOrigin,
    });
    const fromDomain = extractEmailDomain(settings.fromEmail) || null;
    const envelopeDomain =
      extractEmailDomain(settings.envelopeFrom || settings.fromEmail) || null;

    const checks: MailDiagnosticCheck[] = [
      this.checkTransportSecurity(settings),
      this.checkProviderAlignment(settings),
      this.checkEnvelopeAlignment(fromDomain, envelopeDomain),
      {
        id: 'ehlo-fqdn',
        status:
          effectiveEhloDomain === 'localhost.localdomain' ? 'warn' : 'pass',
        code:
          effectiveEhloDomain === 'localhost.localdomain'
            ? 'EHLO_FALLBACK_LOCALHOST'
            : 'EHLO_FQDN_READY',
        summary:
          effectiveEhloDomain === 'localhost.localdomain'
            ? 'EHLO falls back to localhost.localdomain; configure a valid sender domain or custom EHLO FQDN.'
            : `EHLO client identity will present ${effectiveEhloDomain} (RFC 5321).`,
        target: effectiveEhloDomain,
      },
    ];

    if (fromDomain) {
      const [mxCheck, spfCheck, dmarcCheck] = await Promise.all([
        this.checkMxRecord(fromDomain),
        this.checkSpfRecord(envelopeDomain ?? fromDomain),
        this.checkDmarcRecord(fromDomain),
      ]);
      checks.push(mxCheck, spfCheck, dmarcCheck);
    } else {
      checks.push(
        {
          id: 'dns-mx',
          status: 'unavailable',
          code: 'SENDER_DOMAIN_MISSING',
          summary: 'Configure a sender email address to check MX records.',
        },
        {
          id: 'dns-spf',
          status: 'unavailable',
          code: 'SENDER_DOMAIN_MISSING',
          summary: 'Configure a sender email address to check SPF records.',
        },
        {
          id: 'dns-dmarc',
          status: 'unavailable',
          code: 'SENDER_DOMAIN_MISSING',
          summary: 'Configure a sender email address to check DMARC records.',
        },
      );
    }

    checks.push({
      id: 'dkim-advisory',
      status: 'info',
      code: 'DKIM_VERIFY_IN_PROVIDER',
      summary:
        'DKIM selectors are provider-specific (RFC 6376); confirm DKIM signing is active in your SMTP provider console.',
      ...(fromDomain ? { target: fromDomain } : {}),
    });

    return {
      checkedAt: new Date().toISOString(),
      fromDomain,
      envelopeDomain,
      effectiveEhloDomain,
      checks,
    };
  }

  private checkTransportSecurity(settings: MailSettings): MailDiagnosticCheck {
    if (settings.securityMode === 'tls') {
      return {
        id: 'transport-security',
        status: 'pass',
        code: 'TRANSPORT_IMPLICIT_TLS',
        summary: `Implicit TLS (TLSv1.2+) on port ${settings.port} complies with RFC 8314.`,
        target: `${settings.host || 'smtp'}:${settings.port}`,
      };
    }
    if (settings.securityMode === 'starttls') {
      return {
        id: 'transport-security',
        status: 'pass',
        code: 'TRANSPORT_MANDATORY_STARTTLS',
        summary: `Mandatory STARTTLS (TLSv1.2+) on port ${settings.port} complies with RFC 6409 / RFC 8314.`,
        target: `${settings.host || 'smtp'}:${settings.port}`,
      };
    }
    return {
      id: 'transport-security',
      status: 'warn',
      code: 'TRANSPORT_CLEARTEXT_INTERNAL_ONLY',
      summary:
        'Encryption is disabled (none). Permitted only for unauthenticated private/loopback relays in production (RFC 8314).',
      target: `${settings.host || 'smtp'}:${settings.port}`,
    };
  }

  private checkProviderAlignment(settings: MailSettings): MailDiagnosticCheck {
    const presetSpec = MAIL_PROVIDER_PRESET_MAP[settings.providerPreset];
    if (
      presetSpec?.requiresImplicitTls465 &&
      (settings.securityMode !== 'tls' || settings.port !== 465)
    ) {
      return {
        id: 'provider-alignment',
        status: 'warn',
        code: 'CLOUDFLARE_REQUIRES_TLS_465',
        summary:
          'Cloudflare Email Service only supports implicit TLS on port 465 (STARTTLS 587 and port 25 are unsupported).',
        target: settings.host || presetSpec.defaultHost,
      };
    }

    if (
      presetSpec?.fixedUsername &&
      settings.username.trim() &&
      settings.username.trim() !== presetSpec.fixedUsername
    ) {
      return {
        id: 'provider-alignment',
        status: 'warn',
        code: 'PROVIDER_FIXED_USERNAME_MISMATCH',
        summary: `This provider expects literal SMTP username "${presetSpec.fixedUsername}".`,
        target: presetSpec.fixedUsername,
      };
    }

    const fromEmail = settings.fromEmail.trim().toLowerCase();
    const username = settings.username.trim().toLowerCase();
    const usernameLooksLikeEmail = username.includes('@');
    if (
      !presetSpec?.fixedUsername &&
      fromEmail &&
      usernameLooksLikeEmail &&
      fromEmail !== username &&
      (presetSpec?.strictSenderMatchesUsername ||
        extractEmailDomain(fromEmail) !== extractEmailDomain(username))
    ) {
      return {
        id: 'provider-alignment',
        status: 'warn',
        code: 'SENDER_USERNAME_MISMATCH',
        summary:
          'Sender email differs from SMTP login account; many providers reject mismatched senders with SMTP 553.',
        target: `${fromEmail} vs ${username}`,
      };
    }

    return {
      id: 'provider-alignment',
      status: 'pass',
      code: 'PROVIDER_ALIGNMENT_OK',
      summary: 'SMTP provider settings and sender identity look consistent.',
    };
  }

  private checkEnvelopeAlignment(
    fromDomain: string | null,
    envelopeDomain: string | null,
  ): MailDiagnosticCheck {
    if (!fromDomain || !envelopeDomain) {
      return {
        id: 'envelope-alignment',
        status: 'info',
        code: 'ENVELOPE_ALIGNMENT_PENDING',
        summary:
          'Enter a sender email address to check RFC 7489 SPF domain alignment.',
      };
    }
    if (fromDomain === envelopeDomain) {
      return {
        id: 'envelope-alignment',
        status: 'pass',
        code: 'ENVELOPE_EXACT_ALIGNMENT',
        summary: `Header From and Envelope MAIL FROM share exact domain ${fromDomain}.`,
        target: fromDomain,
      };
    }
    const fromOrg = getOrganizationalDomain(fromDomain);
    const envOrg = getOrganizationalDomain(envelopeDomain);
    if (fromOrg && fromOrg === envOrg) {
      return {
        id: 'envelope-alignment',
        status: 'pass',
        code: 'ENVELOPE_RELAXED_ALIGNMENT',
        summary: `Header From (${fromDomain}) and Envelope MAIL FROM (${envelopeDomain}) share organizational domain ${fromOrg} (relaxed DMARC alignment).`,
        target: `${fromDomain} / ${envelopeDomain}`,
      };
    }
    return {
      id: 'envelope-alignment',
      status: 'warn',
      code: 'ENVELOPE_UNALIGNED',
      summary: `Envelope MAIL FROM (${envelopeDomain}) is not aligned with Header From (${fromDomain}); strict DMARC SPF alignment may fail.`,
      target: `${fromDomain} / ${envelopeDomain}`,
    };
  }

  private async checkMxRecord(domain: string): Promise<MailDiagnosticCheck> {
    try {
      const records = await this.withTimeout(
        this.dnsResolver.resolveMx(domain),
      );
      if (records.length === 0) {
        return {
          id: 'dns-mx',
          status: 'warn',
          code: 'DNS_MX_MISSING',
          summary: `No MX records found for ${domain}; bounce handling and reputation checks may be affected (RFC 5321).`,
          target: domain,
        };
      }
      const sorted = [...records].sort((a, b) => a.priority - b.priority);
      const primary = sorted[0]?.exchange ?? '';
      return {
        id: 'dns-mx',
        status: 'pass',
        code: 'DNS_MX_FOUND',
        summary: `Found ${records.length} MX record(s) for ${domain}.`,
        target: domain,
        record: primary,
      };
    } catch (error) {
      return this.toDnsErrorCheck('dns-mx', domain, error, 'MX');
    }
  }

  private async checkSpfRecord(domain: string): Promise<MailDiagnosticCheck> {
    try {
      const txtChunks = await this.withTimeout(
        this.dnsResolver.resolveTxt(domain),
      );
      const records = txtChunks
        .map((chunks) => chunks.join('').trim())
        .filter((entry) => /^v=spf1(?:\s|$)/i.test(entry));

      if (records.length === 0) {
        return {
          id: 'dns-spf',
          status: 'warn',
          code: 'DNS_SPF_MISSING',
          summary: `No SPF TXT record (v=spf1) found on ${domain} (RFC 7208).`,
          target: domain,
        };
      }
      if (records.length > 1) {
        return {
          id: 'dns-spf',
          status: 'fail',
          code: 'DNS_SPF_MULTIPLE',
          summary: `Multiple SPF records found on ${domain}; RFC 7208 §3.2 permits only one v=spf1 TXT record (PermError).`,
          target: domain,
          record: records[0],
        };
      }
      const spf = records[0];
      if (/\+all(?:\s|$)/i.test(spf)) {
        return {
          id: 'dns-spf',
          status: 'fail',
          code: 'DNS_SPF_PLUS_ALL',
          summary: `SPF record on ${domain} ends with "+all", authorizing every host on the internet.`,
          target: domain,
          record: spf,
        };
      }
      if (/\?all(?:\s|$)/i.test(spf) || !/[-~?]all(?:\s|$)/i.test(spf)) {
        return {
          id: 'dns-spf',
          status: 'warn',
          code: 'DNS_SPF_WEAK_POLICY',
          summary: `SPF record found on ${domain}, but uses neutral/missing all qualifier instead of ~all or -all.`,
          target: domain,
          record: spf,
        };
      }
      return {
        id: 'dns-spf',
        status: 'pass',
        code: 'DNS_SPF_VALID',
        summary: `Valid SPF record found on ${domain} (RFC 7208).`,
        target: domain,
        record: spf,
      };
    } catch (error) {
      return this.toDnsErrorCheck('dns-spf', domain, error, 'SPF');
    }
  }

  private async checkDmarcRecord(domain: string): Promise<MailDiagnosticCheck> {
    const candidates = [`_dmarc.${domain}`];
    const orgDomain = getOrganizationalDomain(domain);
    if (orgDomain && orgDomain !== domain) {
      candidates.push(`_dmarc.${orgDomain}`);
    }

    let lastError: unknown = null;
    for (const target of candidates) {
      try {
        const txtChunks = await this.withTimeout(
          this.dnsResolver.resolveTxt(target),
        );
        const records = txtChunks
          .map((chunks) => chunks.join('').trim())
          .filter((entry) => /^v=DMARC1\s*;/i.test(entry));
        if (records.length === 0) continue;
        if (records.length > 1) {
          return {
            id: 'dns-dmarc',
            status: 'fail',
            code: 'DNS_DMARC_MULTIPLE',
            summary: `Multiple DMARC records found on ${target}; RFC 7489 requires a single v=DMARC1 record.`,
            target,
            record: records[0],
          };
        }
        const record = records[0];
        const policyMatch = record.match(
          /(?:^|;\s*)p=(none|quarantine|reject)\b/i,
        );
        const policy = policyMatch?.[1]?.toLowerCase();
        if (!policy) {
          return {
            id: 'dns-dmarc',
            status: 'fail',
            code: 'DNS_DMARC_INVALID_POLICY',
            summary: `DMARC record on ${target} is missing a valid p= policy tag.`,
            target,
            record,
          };
        }
        if (policy === 'none') {
          return {
            id: 'dns-dmarc',
            status: 'warn',
            code: 'DNS_DMARC_MONITOR_ONLY',
            summary: `DMARC record found on ${target} with monitoring policy p=none (consider quarantine or reject once verified).`,
            target,
            record,
          };
        }
        return {
          id: 'dns-dmarc',
          status: 'pass',
          code: 'DNS_DMARC_ENFORCED',
          summary: `DMARC policy p=${policy} active on ${target} (RFC 7489).`,
          target,
          record,
        };
      } catch (error) {
        lastError = error;
        if (this.isNotFoundDnsError(error)) {
          continue;
        }
        return this.toDnsErrorCheck('dns-dmarc', target, error, 'DMARC');
      }
    }

    if (lastError && !this.isNotFoundDnsError(lastError)) {
      return this.toDnsErrorCheck(
        'dns-dmarc',
        candidates[0],
        lastError,
        'DMARC',
      );
    }

    return {
      id: 'dns-dmarc',
      status: 'warn',
      code: 'DNS_DMARC_MISSING',
      summary: `No DMARC TXT record found at ${candidates.join(' or ')} (RFC 7489).`,
      target: candidates[0],
    };
  }

  private isNotFoundDnsError(error: unknown): boolean {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code).toUpperCase()
        : '';
    return code === 'ENODATA' || code === 'ENOTFOUND';
  }

  private toDnsErrorCheck(
    id: 'dns-mx' | 'dns-spf' | 'dns-dmarc',
    target: string,
    error: unknown,
    label: string,
  ): MailDiagnosticCheck {
    if (this.isNotFoundDnsError(error)) {
      return {
        id,
        status: 'warn',
        code: `DNS_${label}_MISSING`,
        summary: `No ${label} DNS record found for ${target}.`,
        target,
      };
    }
    return {
      id,
      status: 'unavailable',
      code: 'DNS_LOOKUP_UNAVAILABLE',
      summary: `${label} DNS lookup could not complete from this server environment.`,
      target,
    };
  }

  private async withTimeout<T>(promise: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error('DNS lookup timed out'));
          }, dnsLookupTimeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
