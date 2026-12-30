import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACQUISITION_ATTEMPTS_KEY,
  ACQUISITION_STORAGE_KEY,
  capturePendingTouch,
  clearStoredTouch,
  countFailedSend,
  dropAuthReturnParam,
  landingHref,
  oauthReturnPath,
  pendingTouchParams,
  pendingUtmParams,
  persistPendingTouch,
  readStoredTouch,
  readTouchFromLocation,
  withSearchParams,
} from '@/lib/acquisition';

const OWN_HOST = 'www.toptech.es';

describe('readTouchFromLocation', () => {
  it('reads UTM labels and the landing path, never the query string', () => {
    const touch = readTouchFromLocation(
      'https://www.toptech.es/es?utm_source=LinkedIn&utm_medium=post&utm_campaign=lanzamiento_oct&email=ana@test.com',
      '',
      OWN_HOST,
    );

    expect(touch).toEqual({ source: 'linkedin', medium: 'post', campaign: 'lanzamiento_oct', landingPath: '/es' });
  });

  it('records which ad click ID was present without keeping its value', () => {
    const touch = readTouchFromLocation('https://www.toptech.es/?gclid=Cj0KCQ-secret', '', OWN_HOST);

    expect(touch).toEqual({ clickIdType: 'gclid', landingPath: '/' });
  });

  it('keeps only the host of an external referrer', () => {
    const touch = readTouchFromLocation(
      'https://www.toptech.es/es/precios',
      'https://www.reddit.com/r/spain/comments/abc?share=1',
      OWN_HOST,
    );

    expect(touch).toEqual({ referrerHost: 'www.reddit.com', landingPath: '/es/precios' });
  });

  it('ignores sign-in and checkout round-trips that come back through Google, Convex or Stripe', () => {
    for (const referrer of [
      'https://accounts.google.com/',
      'https://happy-animal-123.convex.site/',
      'https://checkout.stripe.com/c/pay/cs_live',
    ]) {
      expect(readTouchFromLocation('https://www.toptech.es/es/app', referrer, OWN_HOST)).toBeNull();
    }
  });

  it('ignores the LinkedIn sign-in return but keeps a real LinkedIn referral', () => {
    const linkedin = 'https://www.linkedin.com/';
    // The URL as the page sees it: Convex Auth's middleware has already removed `code`.
    expect(readTouchFromLocation('https://www.toptech.es/auth/signup?auth_return=1', linkedin, OWN_HOST)).toBeNull();
    expect(readTouchFromLocation('https://www.toptech.es/es/blog', linkedin, OWN_HOST)).toMatchObject({
      referrerHost: 'www.linkedin.com',
    });
  });

  it('ignores internal navigation and plain direct visits', () => {
    expect(readTouchFromLocation('https://www.toptech.es/es/app', 'https://toptech.es/es', OWN_HOST)).toBeNull();
    expect(readTouchFromLocation('https://www.toptech.es/es', '', OWN_HOST)).toBeNull();
  });

  it('keeps the campaign forwarded through an OAuth return, without the provider as referrer', () => {
    expect(
      readTouchFromLocation(
        'https://www.toptech.es/auth/signup?auth_return=1&utm_source=linkedin&utm_campaign=oct&gclid=',
        'https://www.linkedin.com/',
        OWN_HOST,
      ),
    ).toEqual({ source: 'linkedin', campaign: 'oct', clickIdType: 'gclid', landingPath: '/auth/signup' });
  });

  it('takes the campaign from a same-site referrer when a tap left the tagged landing before the tracker loaded', () => {
    expect(
      readTouchFromLocation(
        'https://www.toptech.es/es/precios',
        'https://toptech.es/es?utm_source=newsletter&utm_medium=email&fbclid=abc',
        OWN_HOST,
      ),
    ).toEqual({ source: 'newsletter', medium: 'email', clickIdType: 'fbclid', landingPath: '/es' });
  });

  it('prefers the campaign of the page itself over a tagged same-site referrer', () => {
    expect(
      readTouchFromLocation(
        'https://www.toptech.es/es/precios?utm_source=instagram',
        'https://www.toptech.es/es?utm_source=newsletter',
        OWN_HOST,
      ),
    ).toEqual({ source: 'instagram', landingPath: '/es/precios' });
  });
});

describe('landingHref', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
  });

  it('reads the URL the document loaded with, not where client navigation has moved since', () => {
    window.history.replaceState(null, '', '/es/app');
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      { name: 'https://www.toptech.es/es?utm_source=linkedin' } as PerformanceEntry,
    ]);

    expect(landingHref()).toBe('https://www.toptech.es/es?utm_source=linkedin');
  });

  it('uses the current URL when the browser has no navigation entry', () => {
    window.history.replaceState(null, '', '/es?utm_source=linkedin');
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([]);

    expect(landingHref()).toBe(`${window.location.origin}/es?utm_source=linkedin`);
  });
});

describe('dropAuthReturnParam', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('removes only the OAuth return marker from the address bar', () => {
    window.history.replaceState(null, '', '/es/oferta?checkout=1&auth_return=1&utm_source=linkedin#top');

    dropAuthReturnParam();

    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(
      '/es/oferta?checkout=1&utm_source=linkedin#top',
    );
  });
});

const DAY_MS = 24 * 60 * 60 * 1000;

describe('stored touch', () => {
  beforeEach(() => {
    localStorage.clear();
    clearStoredTouch();
  });

  it('returns a valid stored touch, re-normalized', () => {
    const capturedAt = Date.now() - DAY_MS;
    localStorage.setItem(
      ACQUISITION_STORAGE_KEY,
      JSON.stringify({ touch: { source: ' LinkedIn ', email: 'ana@test.com' }, capturedAt }),
    );

    expect(readStoredTouch()).toEqual({ touch: { source: 'linkedin' }, capturedAt });
  });

  it.each([
    ['not JSON', '{'],
    ['no capturedAt', JSON.stringify({ touch: { source: 'linkedin' } })],
    ['a non-numeric capturedAt', JSON.stringify({ touch: { source: 'linkedin' }, capturedAt: '2026-11-01' })],
    ['a non-finite capturedAt', '{"touch":{"source":"linkedin"},"capturedAt":1e999}'],
    ['no touch', JSON.stringify({ capturedAt: 1 })],
    ['nothing attributable', JSON.stringify({ touch: { landingPath: '/es' }, capturedAt: Date.now() })],
  ])('treats a stored value with %s as absent and removes it', (_case, value) => {
    localStorage.setItem(ACQUISITION_STORAGE_KEY, value);

    expect(readStoredTouch()).toBeNull();
    expect(localStorage.getItem(ACQUISITION_STORAGE_KEY)).toBeNull();
  });

  it('treats a touch older than 30 days as absent, so a new landing replaces it', () => {
    const old = { touch: { source: 'newsletter' }, capturedAt: Date.now() - 31 * DAY_MS };
    localStorage.setItem(ACQUISITION_STORAGE_KEY, JSON.stringify(old));

    expect(readStoredTouch()).toBeNull();

    const now = Date.now();
    capturePendingTouch({ source: 'linkedin' }, now);
    persistPendingTouch();
    expect(JSON.parse(localStorage.getItem(ACQUISITION_STORAGE_KEY)!)).toEqual({
      touch: { source: 'linkedin' },
      capturedAt: now,
    });
  });

  it('drops the failed-send count with an expired touch, so a new touch starts at zero', () => {
    const old = { touch: { source: 'newsletter' }, capturedAt: Date.now() - 31 * DAY_MS };
    localStorage.setItem(ACQUISITION_STORAGE_KEY, JSON.stringify(old));
    localStorage.setItem(ACQUISITION_ATTEMPTS_KEY, '4');

    expect(readStoredTouch()).toBeNull();
    expect(localStorage.getItem(ACQUISITION_ATTEMPTS_KEY)).toBeNull();
  });

  it('resets the failed-send count when a new touch is stored', () => {
    localStorage.setItem(ACQUISITION_ATTEMPTS_KEY, '4');
    capturePendingTouch({ source: 'linkedin' }, Date.now());

    persistPendingTouch();

    expect(localStorage.getItem(ACQUISITION_ATTEMPTS_KEY)).toBeNull();
  });

  it('asks to drop the touch when the failed-send count cannot be written (storage full), so retries stay bounded', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });

    expect(countFailedSend()).toBe(true);
  });

  it('counts failed sends and asks to drop the touch on the fifth', () => {
    expect([1, 2, 3, 4, 5].map(() => countFailedSend())).toEqual([false, false, false, false, true]);
  });

  it('never overwrites a stored touch younger than 30 days', () => {
    const recent = { touch: { source: 'newsletter' }, capturedAt: Date.now() - 29 * DAY_MS };
    localStorage.setItem(ACQUISITION_STORAGE_KEY, JSON.stringify(recent));

    capturePendingTouch({ source: 'linkedin' }, Date.now());
    persistPendingTouch();

    expect(JSON.parse(localStorage.getItem(ACQUISITION_STORAGE_KEY)!)).toEqual(recent);
  });
});

describe('forwarding the in-memory touch through round trips', () => {
  beforeEach(() => clearStoredTouch());

  it('marks the OAuth return and carries the campaign and click-ID type, never a value', () => {
    capturePendingTouch(
      { source: 'linkedin', medium: 'social', campaign: 'oct', clickIdType: 'li_fat_id', referrerHost: 'lnkd.in' },
      Date.now(),
    );

    expect(oauthReturnPath('/auth/signup')).toBe(
      '/auth/signup?auth_return=1&utm_source=linkedin&utm_medium=social&utm_campaign=oct&li_fat_id=',
    );
  });

  it('keeps the campaign the destination already carries and never mixes in the one in memory', () => {
    capturePendingTouch({ source: 'linkedin', campaign: 'oct', clickIdType: 'gclid' }, Date.now());

    expect(oauthReturnPath('/es/oferta?checkout=1&utm_source=newsletter')).toBe(
      '/es/oferta?checkout=1&utm_source=newsletter&auth_return=1',
    );
    expect(oauthReturnPath('/es/oferta?utm_term=cv')).toBe('/es/oferta?utm_term=cv&auth_return=1');
    expect(withSearchParams('/pricing?plan=pro&msclkid=', pendingTouchParams())).toBe('/pricing?plan=pro&msclkid=');
    expect(withSearchParams('/pricing?plan=pro', pendingTouchParams())).toBe(
      '/pricing?plan=pro&utm_source=linkedin&utm_campaign=oct&gclid=',
    );
  });

  it('only marks the return when no campaign is in memory', () => {
    expect(oauthReturnPath('/en/auth/login')).toBe('/en/auth/login?auth_return=1');
    expect(pendingUtmParams()).toEqual([]);
  });

  it('gives the offer resume only the UTM labels', () => {
    capturePendingTouch({ source: 'linkedin', term: 'cv', clickIdType: 'gclid', landingPath: '/es' }, Date.now());

    expect(pendingUtmParams()).toEqual([
      ['utm_source', 'linkedin'],
      ['utm_term', 'cv'],
    ]);
  });
});
