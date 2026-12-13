import { BadRequestException } from '@nestjs/common';
import {
  assertSmtpPortAndSecurityMode,
  deriveEhloDomain,
  hasAsciiControlChars,
  isPrivateOrLoopbackAddress,
  normalizeEhloDomain,
  normalizeRfcEmailAddress,
  normalizeSmtpHost,
  resolveMailSecurityMode,
  stripAsciiControlChars,
} from './mail-rfc-validation';

describe('mail-rfc-validation', () => {
  it('detects and strips ASCII control characters including NUL and CRLF', () => {
    expect(hasAsciiControlChars('normal text')).toBe(false);
    expect(hasAsciiControlChars('bad\r\nheader')).toBe(true);
    expect(hasAsciiControlChars('bad\u0000value')).toBe(true);
    expect(hasAsciiControlChars('bad\u007fdel')).toBe(true);
    expect(stripAsciiControlChars('a\u0000b\r\nc')).toBe('a b  c');
  });

  it('resolves securityMode and rejects conflicting securityMode + secure combinations', () => {
    expect(resolveMailSecurityMode({ securityMode: 'tls' })).toEqual({
      securityMode: 'tls',
      secure: true,
    });
    expect(resolveMailSecurityMode({ secure: true })).toEqual({
      securityMode: 'tls',
      secure: true,
    });
    expect(resolveMailSecurityMode({ secure: false })).toEqual({
      securityMode: 'starttls',
      secure: false,
    });
    expect(
      resolveMailSecurityMode({ securityMode: 'none', secure: false }),
    ).toEqual({
      securityMode: 'none',
      secure: false,
    });
    expect(() =>
      resolveMailSecurityMode({ securityMode: 'tls', secure: false }),
    ).toThrow(BadRequestException);
    expect(() =>
      resolveMailSecurityMode({ securityMode: 'starttls', secure: true }),
    ).toThrow(BadRequestException);
  });

  it('normalizes valid SMTP hosts including IDN Punycode, single-label Docker relays, and IPv6 literals', () => {
    expect(normalizeSmtpHost('SMTP.MX.CLOUDFLARE.NET.')).toBe(
      'smtp.mx.cloudflare.net',
    );
    expect(normalizeSmtpHost('mailpit')).toBe('mailpit');
    expect(normalizeSmtpHost('smtp.münchen.de')).toBe('smtp.xn--mnchen-3ya.de');
    expect(normalizeSmtpHost('[::1]')).toBe('::1');
    expect(normalizeSmtpHost('10.0.0.5')).toBe('10.0.0.5');

    expect(() => normalizeSmtpHost('smtp://smtp.example.com')).toThrow(
      BadRequestException,
    );
    expect(() => normalizeSmtpHost('smtp.example.com:587')).toThrow(
      BadRequestException,
    );
    expect(() => normalizeSmtpHost('smtp example.com')).toThrow(
      BadRequestException,
    );
  });

  it('validates RFC 5321/5322 email addresses and enforces octet limits', () => {
    expect(normalizeRfcEmailAddress('Admin@Example.COM')).toBe(
      'admin@example.com',
    );
    expect(normalizeRfcEmailAddress('ops@münchen.de')).toBe(
      'ops@xn--mnchen-3ya.de',
    );

    expect(() =>
      normalizeRfcEmailAddress(`${'a'.repeat(65)}@example.com`),
    ).toThrow(BadRequestException);
    expect(() => normalizeRfcEmailAddress('.leading@example.com')).toThrow(
      BadRequestException,
    );
    expect(() => normalizeRfcEmailAddress('bad..dot@example.com')).toThrow(
      BadRequestException,
    );
    expect(() => normalizeRfcEmailAddress('user@192.168.1.1')).toThrow(
      BadRequestException,
    );
  });

  it('enforces valid FQDN for EHLO domain and derives fallback safely', () => {
    expect(normalizeEhloDomain('Mail.Example.COM.')).toBe('mail.example.com');
    expect(() => normalizeEhloDomain('container123')).toThrow(
      BadRequestException,
    );
    expect(() => normalizeEhloDomain('127.0.0.1')).toThrow(BadRequestException);

    expect(
      deriveEhloDomain({
        ehloDomain: 'relay.custom.example',
        fromEmail: 'noreply@app.example',
        fallbackOrigin: 'https://drive.example',
      }),
    ).toBe('relay.custom.example');
    expect(
      deriveEhloDomain({
        envelopeFrom: 'bounces@mail.app.example',
        fromEmail: 'noreply@app.example',
      }),
    ).toBe('mail.app.example');
    expect(
      deriveEhloDomain({
        fallbackOrigin: 'https://drive.example.org',
      }),
    ).toBe('drive.example.org');
    expect(
      deriveEhloDomain({
        fallbackOrigin: 'http://localhost:13000',
      }),
    ).toBe('localhost.localdomain');
  });

  it('enforces port 465 -> tls and port 587 -> starttls constraints', () => {
    expect(() => assertSmtpPortAndSecurityMode(465, 'tls')).not.toThrow();
    expect(() => assertSmtpPortAndSecurityMode(587, 'starttls')).not.toThrow();
    expect(() => assertSmtpPortAndSecurityMode(25, 'none')).not.toThrow();
    expect(() => assertSmtpPortAndSecurityMode(465, 'starttls')).toThrow(
      BadRequestException,
    );
    expect(() => assertSmtpPortAndSecurityMode(587, 'tls')).toThrow(
      BadRequestException,
    );
    expect(() => assertSmtpPortAndSecurityMode(587, 'none')).toThrow(
      BadRequestException,
    );
  });

  it('classifies private/loopback relay addresses while excluding cloud metadata and public IPs', () => {
    expect(isPrivateOrLoopbackAddress('127.0.0.1')).toBe(true);
    expect(isPrivateOrLoopbackAddress('10.20.0.5')).toBe(true);
    expect(isPrivateOrLoopbackAddress('172.18.0.4')).toBe(true);
    expect(isPrivateOrLoopbackAddress('192.168.1.50')).toBe(true);
    expect(isPrivateOrLoopbackAddress('::1')).toBe(true);
    expect(isPrivateOrLoopbackAddress('fd12:3456:789a::1')).toBe(true);
    expect(isPrivateOrLoopbackAddress('::ffff:10.0.0.9')).toBe(true);

    // Blocked metadata & unspecified MUST return false
    expect(isPrivateOrLoopbackAddress('169.254.169.254')).toBe(false);
    expect(isPrivateOrLoopbackAddress('100.100.100.200')).toBe(false);
    expect(isPrivateOrLoopbackAddress('fd00:ec2::254')).toBe(false);
    expect(isPrivateOrLoopbackAddress('fe80::1')).toBe(false);
    expect(isPrivateOrLoopbackAddress('0.0.0.0')).toBe(false);
    // Public IPs MUST return false
    expect(isPrivateOrLoopbackAddress('203.0.113.10')).toBe(false);
    expect(isPrivateOrLoopbackAddress('1.1.1.1')).toBe(false);
  });
});
