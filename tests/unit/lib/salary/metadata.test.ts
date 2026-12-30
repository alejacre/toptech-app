// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getSalaryMetadata } from '../../../../src/app/[locale]/(app)/salary/metadata';

describe('Salary Radar metadata', () => {
  it.each([
    ['es', 'Calculadora de salarios tech', 'https://www.toptech.es/salary'],
    ['en', 'Tech salary calculator', 'https://www.toptech.es/en/salary'],
    ['fr', 'Calculateur de salaires tech', 'https://www.toptech.es/fr/salary'],
    ['it', 'Calcolatore di stipendi tech', 'https://www.toptech.es/it/salary'],
  ])('localizes metadata for %s', (locale, title, url) => {
    const metadata = getSalaryMetadata(locale);

    expect(metadata.title).toContain(title);
    expect(metadata.description).toBeTruthy();
    // Canonical host is www (the apex redirects), so every emitted URL uses it.
    expect(metadata.openGraph).toMatchObject({ url });
    expect(metadata.alternates?.canonical).toBe(url);
  });

  it('advertises every locale plus x-default in hreflang', () => {
    const languages = getSalaryMetadata('es').alternates?.languages ?? {};
    expect(languages).toEqual({
      es: 'https://www.toptech.es/salary',
      en: 'https://www.toptech.es/en/salary',
      fr: 'https://www.toptech.es/fr/salary',
      it: 'https://www.toptech.es/it/salary',
      'x-default': 'https://www.toptech.es/salary',
    });
  });

  // SEO-03: the page override used to replace the shared card, dropping image, locale, type and siteName.
  it.each([
    ['es', 'es_ES'],
    ['it', 'it_IT'],
  ])('keeps the shared social card for %s', (locale, ogLocale) => {
    const metadata = getSalaryMetadata(locale);
    expect(metadata.openGraph).toMatchObject({
      type: 'website',
      siteName: 'TŌPTĒCH',
      locale: ogLocale,
      images: [expect.objectContaining({ url: '/images/og-default.png', width: 1200, height: 630 })],
    });
    expect(metadata.twitter).toMatchObject({ card: 'summary_large_image', images: ['/images/og-default.png'] });
    // The social copy stays the salary-specific one.
    expect(metadata.openGraph?.description).not.toBe(metadata.description);
  });

  it('falls back to English metadata for an unsupported locale', () => {
    expect(getSalaryMetadata('de').title).toContain('Tech salary calculator');
  });
});
