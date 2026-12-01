import type { LookupAddress } from 'node:dns';
import {
  createRestrictedHttpAgent,
  createRestrictedLookup,
  isBlockedOutboundAddress,
  validateOutboundHttpUrl,
} from './outbound-http-policy';

describe('outbound HTTP policy', () => {
  it('blocks cloud metadata, unspecified, and link-local addresses while allowing private LANs', () => {
    expect(isBlockedOutboundAddress('169.254.169.254')).toBe(true);
    expect(isBlockedOutboundAddress('::ffff:169.254.169.254')).toBe(true);
    expect(isBlockedOutboundAddress('::ffff:a9fe:a9fe')).toBe(true);
    expect(isBlockedOutboundAddress('::ffff:6464:64c8')).toBe(true);
    expect(isBlockedOutboundAddress('::ffff:0:0')).toBe(true);
    expect(isBlockedOutboundAddress('64:ff9b::a9fe:a9fe')).toBe(true);
    expect(isBlockedOutboundAddress('::a9fe:a9fe')).toBe(true);
    expect(isBlockedOutboundAddress('0.1.2.3')).toBe(true);
    expect(isBlockedOutboundAddress('fd00:ec2::254')).toBe(true);
    expect(isBlockedOutboundAddress('fd00:0ec2::254')).toBe(true);
    expect(isBlockedOutboundAddress('fe80::1')).toBe(true);
    expect(isBlockedOutboundAddress('fe80::1%eth0')).toBe(true);
    expect(isBlockedOutboundAddress('fe8::1')).toBe(false);
    expect(isBlockedOutboundAddress('::1')).toBe(false);
    expect(isBlockedOutboundAddress('10.0.0.12')).toBe(false);
    expect(isBlockedOutboundAddress('127.0.0.1')).toBe(false);
  });

  it('rejects canonicalized IPv4-mapped IPv6 and trailing-dot metadata URLs', () => {
    expect(() =>
      validateOutboundHttpUrl('http://[::ffff:169.254.169.254]/latest', {
        label: 'Endpoint',
        production: false,
      }),
    ).toThrow('blocked metadata endpoint');

    expect(() =>
      validateOutboundHttpUrl('http://[::ffff:100.100.100.200]/latest', {
        label: 'Endpoint',
        production: false,
      }),
    ).toThrow('blocked metadata endpoint');

    expect(() =>
      validateOutboundHttpUrl(
        'http://metadata.google.internal./computeMetadata',
        {
          label: 'Endpoint',
          production: false,
        },
      ),
    ).toThrow('blocked metadata endpoint');
  });

  it('rejects a hostname when DNS resolves it to metadata', async () => {
    const lookup = createRestrictedLookup(() =>
      Promise.resolve([
        { address: '::ffff:a9fe:a9fe', family: 6 } satisfies LookupAddress,
      ]),
    );

    const error = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      lookup('attacker.example', { all: false }, (lookupError) => {
        resolve(lookupError);
      });
    });

    expect(error?.code).toBe('EHOSTUNREACH');
  });

  it('blocks direct IP literal connections on restricted HTTP agents', () => {
    const agent = createRestrictedHttpAgent();
    expect(() =>
      (
        agent as unknown as {
          createConnection: (opts: { host: string }) => unknown;
        }
      ).createConnection({ host: '::ffff:a9fe:a9fe' }),
    ).toThrow('Outbound target address is blocked');
    agent.destroy();
  });
});
