// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns', () => ({ promises: { lookup } }));

import { assertResolvesToPublicAddress, UnsafeHostError } from '@/lib/server/public-address';

/** An IP literal is judged without DNS; garbage falls through to a lookup that fails. */
async function isPublic(ip: string): Promise<boolean> {
  lookup.mockRejectedValueOnce(new Error('ENOTFOUND'));
  const result = await assertResolvesToPublicAddress(ip).then(
    () => true,
    () => false,
  );
  lookup.mockReset();
  return result;
}

describe('IP literals', () => {
  it('rejects every private, loopback, link-local, multicast and reserved IPv4 range', async () => {
    for (const ip of [
      '10.0.0.1',
      '10.255.255.255',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.1',
      '127.0.0.1',
      '127.255.0.9',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '192.0.0.10',
      '192.0.2.5',
      '198.18.0.1',
      '198.51.100.2',
      '203.0.113.9',
      '224.0.0.1',
      '239.255.255.255',
      '240.0.0.1',
      '255.255.255.255',
    ]) {
      expect(await isPublic(ip), ip).toBe(false);
    }
  });

  it('accepts public IPv4 and rejects garbage', async () => {
    expect(await isPublic('93.184.216.34')).toBe(true);
    expect(await isPublic('8.8.8.8')).toBe(true);
    expect(await isPublic('172.32.0.1')).toBe(true); // just outside 172.16/12
    expect(await isPublic('not-an-ip')).toBe(false);
    expect(await isPublic('1.2.3')).toBe(false);
  });

  it('rejects IPv6 loopback, unspecified, ULA, link-local, multicast and mapped private v4', async () => {
    for (const ip of [
      '::1',
      '::',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'fec0::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1', // 127.0.0.1 as hextets
      '64:ff9b::a00:1', // NAT64 of 10.0.0.1
      '2001:db8::1',
    ]) {
      expect(await isPublic(ip), ip).toBe(false);
    }
    expect(await isPublic('2606:2800:220:1:248:1893:25c8:1946')).toBe(true);
    expect(await isPublic('::ffff:93.184.216.34')).toBe(true);
  });
});

describe('assertResolvesToPublicAddress', () => {
  afterEach(() => lookup.mockReset());

  it('passes when every record is public', async () => {
    lookup.mockResolvedValue([{ address: '93.184.216.34' }, { address: '2606:2800:220:1:248:1893:25c8:1946' }]);
    await expect(assertResolvesToPublicAddress('example.com')).resolves.toBeUndefined();
    expect(lookup).toHaveBeenCalledWith('example.com', { all: true, verbatim: true });
  });

  it('rejects a public hostname with one private record (rebinding, nip.io)', async () => {
    lookup.mockResolvedValue([{ address: '93.184.216.34' }, { address: '10.0.0.5' }]);
    await expect(assertResolvesToPublicAddress('evil.example')).rejects.toBeInstanceOf(UnsafeHostError);
    lookup.mockResolvedValue([{ address: '169.254.169.254' }]);
    await expect(assertResolvesToPublicAddress('169-254-169-254.nip.io')).rejects.toBeInstanceOf(UnsafeHostError);
  });

  it('rejects unresolvable hosts and empty answers', async () => {
    lookup.mockRejectedValue(new Error('ENOTFOUND'));
    await expect(assertResolvesToPublicAddress('nope.invalid')).rejects.toBeInstanceOf(UnsafeHostError);
    lookup.mockResolvedValue([]);
    await expect(assertResolvesToPublicAddress('empty.example')).rejects.toBeInstanceOf(UnsafeHostError);
  });

  it('judges IP literals without a lookup', async () => {
    await expect(assertResolvesToPublicAddress('[::1]')).rejects.toBeInstanceOf(UnsafeHostError);
    await expect(assertResolvesToPublicAddress('8.8.8.8')).resolves.toBeUndefined();
    expect(lookup).not.toHaveBeenCalled();
  });
});
