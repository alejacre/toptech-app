// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  PURCHASE_CONFIRMATION_LOCALES,
  purchaseConfirmationArgValidator,
  purchaseConfirmationLocaleValidator,
  salaryLocaleValidator,
  toPurchaseConfirmationLocale,
} from '../../../convex/lib/validators';

/**
 * The stored values these validators accept (salary analyses, purchase
 * confirmations): a change here is a schema change, so the sets are pinned.
 */
describe('stored literal sets', () => {
  it('accepts the four shipped locales, in order, for salary context and purchases', () => {
    const literals = (validator: { members: { value: string }[] }) => validator.members.map(({ value }) => value);
    expect(literals(salaryLocaleValidator)).toEqual(['es', 'en', 'fr', 'it']);
    expect(literals(purchaseConfirmationLocaleValidator)).toEqual(['es', 'en', 'fr', 'it']);
    expect([...PURCHASE_CONFIRMATION_LOCALES]).toEqual(['es', 'en', 'fr', 'it']);
  });

  it('accepts only the tools-only contract version on a purchase', () => {
    const { contractVersion } = purchaseConfirmationArgValidator.fields;
    expect(contractVersion).toMatchObject({ kind: 'literal', value: 'tools-2026-11', isOptional: 'optional' });
  });

  it('reads an unknown or missing purchase locale as Spanish', () => {
    expect(toPurchaseConfirmationLocale('fr')).toBe('fr');
    expect(toPurchaseConfirmationLocale('de')).toBe('es');
    expect(toPurchaseConfirmationLocale(undefined)).toBe('es');
    expect(toPurchaseConfirmationLocale(null)).toBe('es');
  });
});
