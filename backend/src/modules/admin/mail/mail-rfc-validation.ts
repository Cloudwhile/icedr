import { BadRequestException } from '@nestjs/common';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import { parse as parseDomain } from 'tldts';
import {
  isBlockedOutboundAddress,
  isBlockedOutboundHostname,
} from '../../../common/security/outbound-http-policy';
import {
  MAIL_SECURITY_MODES,
  type MailSecurityMode,
} from './mail-provider-presets';

const rfc1123LabelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function hasAsciiControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function stripAsciiControlChars(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      out += ' ';
    } else {
      out += value[i];
    }
  }
  return out;
}

export function isMailSecurityMode(value: unknown): value is MailSecurityMode {
  return (
    typeof value === 'string' &&
    (MAIL_SECURITY_MODES as readonly string[]).includes(value)
  );
}

export function resolveMailSecurityMode(input: {
  securityMode?: MailSecurityMode;
  secure?: boolean;
  fallbackMode?: MailSecurityMode;
}): { securityMode: MailSecurityMode; secure: boolean } {
  if (input.securityMode !== undefined && input.secure !== undefined) {
    const expectedSecure = input.securityMode === 'tls';
    if (input.secure !== expectedSecure) {
      throw new BadRequestException({
        code: 'MAIL_SECURITY_MODE_CONFLICT',
        message:
          'SMTP securityMode conflicts with secure flag (only tls sets secure: true)',
      });
    }
    return {
      securityMode: input.securityMode,
      secure: expectedSecure,
    };
  }
  if (input.securityMode !== undefined) {
    return {
      securityMode: input.securityMode,
      secure: input.securityMode === 'tls',
    };
  }
  if (input.secure !== undefined) {
    const mode: MailSecurityMode = input.secure ? 'tls' : 'starttls';
    return {
      securityMode: mode,
      secure: input.secure,
    };
  }
  const fallback = input.fallbackMode ?? 'starttls';
  return {
    securityMode: fallback,
    secure: fallback === 'tls',
  };
}

export function normalizeSmtpHost(rawHost: string): string {
  const trimmed = rawHost.trim();
  if (!trimmed) return '';
  if (hasAsciiControlChars(trimmed) || /\s/.test(trimmed)) {
    throw new BadRequestException({
      code: 'MAIL_HOST_INVALID',
      message: 'SMTP host must not contain spaces or control characters',
    });
  }
  if (
    trimmed.includes('://') ||
    trimmed.includes('/') ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    trimmed.includes('@') ||
    trimmed.includes('%')
  ) {
    throw new BadRequestException({
      code: 'MAIL_HOST_INVALID',
      message:
        'SMTP host must be a bare hostname or IP address without scheme, path, or credentials',
    });
  }

  const bracketedIpv6 =
    trimmed.startsWith('[') && trimmed.endsWith(']')
      ? trimmed.slice(1, -1)
      : null;
  if (bracketedIpv6 !== null) {
    if (isIP(bracketedIpv6) !== 6) {
      throw new BadRequestException({
        code: 'MAIL_HOST_INVALID',
        message: 'SMTP IPv6 host literal is not valid',
      });
    }
    return bracketedIpv6.toLowerCase();
  }

  const ipFamily = isIP(trimmed);
  if (ipFamily === 4 || ipFamily === 6) {
    return trimmed.toLowerCase();
  }
  if (trimmed.includes(':')) {
    throw new BadRequestException({
      code: 'MAIL_HOST_INVALID',
      message:
        'SMTP host must not include a port number; enter the port separately',
    });
  }

  const withoutTrailingDot = trimmed.replace(/\.$/, '');
  if (!withoutTrailingDot || withoutTrailingDot.includes('..')) {
    throw new BadRequestException({
      code: 'MAIL_HOST_INVALID',
      message: 'SMTP hostname is not valid',
    });
  }
  const ascii = domainToASCII(withoutTrailingDot).toLowerCase();
  if (!ascii || ascii.length > 253) {
    throw new BadRequestException({
      code: 'MAIL_HOST_INVALID',
      message: 'SMTP hostname is not a valid RFC 1123 / IDNA domain name',
    });
  }
  const labels = ascii.split('.');
  if (labels.some((label) => !rfc1123LabelPattern.test(label))) {
    throw new BadRequestException({
      code: 'MAIL_HOST_INVALID',
      message: 'SMTP hostname contains invalid domain labels',
    });
  }
  return ascii;
}

export function normalizeRfcEmailAddress(
  rawEmail: string,
  fieldLabel = 'Email address',
): string {
  const trimmed = rawEmail.trim();
  if (!trimmed) return '';
  if (hasAsciiControlChars(trimmed) || /\s/.test(trimmed)) {
    throw new BadRequestException({
      code: 'MAIL_ADDRESS_INVALID',
      message: `${fieldLabel} must not contain spaces or control characters`,
    });
  }
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0 || atIndex !== trimmed.lastIndexOf('@')) {
    throw new BadRequestException({
      code: 'MAIL_ADDRESS_INVALID',
      message: `${fieldLabel} must be a valid RFC 5322 email address`,
    });
  }
  const localPart = trimmed.slice(0, atIndex);
  const rawDomain = trimmed.slice(atIndex + 1).replace(/\.$/, '');
  if (
    Buffer.byteLength(localPart, 'utf8') > 64 ||
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    localPart.includes('..') ||
    /[<>()[\]\\,;:"/]/.test(localPart)
  ) {
    throw new BadRequestException({
      code: 'MAIL_ADDRESS_INVALID',
      message: `${fieldLabel} local-part violates RFC 5321 syntax or 64-octet limit`,
    });
  }
  if (!rawDomain || rawDomain.includes('..') || isIP(rawDomain) !== 0) {
    throw new BadRequestException({
      code: 'MAIL_ADDRESS_INVALID',
      message: `${fieldLabel} domain must be a valid fully qualified domain name`,
    });
  }
  const asciiDomain = domainToASCII(rawDomain).toLowerCase();
  if (!asciiDomain || !asciiDomain.includes('.') || asciiDomain.length > 253) {
    throw new BadRequestException({
      code: 'MAIL_ADDRESS_INVALID',
      message: `${fieldLabel} domain is not a valid FQDN`,
    });
  }
  const labels = asciiDomain.split('.');
  if (
    labels.length < 2 ||
    labels.some((label) => !rfc1123LabelPattern.test(label)) ||
    labels[labels.length - 1].length < 2
  ) {
    throw new BadRequestException({
      code: 'MAIL_ADDRESS_INVALID',
      message: `${fieldLabel} domain contains invalid labels`,
    });
  }
  const normalized = `${localPart.toLowerCase()}@${asciiDomain}`;
  if (Buffer.byteLength(normalized, 'utf8') > 254) {
    throw new BadRequestException({
      code: 'MAIL_ADDRESS_INVALID',
      message: `${fieldLabel} exceeds the RFC 5321 maximum length of 254 octets`,
    });
  }
  return normalized;
}

export function normalizeEhloDomain(rawDomain: string): string {
  const trimmed = rawDomain.trim();
  if (!trimmed) return '';
  if (hasAsciiControlChars(trimmed) || /\s/.test(trimmed)) {
    throw new BadRequestException({
      code: 'MAIL_EHLO_DOMAIN_INVALID',
      message: 'EHLO domain must not contain spaces or control characters',
    });
  }
  if (
    trimmed.includes('://') ||
    trimmed.includes('/') ||
    trimmed.includes('@') ||
    trimmed.includes(':')
  ) {
    throw new BadRequestException({
      code: 'MAIL_EHLO_DOMAIN_INVALID',
      message: 'EHLO domain must be a bare fully qualified domain name',
    });
  }
  const bare = trimmed.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!bare || bare.includes('..') || isIP(bare) !== 0) {
    throw new BadRequestException({
      code: 'MAIL_EHLO_DOMAIN_INVALID',
      message:
        'EHLO domain must be a valid FQDN (IP addresses are not allowed)',
    });
  }
  const ascii = domainToASCII(bare).toLowerCase();
  if (!ascii || !ascii.includes('.') || ascii.length > 253) {
    throw new BadRequestException({
      code: 'MAIL_EHLO_DOMAIN_INVALID',
      message: 'EHLO domain must be a valid RFC 5321 FQDN',
    });
  }
  const labels = ascii.split('.');
  if (
    labels.length < 2 ||
    labels.some((label) => !rfc1123LabelPattern.test(label)) ||
    labels[labels.length - 1].length < 2
  ) {
    throw new BadRequestException({
      code: 'MAIL_EHLO_DOMAIN_INVALID',
      message: 'EHLO domain contains invalid domain labels',
    });
  }
  return ascii;
}

export function extractEmailDomain(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.lastIndexOf('@');
  if (atIndex <= 0) return '';
  const rawDomain = trimmed.slice(atIndex + 1).replace(/\.$/, '');
  if (!rawDomain) return '';
  return domainToASCII(rawDomain).toLowerCase();
}

export function getOrganizationalDomain(domain: string): string {
  const normalized = domainToASCII(
    domain.trim().replace(/\.$/, ''),
  ).toLowerCase();
  if (!normalized) return '';
  const parsed = parseDomain(normalized, { allowPrivateDomains: true });
  return parsed.domain?.toLowerCase() ?? normalized;
}

export function deriveEhloDomain(input: {
  ehloDomain?: string;
  envelopeFrom?: string;
  fromEmail?: string;
  fallbackOrigin?: string;
}): string {
  const candidates: string[] = [];
  if (input.ehloDomain?.trim()) {
    candidates.push(input.ehloDomain.trim());
  }
  if (input.envelopeFrom?.trim()) {
    const domain = extractEmailDomain(input.envelopeFrom);
    if (domain) candidates.push(domain);
  }
  if (input.fromEmail?.trim()) {
    const domain = extractEmailDomain(input.fromEmail);
    if (domain) candidates.push(domain);
  }
  if (input.fallbackOrigin?.trim()) {
    try {
      const hostname = new URL(input.fallbackOrigin).hostname;
      if (hostname && hostname.toLowerCase() !== 'localhost') {
        candidates.push(hostname);
      }
    } catch {
      // Ignore invalid fallback origin URLs
    }
  }

  for (const candidate of candidates) {
    try {
      const normalized = normalizeEhloDomain(candidate);
      if (normalized) return normalized;
    } catch {
      continue;
    }
  }
  return 'localhost.localdomain';
}

export function assertSmtpPortAndSecurityMode(
  port: number,
  securityMode: MailSecurityMode,
) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new BadRequestException({
      code: 'MAIL_PORT_INVALID',
      message: 'SMTP port must be between 1 and 65535',
    });
  }
  if (port === 465 && securityMode !== 'tls') {
    throw new BadRequestException({
      code: 'MAIL_TLS_PORT_MISMATCH',
      message: 'SMTP port 465 requires implicit TLS (securityMode: tls)',
    });
  }
  if (port === 587 && securityMode !== 'starttls') {
    throw new BadRequestException({
      code: 'MAIL_TLS_PORT_MISMATCH',
      message:
        'SMTP port 587 requires mandatory STARTTLS (securityMode: starttls)',
    });
  }
}

export function assertSmtpHostNotBlocked(host: string) {
  if (isBlockedOutboundHostname(host) || isBlockedOutboundAddress(host)) {
    throw new BadRequestException({
      code: 'MAIL_HOST_BLOCKED',
      message: 'SMTP host points to a blocked internal or metadata address',
    });
  }
}

export function isPrivateOrLoopbackAddress(address: string): boolean {
  const normalized = address
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .split('%', 1)[0];
  if (!normalized) return false;
  if (isBlockedOutboundAddress(normalized)) {
    return false;
  }

  const family = isIP(normalized);
  if (family === 4) {
    return isPrivateOrLoopbackIpv4(normalized);
  }
  if (family === 6) {
    return isPrivateOrLoopbackIpv6(normalized);
  }
  return false;
}

function isPrivateOrLoopbackIpv4(address: string): boolean {
  const parts = address.split('.').map((part) => Number(part));
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }
  const [a, b] = parts;
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8 RFC 1918
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC 1918
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC 1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 RFC 6598 (metadata 100.100.100.200 already blocked above)
  return false;
}

function isPrivateOrLoopbackIpv6(address: string): boolean {
  const hextets = parseIpv6Hextets(address);
  if (!hextets) return false;
  // ::1 loopback
  if (
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0 &&
    hextets[6] === 0 &&
    hextets[7] === 1
  ) {
    return true;
  }
  // fc00::/7 Unique Local Address (RFC 4193; fd00:ec2::254 already blocked above)
  if ((hextets[0] & 0xfe00) === 0xfc00) {
    return true;
  }
  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0xffff
  ) {
    const ipv4 = [
      (hextets[6] >> 8) & 0xff,
      hextets[6] & 0xff,
      (hextets[7] >> 8) & 0xff,
      hextets[7] & 0xff,
    ].join('.');
    return isPrivateOrLoopbackIpv4(ipv4);
  }
  return false;
}

function parseIpv6Hextets(value: string): number[] | null {
  const hasDoubleColon = value.includes('::');
  const sides = value.split('::');
  if (sides.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const octets = token.split('.').map((part) => Number(part));
        if (
          octets.length !== 4 ||
          octets.some(
            (part) => !Number.isInteger(part) || part < 0 || part > 255,
          )
        ) {
          return null;
        }
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
        out.push(Number.parseInt(token, 16));
      }
    }
    return out;
  };

  const left = parseSide(sides[0]);
  const right = hasDoubleColon ? parseSide(sides[1]) : [];
  if (!left || !right) return null;
  if (!hasDoubleColon) {
    return left.length === 8 ? left : null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}
