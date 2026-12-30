// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { formatSalaryAmount, formatSalaryRange } from '@/lib/salary/format';

describe('salary display formatting', () => {
  it('uses the US market format independently from Spanish response language', () => {
    expect(
      formatSalaryAmount(125_000, {
        countryCode: 'US',
        currencyCode: 'USD',
        payPeriod: 'annual',
        locale: 'es',
      }),
    ).toBe('$125,000/año');
  });

  it('formats a monthly UK package in GBP', () => {
    expect(
      formatSalaryAmount(8_500, {
        countryCode: 'GB',
        currencyCode: 'GBP',
        payPeriod: 'monthly',
        locale: 'en',
      }),
    ).toBe('£8,500/month');
  });

  it('keeps hourly precision for Swiss compensation', () => {
    const formatted = formatSalaryAmount(120.5, {
      countryCode: 'CH',
      currencyCode: 'CHF',
      payPeriod: 'hourly',
      locale: 'fr',
    });

    expect(formatted).toContain('CHF');
    expect(formatted).toContain('120.50');
    expect(formatted).toContain('/heure');
  });

  it('uses the selected market separators for Brazilian pay', () => {
    const formatted = formatSalaryAmount(12_000, {
      countryCode: 'BR',
      currencyCode: 'BRL',
      payPeriod: 'monthly',
      locale: 'it',
    });

    expect(formatted).toContain('R$');
    expect(formatted).toContain('12.000');
    expect(formatted).toContain('/mese');
  });

  it('formats base and total-comp ranges with the same requested units', () => {
    const options = {
      countryCode: 'CA' as const,
      currencyCode: 'CAD' as const,
      payPeriod: 'annual' as const,
      locale: 'en' as const,
    };

    expect(formatSalaryRange({ low: 100_000, high: 130_000 }, options)).toBe('$100,000/year - $130,000/year');
  });

  it('falls back to an em dash for non-finite amounts instead of rendering NaN', () => {
    const options = {
      countryCode: 'ES' as const,
      currencyCode: 'EUR' as const,
      payPeriod: 'annual' as const,
      locale: 'es' as const,
    };

    expect(formatSalaryAmount(Number.NaN, options)).toBe('—');
    expect(formatSalaryAmount(Number.POSITIVE_INFINITY, options)).toBe('—');
    expect(formatSalaryAmount(Number.NEGATIVE_INFINITY, options)).toBe('—');
    expect(formatSalaryRange({ low: Number.NaN, high: 130_000 }, options)).toBe(
      `— - ${formatSalaryAmount(130_000, options)}`,
    );
  });
});
