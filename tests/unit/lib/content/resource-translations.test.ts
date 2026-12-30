// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { RESOURCE_TRANSLATIONS, localizeResource } from '@/lib/content/resource-translations';

const stored = {
  _id: 'r1',
  slug: 'negociacion-salarial',
  title: 'Negociación Salarial ',
  description: 'Cómo pedir más (y conseguirlo)',
  longDescription: 'Todo lo que necesitas saber para negociar tu salario con confianza.',
  features: ['Scripts de negociación reales'],
  category: 'guide',
  downloads: 12,
};

describe('localizeResource', () => {
  it('keeps the stored Spanish copy for the default locale, trimming the title', () => {
    const result = localizeResource(stored, 'es');
    expect(result.title).toBe('Negociación Salarial');
    expect(result.description).toBe(stored.description);
    expect(result.features).toEqual(stored.features);
  });

  it.each(['en', 'fr', 'it'] as const)('replaces the user-facing copy for %s', (locale) => {
    const result = localizeResource(stored, locale);
    const copy = RESOURCE_TRANSLATIONS[locale]['negociacion-salarial'];
    expect(result).toMatchObject({
      title: copy.title,
      description: copy.description,
      longDescription: copy.longDescription,
      features: copy.features,
      slug: stored.slug,
      downloads: stored.downloads,
    });
  });

  it('drops Spanish long copy when the translation only has a short description', () => {
    const result = localizeResource({ ...stored, slug: 'feedback', longDescription: 'Texto largo' }, 'en');
    expect(result.description).toBe(RESOURCE_TRANSLATIONS.en.feedback.description);
    expect(result.longDescription).toBeUndefined();
  });

  it('falls back to the stored copy for slugs without a translation and unknown locales', () => {
    const untranslated = { ...stored, slug: 'nuevo-recurso' };
    expect(localizeResource(untranslated, 'fr').description).toBe(stored.description);
    expect(localizeResource(stored, 'de').description).toBe(stored.description);
  });
});

describe('RESOURCE_TRANSLATIONS', () => {
  it('translates the same resources, with the same fields, in every non-default locale', () => {
    const shape = (locale: keyof typeof RESOURCE_TRANSLATIONS) =>
      Object.fromEntries(
        Object.entries(RESOURCE_TRANSLATIONS[locale]).map(([slug, copy]) => [
          slug,
          { fields: Object.keys(copy).sort(), features: copy.features?.length ?? 0 },
        ]),
      );
    expect(shape('fr')).toEqual(shape('en'));
    expect(shape('it')).toEqual(shape('en'));
  });
});
