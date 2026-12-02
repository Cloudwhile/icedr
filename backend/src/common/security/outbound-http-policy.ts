import type { LookupAddress, LookupOptions } from 'node:dns';
import { lookup as resolveHost } from 'node:dns/promises';
import {
  Agent as HttpAgent,
  type AgentOptions as HttpAgentOptions,
} from 'node:http';
import {
  Agent as HttpsAgent,
  type AgentOptions as HttpsAgentOptions,
} from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { Agent as UndiciAgent } from 'undici';

type OutboundUrlPolicyOptions = {
  label: string;
  production: boolean;
};

type HostResolver = (
  hostname: string,
  options: LookupOptions,
) => Promise<LookupAddress[]>;

const blockedMetadataHosts = new Set([
  'metadata.google.internal',
  'metadata.goog',
]);

export function validateOutboundHttpUrl(
  value: string | URL,
  options: OutboundUrlPolicyOptions,
) {
  let url: URL;
  try {
    url = value instanceof URL ? new URL(value.toString()) : new URL(value);
  } catch {
    throw new Error(`${options.label} is invalid`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${options.label} must use HTTP or HTTPS`);
  }
  if (url.protocol === 'http:' && options.production) {
    throw new Error(`${options.label} must use HTTPS in production`);
  }
  if (url.username || url.password) {
    throw new Error(`${options.label} must not contain URL credentials`);
  }
  if (url.hash) {
    throw new Error(`${options.label} must not contain a fragment`);
  }
  if (isBlockedOutboundHostname(url.hostname)) {
    throw new Error(`${options.label} points to a blocked metadata endpoint`);
  }
  return url;
}

export function createRestrictedLookup(
  resolver: HostResolver = resolveOutboundAddresses,
): LookupFunction {
  return (hostname, options, callback) => {
    if (isBlockedOutboundHostname(hostname)) {
      callback(createBlockedAddressError(), '', 0);
      return;
    }
    void resolver(hostname, options)
      .then((addresses) => {
        if (
          addresses.length === 0 ||
          addresses.some((entry) => isBlockedOutboundAddress(entry.address))
        ) {
          callback(createBlockedAddressError(), '', 0);
          return;
        }
        if (options.all) {
          callback(null, addresses);
          return;
        }
        const selected = addresses[0];
        callback(null, selected.address, selected.family);
      })
      .catch((error: unknown) => {
        callback(toLookupError(error), '', 0);
      });
  };
}

export function createRestrictedHttpAgent(
  options: Omit<HttpAgentOptions, 'lookup'> = {},
  resolver?: HostResolver,
) {
  const agent = new HttpAgent({
    ...options,
    lookup: createRestrictedLookup(resolver),
  });
  wrapAgentCreateConnection(agent);
  return agent;
}

export function createRestrictedHttpsAgent(
  options: Omit<HttpsAgentOptions, 'lookup'> = {},
  resolver?: HostResolver,
) {
  const agent = new HttpsAgent({
    ...options,
    lookup: createRestrictedLookup(resolver),
  });
  wrapAgentCreateConnection(agent);
  return agent;
}

export function createRestrictedUndiciDispatcher(resolver?: HostResolver) {
  return new UndiciAgent({
    connect: {
      lookup: createRestrictedLookup(resolver),
    },
  });
}

export async function resolveValidatedOutboundAddresses(
  hostname: string,
  resolver: HostResolver = resolveOutboundAddresses,
): Promise<LookupAddress[]> {
  const bare = stripBracketsAndZone(hostname).replace(/\.+$/, '');
  if (!bare || isBlockedOutboundHostname(bare)) {
    throw createBlockedAddressError();
  }
  const ipFamily = isIP(bare);
  if (ipFamily === 4 || ipFamily === 6) {
    if (isBlockedOutboundAddress(bare)) {
      throw createBlockedAddressError();
    }
    return [{ address: bare, family: ipFamily }];
  }
  const addresses = await resolver(bare, { all: true });
  if (
    addresses.length === 0 ||
    addresses.some((entry) => isBlockedOutboundAddress(entry.address))
  ) {
    throw createBlockedAddressError();
  }
  return addresses;
}

export function isBlockedOutboundAddress(address: string) {
  const normalized = stripBracketsAndZone(address);
  if (!normalized) return false;
  const family = isIP(normalized);
  if (family === 4) {
    return isBlockedIpv4Octets(parseIpv4Octets(normalized));
  }
  if (family === 6) {
    const hextets = parseIpv6Hextets(normalized);
    if (!hextets) return false;
    return isBlockedIpv6Hextets(hextets);
  }
  return false;
}

export function isBlockedOutboundHostname(hostname: string) {
  const normalized = stripBracketsAndZone(hostname).replace(/\.+$/, '');
  if (!normalized) return false;
  return (
    blockedMetadataHosts.has(normalized) || isBlockedOutboundAddress(normalized)
  );
}

function stripBracketsAndZone(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .split('%', 1)[0];
}

function parseIpv4Octets(
  value: string,
): [number, number, number, number] | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => Number(part));
  if (
    octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return null;
  }
  return octets as [number, number, number, number];
}

function isBlockedIpv4Octets(octets: [number, number, number, number] | null) {
  if (!octets) return false;
  const [a, b, c, d] = octets;
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & AWS/GCP/Azure IMDS
  if (a === 100 && b === 100 && c === 100 && d === 200) return true; // Alibaba Cloud metadata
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
        const ipv4 = parseIpv4Octets(token);
        if (!ipv4) return null;
        out.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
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

function isBlockedIpv6Hextets(hextets: number[]) {
  if (hextets.length !== 8) return false;
  // ::/128 unspecified
  if (hextets.every((group) => group === 0)) return true;
  // fe80::/10 link-local
  if ((hextets[0] & 0xffc0) === 0xfe80) return true;
  // fd00:ec2::254 AWS IPv6 IMDS
  if (
    hextets[0] === 0xfd00 &&
    hextets[1] === 0x0ec2 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0 &&
    hextets[6] === 0 &&
    hextets[7] === 0x0254
  ) {
    return true;
  }

  const embeddedIpv4: [number, number, number, number] = [
    (hextets[6] >> 8) & 0xff,
    hextets[6] & 0xff,
    (hextets[7] >> 8) & 0xff,
    hextets[7] & 0xff,
  ];
  const zeroPrefix =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0;

  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (zeroPrefix && hextets[4] === 0 && hextets[5] === 0xffff) {
    return isBlockedIpv4Octets(embeddedIpv4);
  }
  // ::ffff:0:0:0/96 IPv4-translated (RFC 2765)
  if (zeroPrefix && hextets[4] === 0xffff && hextets[5] === 0) {
    return isBlockedIpv4Octets(embeddedIpv4);
  }
  // ::/96 IPv4-compatible IPv6 (excluding ::1 loopback)
  if (zeroPrefix && hextets[4] === 0 && hextets[5] === 0) {
    const isLoopback = hextets[6] === 0 && hextets[7] === 1;
    if (!isLoopback) return isBlockedIpv4Octets(embeddedIpv4);
  }
  // 64:ff9b::/96 NAT64 well-known prefix (RFC 6052)
  if (
    hextets[0] === 0x0064 &&
    hextets[1] === 0xff9b &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0
  ) {
    return isBlockedIpv4Octets(embeddedIpv4);
  }
  return false;
}

function wrapAgentCreateConnection(agent: HttpAgent | HttpsAgent) {
  const original = (
    agent as unknown as {
      createConnection: (
        options: { host?: string; hostname?: string; servername?: string },
        callback?: (err: Error | null, socket?: unknown) => void,
      ) => unknown;
    }
  ).createConnection.bind(agent);

  (
    agent as unknown as {
      createConnection: (
        options: { host?: string; hostname?: string; servername?: string },
        callback?: (err: Error | null, socket?: unknown) => void,
      ) => unknown;
    }
  ).createConnection = (options, callback) => {
    const target = options?.host ?? options?.hostname ?? options?.servername;
    if (typeof target === 'string' && isBlockedOutboundHostname(target)) {
      const error = createBlockedAddressError();
      if (typeof callback === 'function') {
        callback(error);
        return undefined;
      }
      throw error;
    }
    return original(options, callback);
  };
}

async function resolveOutboundAddresses(
  hostname: string,
  options: LookupOptions,
) {
  return resolveHost(hostname, {
    all: true,
    family: options.family,
    hints: options.hints,
    order: options.order,
  });
}

function createBlockedAddressError() {
  return Object.assign(new Error('Outbound target address is blocked'), {
    code: 'EHOSTUNREACH',
  });
}

function toLookupError(error: unknown) {
  if (error instanceof Error) return error as NodeJS.ErrnoException;
  return Object.assign(new Error('Outbound target resolution failed'), {
    code: 'EAI_FAIL',
  });
}
