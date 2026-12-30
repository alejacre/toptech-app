import type { PayPeriod } from './config';

function precisionFactor(payPeriod: PayPeriod): number {
  return payPeriod === 'hourly' ? 100 : 1;
}

function roundForPeriod(value: number, payPeriod: PayPeriod): number {
  const factor = precisionFactor(payPeriod);
  return Math.round(value * factor) / factor;
}

/** Slack for float error in unit arithmetic; far below one unit (1 € or 1 cent). */
const UNIT_EPSILON = 1e-6;

/**
 * Narrows a range to `maxRatio` around its midpoint. Works in whole units
 * (euros, or cents for hourly pay) so a range already inside the ratio comes
 * back unchanged instead of drifting a cent through `ceil`/`floor` of a float.
 */
function clampRange(
  first: number,
  second: number,
  maxRatio: number,
  payPeriod: PayPeriod,
): { low: number; high: number } {
  const factor = precisionFactor(payPeriod);
  const firstUnits = Math.round(first * factor);
  const secondUnits = Math.round(second * factor);
  const low = Math.max(0, Math.min(firstUnits, secondUnits));
  const high = Math.max(low, Math.max(firstUnits, secondUnits));
  const midpoint = (low + high) / 2;
  const halfSpread = (high - low) / 2;
  const maxHalfForRatio = midpoint > 0 ? (midpoint * (maxRatio - 1)) / (maxRatio + 1) : 0;

  if (halfSpread <= maxHalfForRatio + UNIT_EPSILON) return { low: low / factor, high: high / factor };

  const clampedLow = Math.ceil(midpoint - maxHalfForRatio - UNIT_EPSILON);
  const clampedHigh = Math.floor(midpoint + maxHalfForRatio + UNIT_EPSILON);
  if (clampedLow > clampedHigh) {
    const roundedMidpoint = Math.round(midpoint) / factor;
    return { low: roundedMidpoint, high: roundedMidpoint };
  }

  return { low: clampedLow / factor, high: clampedHigh / factor };
}

/**
 * True when the base range is wider than the 1.30 ratio the prompt asks for.
 * Clamping it after the fact leaves the negotiation tips quoting figures from
 * the wider range, so a job with retries left asks the model for a new answer.
 */
export function isBaseRangeTooWide(result: Record<string, unknown>): boolean {
  const base = result.baseRange as { low?: unknown; high?: unknown } | undefined;
  const low = Number(base?.low);
  const high = Number(base?.high);
  return (
    Number.isFinite(low) && Number.isFinite(high) && low > 0 && Math.max(low, high) / Math.min(low, high) > 1.3 + 1e-9
  );
}

export function clampSalaryRanges(
  result: Record<string, unknown>,
  payPeriod: PayPeriod = 'annual',
): Record<string, unknown> {
  const clamped = { ...result };

  const base = clamped.baseRange as { low: number; median: number; high: number } | undefined;
  if (base?.low != null && base?.high != null) {
    const { low, high } = clampRange(base.low, base.high, 1.3, payPeriod);
    clamped.baseRange = {
      low,
      median: roundForPeriod((low + high) / 2, payPeriod),
      high,
    };
  }

  const total = clamped.totalCompRange as { low: number; high: number } | undefined;
  if (total?.low != null && total?.high != null) {
    clamped.totalCompRange = clampRange(total.low, total.high, 1.4, payPeriod);
  }

  const companies = clamped.byCompanyType as
    Array<{ type: string; baseRange: { low: number; high: number }; notes: string }> | undefined;
  if (Array.isArray(companies)) {
    clamped.byCompanyType = companies.map((company) => {
      if (company.baseRange?.low == null || company.baseRange?.high == null) return company;
      return {
        ...company,
        baseRange: clampRange(company.baseRange.low, company.baseRange.high, 1.3, payPeriod),
      };
    });
  }

  return clamped;
}
