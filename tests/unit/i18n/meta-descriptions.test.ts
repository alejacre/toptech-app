// @vitest-environment node
import { describe, expect, it } from 'vitest';
import es from '../../../messages/es.json';
import en from '../../../messages/en.json';
import fr from '../../../messages/fr.json';
import it_ from '../../../messages/it.json';
import { getSalaryMetadata } from '../../../src/app/[locale]/(app)/salary/metadata';

// SEO-04: search results show about 155 characters; much shorter descriptions waste the snippet.
const INDEXABLE = [
  'home',
  'pricing',
  'cvRoast',
  'brandBoost',
  'coverLetter',
  'resumeBuilder',
  'mockInterview',
  'resources',
  'contact',
  'enterprise',
  'privacy',
  'terms',
  'cookies',
] as const;
const MIN = 120;
const MAX = 155;
const LOCALES = { es, en, fr, it: it_ } as const;

describe('meta descriptions of indexable pages', () => {
  for (const [locale, messages] of Object.entries(LOCALES)) {
    const metadata = messages.metadata as Record<string, { description: string }>;
    it.each(INDEXABLE)(`${locale} %s is ${MIN}-${MAX} characters`, (page) => {
      const { length } = metadata[page].description;
      expect(length).toBeGreaterThanOrEqual(MIN);
      expect(length).toBeLessThanOrEqual(MAX);
    });

    it(`${locale} salary is ${MIN}-${MAX} characters`, () => {
      const { length } = String(getSalaryMetadata(locale).description);
      expect(length).toBeGreaterThanOrEqual(MIN);
      expect(length).toBeLessThanOrEqual(MAX);
    });
  }
});
