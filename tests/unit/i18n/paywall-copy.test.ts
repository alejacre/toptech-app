// @vitest-environment node
import { describe, expect, it } from 'vitest';
import es from '../../../messages/es.json';
import en from '../../../messages/en.json';
import fr from '../../../messages/fr.json';
import it_ from '../../../messages/it.json';

/**
 * The tool paywall shows at the moment a user decides to buy. Pro has
 * per-tool limits (see PLAN_LIMITS), so the copy must not promise
 * unlimited access. Elite is no longer sold, so it is never named.
 */
const LOCALES = { es, en, fr, it: it_ } as const;
const UNLIMITED = /ilimitad|unlimited|illimit|sin l[ií]mite|sans limite|senza limit/i;

describe.each(Object.entries(LOCALES))('tool paywall copy (%s)', (_locale, messages) => {
  it('does not promise unlimited access', () => {
    const { title, subtitle, subtitleWithCounts } = messages.auth.entitlementGate;
    expect(`${title} ${subtitle} ${subtitleWithCounts}`).not.toMatch(UNLIMITED);
  });

  it('names the Pro allowance and never the retired Elite plan', () => {
    const { subtitle, subtitleWithCounts } = messages.auth.entitlementGate;
    expect(subtitleWithCounts).toContain('{pro}');
    expect(`${subtitle} ${subtitleWithCounts}`).not.toMatch(/elite/i);
  });
});
