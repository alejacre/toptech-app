// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseIsoDate } from '@/lib/mcp/user/iso-date';

const MESSAGE = 'appliedAt must be a real date (YYYY-MM-DD) or an ISO date-time with offset.';

describe('parseIsoDate', () => {
  it('reads a calendar day as UTC midnight and a date-time with its offset', () => {
    expect(parseIsoDate('2026-10-28', 'appliedAt')).toBe(Date.UTC(2026, 9, 28));
    expect(parseIsoDate('2026-10-28T18:00:00+02:00', 'appliedAt')).toBe(Date.UTC(2026, 9, 28, 16));
  });

  // Date.parse returns NaN for these; the tool must answer with its validation message, not a RangeError.
  it.each(['2026-13-01', '2026-00-10', '2026-12-32', '2026-13-01T10:00:00Z', 'not-a-date'])(
    'refuses %s with the validation message',
    (value) => {
      expect(() => parseIsoDate(value, 'appliedAt')).toThrow(MESSAGE);
    },
  );

  it('refuses a day that rolls over', () => {
    expect(() => parseIsoDate('2026-02-31', 'appliedAt')).toThrow(MESSAGE);
    expect(() => parseIsoDate('2026-02-31T10:00:00Z', 'appliedAt')).toThrow(MESSAGE);
  });
});
