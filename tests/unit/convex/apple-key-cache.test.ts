// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppleKeyCache } from '../../../convex/lib/appleNative';

/**
 * Apple's signing keys are cached in memory for a short time: a sign-in that
 * names a known `kid` costs no request to Apple, an unknown `kid` (key
 * rotation) refetches once, and a hung request is aborted.
 */

const jwks = (...kids: string[]) => ({ keys: kids.map((kid) => ({ kty: 'RSA', kid, n: 'AQAB', e: 'AQAB' })) });

function setup(responses: object[], { ttlMs = 600_000, refetchCooldownMs = 60_000, timeoutMs = 5_000 } = {}) {
  let clock = 1_000_000;
  const fetchKeys = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(responses.shift() ?? jwks()));
  const cache = createAppleKeyCache({
    fetch: fetchKeys as unknown as typeof fetch,
    now: () => clock,
    ttlMs,
    refetchCooldownMs,
    timeoutMs,
  });
  return { cache, fetchKeys, advance: (ms: number) => (clock += ms) };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Apple key cache', () => {
  it('reuses the keys while they are fresh and refetches after the TTL', async () => {
    const { cache, fetchKeys, advance } = setup([jwks('k1'), jwks('k1')]);

    expect(await cache.keysFor('k1')).toEqual(jwks('k1'));
    advance(599_000);
    await cache.keysFor('k1');
    expect(fetchKeys).toHaveBeenCalledTimes(1);

    advance(2_000);
    await cache.keysFor('k1');
    expect(fetchKeys).toHaveBeenCalledTimes(2);
  });

  it('refetches once when a token names a key it has not seen (rotation)', async () => {
    const { cache, fetchKeys, advance } = setup([jwks('k1'), jwks('k1', 'k2')]);
    await cache.keysFor('k1');
    advance(61_000);

    expect(await cache.keysFor('k2')).toEqual(jwks('k1', 'k2'));
    expect(fetchKeys).toHaveBeenCalledTimes(2);
  });

  it('refetches for a key published just after the last fetch', async () => {
    const { cache, fetchKeys, advance } = setup([jwks('k1'), jwks('k1', 'k2')]);
    await cache.keysFor('k1');
    advance(1_000);

    expect(await cache.keysFor('k2')).toEqual(jwks('k1', 'k2'));
    expect(fetchKeys).toHaveBeenCalledTimes(2);
  });

  it('does not let unknown kids force a request on every sign-in', async () => {
    const { cache, fetchKeys, advance } = setup([jwks('k1'), jwks('k1'), jwks('k1')]);
    await cache.keysFor('k1');

    // One refetch for the first unknown kid; within the cooldown the next ones are answered from the cache.
    await cache.keysFor('random-1');
    await cache.keysFor('random-2');
    advance(59_000);
    await cache.keysFor('random-3');
    expect(fetchKeys).toHaveBeenCalledTimes(2);

    advance(1_000);
    await cache.keysFor('random-4');
    expect(fetchKeys).toHaveBeenCalledTimes(3);
  });

  it('aborts a request Apple does not answer in time', async () => {
    vi.useFakeTimers();
    const hang = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const cache = createAppleKeyCache({
      fetch: hang as unknown as typeof fetch,
      now: () => Date.now(),
      ttlMs: 600_000,
      refetchCooldownMs: 60_000,
      timeoutMs: 5_000,
    });

    const pending = cache.keysFor('k1').then(
      () => 'resolved',
      () => 'rejected',
    );
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await pending).toBe('rejected');
    expect(hang.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('fails the sign-in when Apple answers with an error', async () => {
    const failing = vi.fn(async () => new Response('down', { status: 503 }));
    const cache = createAppleKeyCache({
      fetch: failing as unknown as typeof fetch,
      now: () => 0,
      ttlMs: 600_000,
      refetchCooldownMs: 60_000,
      timeoutMs: 5_000,
    });

    await expect(cache.keysFor('k1')).rejects.toThrow(/503/);
  });
});
