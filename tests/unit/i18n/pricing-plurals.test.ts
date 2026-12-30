// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createTranslator } from 'next-intl';
import es from '../../../messages/es.json';
import en from '../../../messages/en.json';
import fr from '../../../messages/fr.json';
import it_ from '../../../messages/it.json';

// The global next-intl mock has no createTranslator; use the real formatter.
vi.mock('next-intl', async (importOriginal) => importOriginal());

/**
 * Plan cards print per-tool limits ("1 use", "24 uses"). A plain "{count} uses"
 * message rendered "1 uses" on the Free plan, so the label must pluralise.
 */
const CASES = [
  { locale: 'es', messages: es, one: '1 uso', other: '24 usos' },
  { locale: 'en', messages: en, one: '1 use', other: '24 uses' },
  { locale: 'fr', messages: fr, one: '1 utilisation', other: '24 utilisations' },
  { locale: 'it', messages: it_, one: '1 uso', other: '24 usi' },
] as const;

describe('pricing usage limit label', () => {
  it.each(CASES)('pluralises the per-tool limit in $locale', ({ locale, messages, one, other }) => {
    const t = createTranslator({ locale, messages, namespace: 'pages.pricing.limits' });
    expect(t('uses', { count: 1 })).toBe(one);
    expect(t('uses', { count: 24 })).toBe(other);
  });

  // The voice interview is metered in minutes: "5 min" on Free, "60 min" on Pro.
  it.each(CASES)('prints voice interview minutes in $locale', ({ locale, messages }) => {
    const t = createTranslator({ locale, messages, namespace: 'pages.pricing.limits' });
    expect(t('minutes', { count: 1 })).toBe('1 min');
    expect(t('minutes', { count: 60 })).toBe('60 min');
  });
});
