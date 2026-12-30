// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { formatLicenseTime, madridLocalToUtc } from '@/lib/timed-licenses/format';

describe('timed licence time helpers', () => {
  it('reads a datetime-local value as Madrid time in winter and summer', () => {
    expect(madridLocalToUtc('2027-01-20T22:30')).toBe(Date.UTC(2027, 0, 20, 21, 30));
    expect(madridLocalToUtc('2027-05-26T22:30')).toBe(Date.UTC(2027, 4, 26, 20, 30));
    expect(madridLocalToUtc('nope')).toBeNull();
  });

  it('formats in Madrid time', () => {
    expect(formatLicenseTime(Date.UTC(2027, 0, 20, 23, 30), 'es')).toBe('00:30');
  });
});
