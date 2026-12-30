// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { authEmailLocaleFromUrl } from '../../../convex/auth';

describe('authEmailLocaleFromUrl', () => {
  it('reads the locale the client folded into redirectTo', () => {
    expect(authEmailLocaleFromUrl('https://www.toptech.es?locale=en&code=123456')).toBe('en');
    expect(authEmailLocaleFromUrl('https://www.toptech.es/?locale=fr&code=1')).toBe('fr');
  });

  it('falls back to Spanish for missing, unknown or malformed values', () => {
    expect(authEmailLocaleFromUrl(undefined)).toBe('es');
    expect(authEmailLocaleFromUrl('https://www.toptech.es?code=1')).toBe('es');
    expect(authEmailLocaleFromUrl('https://www.toptech.es?locale=de')).toBe('es');
    expect(authEmailLocaleFromUrl('https://www.toptech.es?locale=__proto__')).toBe('es');
    expect(authEmailLocaleFromUrl('not a url')).toBe('es');
  });
});
