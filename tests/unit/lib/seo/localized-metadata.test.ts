// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SITE_URL, buildLocalizedMetadata } from '@/lib/seo/localized-metadata';

describe('buildLocalizedMetadata', () => {
  const copy = { title: 'Salary Negotiation', description: 'How to ask for more (and get it)' };

  it('uses the given copy with a locale canonical and hreflang alternates', () => {
    const metadata = buildLocalizedMetadata('en', copy, '/resources/negociacion-salarial');
    expect(metadata.title).toBe(copy.title);
    expect(metadata.description).toBe(copy.description);
    expect(metadata.alternates?.canonical).toBe(`${SITE_URL}/en/resources/negociacion-salarial`);
    expect(metadata.alternates?.languages).toMatchObject({
      es: `${SITE_URL}/resources/negociacion-salarial`,
      it: `${SITE_URL}/it/resources/negociacion-salarial`,
      'x-default': `${SITE_URL}/resources/negociacion-salarial`,
    });
    expect(metadata.openGraph).toMatchObject({ locale: 'en_US', url: `${SITE_URL}/en/resources/negociacion-salarial` });
    expect(metadata.robots).toBeUndefined();
  });

  it('marks the page noindex on request', () => {
    expect(buildLocalizedMetadata('fr', copy, '/resources/x', { noIndex: true }).robots).toEqual({
      index: false,
      follow: false,
    });
  });
});
