// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { DEFAULT_LOCALE, LOCALES, isLocale, localizedPath, resolveLocale, stripLocalePrefix } from '@/i18n/locales';
import { routing } from '@/i18n/routing';

describe('locales', () => {
  it('is the list the router serves', () => {
    expect(routing.locales).toEqual(LOCALES);
    expect(routing.defaultLocale).toBe(DEFAULT_LOCALE);
  });

  it('accepts only supported locales', () => {
    expect(isLocale('fr')).toBe(true);
    expect(isLocale('de')).toBe(false);
    expect(isLocale(undefined)).toBe(false);
    expect(resolveLocale('it')).toBe('it');
    expect(resolveLocale('pt')).toBe('es');
    expect(resolveLocale(null, 'en')).toBe('en');
  });

  it('builds the served path: no prefix for Spanish, a prefix for the rest', () => {
    expect(localizedPath('es', '/salary')).toBe('/salary');
    expect(localizedPath('en', '/salary')).toBe('/en/salary');
    expect(localizedPath('fr', 'cv-roast')).toBe('/fr/cv-roast');
    expect(localizedPath('it', '/')).toBe('/it');
    expect(localizedPath('es', '/')).toBe('/');
  });

  it('strips only a whole locale segment', () => {
    expect(stripLocalePrefix('/en/cv-roast')).toBe('/cv-roast');
    expect(stripLocalePrefix('/fr')).toBe('/');
    expect(stripLocalePrefix('/english-courses')).toBe('/english-courses');
    expect(stripLocalePrefix('/salary')).toBe('/salary');
  });
});
