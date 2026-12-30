// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * Ensures every locale file has the same key tree. If a translator adds
 * a key in `en.json` but forgets the others, this test fails loudly
 * instead of silently rendering the raw key in production.
 *
 * Also checks that ICU-style interpolation placeholders ({name}, {count, plural, ...})
 * match across locales, which catches the most common i18n bug:
 * "translated this but forgot the {variable}".
 */

const LOCALES = ['en', 'es', 'fr', 'it'] as const;
const REFERENCE_LOCALE = 'es'; // default locale for this app

type TranslationNode = string | { [key: string]: TranslationNode };

function loadLocale(locale: string): Record<string, TranslationNode> {
  const path = resolve(process.cwd(), `messages/${locale}.json`);
  return JSON.parse(readFileSync(path, 'utf-8'));
}

/** Collect every leaf path into dot-separated key. */
function collectKeys(obj: TranslationNode, prefix = ''): Set<string> {
  const keys = new Set<string>();
  if (typeof obj === 'string') {
    keys.add(prefix);
    return keys;
  }
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    for (const leaf of collectKeys(v, path)) keys.add(leaf);
  }
  return keys;
}

/** Extract ICU placeholder names from a translation string. */
function extractPlaceholders(s: string): Set<string> {
  const placeholders = new Set<string>();
  // Match {name}, {name, plural, ...}, {name, select, ...} etc. — just capture the name.
  const re = /\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*[,}]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    placeholders.add(m[1]);
  }
  return placeholders;
}

/** Resolve a dot-path against a translation tree. */
function resolvePath(obj: TranslationNode, path: string): string | undefined {
  const parts = path.split('.');
  let node: TranslationNode = obj;
  for (const part of parts) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = node[part];
    if (node === undefined) return undefined;
  }
  return typeof node === 'string' ? node : undefined;
}

/**
 * List keys whose ICU placeholders differ between the reference and a locale.
 * Keys missing on either side are skipped; the key-set test reports those.
 */
function placeholderMismatches(reference: TranslationNode, target: TranslationNode, keys: Iterable<string>): string[] {
  const mismatches: string[] = [];
  for (const key of keys) {
    const refValue = resolvePath(reference, key);
    const locValue = resolvePath(target, key);
    if (!refValue || !locValue) continue;

    const refPlaceholders = [...extractPlaceholders(refValue)].sort();
    const locPlaceholders = [...extractPlaceholders(locValue)].sort();
    if (refPlaceholders.join(',') !== locPlaceholders.join(',')) {
      mismatches.push(
        `${key}: reference has {${refPlaceholders.join(', ')}}, locale has {${locPlaceholders.join(', ')}}`,
      );
    }
  }
  return mismatches;
}

describe('i18n parity', () => {
  const allLocales = Object.fromEntries(LOCALES.map((l) => [l, loadLocale(l)])) as Record<
    (typeof LOCALES)[number],
    Record<string, TranslationNode>
  >;

  const referenceKeys = collectKeys(allLocales[REFERENCE_LOCALE]);

  it.each(LOCALES.filter((l) => l !== REFERENCE_LOCALE))(
    '%s has the same key set as the reference locale (%s)',
    (locale) => {
      const keys = collectKeys(allLocales[locale]);

      const missing = [...referenceKeys].filter((k) => !keys.has(k));
      const extra = [...keys].filter((k) => !referenceKeys.has(k));

      expect(missing, `Keys in '${REFERENCE_LOCALE}' missing from '${locale}'`).toEqual([]);
      expect(extra, `Keys in '${locale}' absent from '${REFERENCE_LOCALE}'`).toEqual([]);
    },
  );

  it.each(LOCALES.filter((l) => l !== REFERENCE_LOCALE))(
    '%s preserves ICU placeholders from the reference locale',
    (locale) => {
      expect(
        placeholderMismatches(allLocales[REFERENCE_LOCALE], allLocales[locale], referenceKeys),
        `Placeholder mismatches in '${locale}' vs '${REFERENCE_LOCALE}'`,
      ).toEqual([]);
    },
  );

  /**
   * Keys that were once copied verbatim from another locale. Brand names and
   * international terms (Email, Dashboard, Junior…) legitimately repeat, so
   * this is a targeted list rather than a blanket "no identical values" rule.
   * Company mottos that are brand terms (Googleyness, Fintech) are excluded.
   */
  const MUST_BE_LOCALIZED = [
    'common.tagline',
    'tools.cvRoast.results.atsScore',
    'landing.social.testimonials.1.role',
    'landing.social.testimonials.2.role',
    'landing.social.testimonials.3.role',
    'landing.social.testimonials.7.role',
    'pages.unsubscribe.success',
    'pages.contact.form.mailSubject',
    ...['amazon', 'apple', 'general', 'microsoft', 'salesforce', 'netflix', 'bcg', 'linkedin', 'loreal'].map(
      (company) => `tools.mockInterview.companies.${company}.tag`,
    ),
  ];

  it.each(LOCALES.filter((l) => l !== 'en'))('%s does not reuse the English copy for localized keys', (locale) => {
    const copied = MUST_BE_LOCALIZED.filter((key) => {
      const enValue = resolvePath(allLocales.en, key);
      const locValue = resolvePath(allLocales[locale], key);
      return enValue !== undefined && enValue === locValue;
    });
    expect(copied, `Keys in '${locale}' identical to en.json`).toEqual([]);
  });

  it('en does not ship Spanish sample copy', () => {
    const copied = MUST_BE_LOCALIZED.filter((key) => {
      const enValue = resolvePath(allLocales.en, key);
      const esValue = resolvePath(allLocales.es, key);
      return enValue !== undefined && enValue === esValue;
    });
    expect(copied).toEqual([]);
  });

  it.each(LOCALES)('%s localizes the stable PDF user-limit error', (locale) => {
    expect(resolvePath(allLocales[locale], 'tools.common.pdf.errors.renderLimitReached')).toEqual(expect.any(String));
  });
});
