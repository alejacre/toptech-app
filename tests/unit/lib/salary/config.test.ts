// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  getAllowedCurrencyCodes,
  getDefaultCurrencyCode,
  isSalaryCurrencyAllowed,
  withSalaryContextDefaults,
} from '@/lib/salary/config';

describe('salary market configuration', () => {
  it.each([
    ['ES', 'EUR'],
    ['US', 'USD'],
    ['GB', 'GBP'],
    ['CH', 'CHF'],
    ['CA', 'CAD'],
    ['MX', 'MXN'],
    ['BR', 'BRL'],
  ] as const)('uses %s local market currency %s', (countryCode, currencyCode) => {
    expect(getDefaultCurrencyCode(countryCode)).toBe(currencyCode);
    expect(isSalaryCurrencyAllowed(countryCode, currencyCode)).toBe(true);
  });

  it('allows selected international compensation currencies without accepting arbitrary combinations', () => {
    expect(getAllowedCurrencyCodes('CH')).toEqual(['CHF', 'EUR', 'USD']);
    expect(isSalaryCurrencyAllowed('ES', 'USD')).toBe(true);
    expect(isSalaryCurrencyAllowed('US', 'EUR')).toBe(false);
    expect(isSalaryCurrencyAllowed('ES', 'GBP')).toBe(false);
    expect(isSalaryCurrencyAllowed('BR', 'MXN')).toBe(false);
  });

  it('applies explicit historical defaults', () => {
    expect(withSalaryContextDefaults({})).toEqual({
      countryCode: 'ES',
      currencyCode: 'EUR',
      payPeriod: 'annual',
      locale: 'es',
    });
  });

  it('derives a missing currency from an already persisted market', () => {
    expect(withSalaryContextDefaults({ countryCode: 'CA' })).toMatchObject({
      countryCode: 'CA',
      currencyCode: 'CAD',
      payPeriod: 'annual',
      locale: 'es',
    });
  });
});
