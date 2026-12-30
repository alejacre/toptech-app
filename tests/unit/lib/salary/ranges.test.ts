// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { clampSalaryRanges, isBaseRangeTooWide } from '@/lib/salary/ranges';

describe('salary range normalization', () => {
  it('uses relative limits without reintroducing an absolute 20k cap', () => {
    const result = clampSalaryRanges({
      baseRange: { low: 100_000, median: 150_000, high: 200_000 },
      totalCompRange: { low: 120_000, high: 240_000 },
      byCompanyType: [
        {
          type: 'Large technology company',
          baseRange: { low: 100_000, high: 200_000 },
          notes: 'Broad input range',
        },
      ],
    });
    const base = result.baseRange as { low: number; median: number; high: number };
    const total = result.totalCompRange as { low: number; high: number };
    const company = (result.byCompanyType as Array<{ baseRange: { low: number; high: number } }>)[0].baseRange;

    expect(base.high / base.low).toBeLessThanOrEqual(1.3);
    expect(base.high - base.low).toBeGreaterThan(20_000);
    expect(base.median).toBe(Math.round((base.low + base.high) / 2));
    expect(total.high / total.low).toBeLessThanOrEqual(1.4);
    expect(company.high / company.low).toBeLessThanOrEqual(1.3);
  });

  it('preserves two-decimal precision for hourly ranges', () => {
    const result = clampSalaryRanges(
      {
        baseRange: { low: 100.25, median: 135.5, high: 170.75 },
        totalCompRange: { low: 110.15, high: 190.85 },
        byCompanyType: [
          {
            type: 'Product company',
            baseRange: { low: 99.95, high: 170.45 },
            notes: 'Hourly input',
          },
        ],
      },
      'hourly',
    );
    const base = result.baseRange as { low: number; median: number; high: number };
    const total = result.totalCompRange as { low: number; high: number };

    expect(base.high / base.low).toBeLessThanOrEqual(1.3);
    expect(base.low).not.toBe(Math.round(base.low));
    expect(base.high).not.toBe(Math.round(base.high));
    expect(base.median).toBeCloseTo((base.low + base.high) / 2, 2);
    expect(total.high / total.low).toBeLessThanOrEqual(1.4);
  });

  it('returns hourly ranges already inside the ratio unchanged, to the cent', () => {
    for (const [low, high] of [
      [10, 11.37],
      [10.05, 11.42],
      [10.07, 11.44],
    ]) {
      const result = clampSalaryRanges({ baseRange: { low, median: 0, high }, byCompanyType: [] }, 'hourly');
      expect(result.baseRange).toMatchObject({ low, high });
    }
  });

  it('clamps an hourly range to whole cents within the ratio', () => {
    const result = clampSalaryRanges({ baseRange: { low: 10.07, median: 0, high: 20.13 } }, 'hourly');
    const base = result.baseRange as { low: number; high: number };
    expect(base.high / base.low).toBeLessThanOrEqual(1.3 + 1e-9);
    expect(Math.round(base.low * 100)).toBeCloseTo(base.low * 100, 9);
    expect(Math.round(base.high * 100)).toBeCloseTo(base.high * 100, 9);
  });
});

describe('isBaseRangeTooWide', () => {
  it('flags a base range above the 1.30 ratio the advice would no longer match once clamped', () => {
    expect(isBaseRangeTooWide({ baseRange: { low: 40000, median: 50000, high: 60000 } })).toBe(true);
    expect(isBaseRangeTooWide({ baseRange: { low: 40000, median: 46000, high: 52000 } })).toBe(false);
    expect(isBaseRangeTooWide({ baseRange: { low: 40000, median: 46100, high: 52200 } })).toBe(true);
    expect(isBaseRangeTooWide({})).toBe(false);
  });
});
