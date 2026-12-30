// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { formatRelativeDate } from '@/lib/utils/format-relative-date';

// Stub translator that echoes the key and count so we can assert which
// i18n bucket each timestamp falls into.
const t = (key: string, values?: Record<string, number>) => (values ? `${key}:${values.count}` : key);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('formatRelativeDate', () => {
  it('returns "now" for timestamps under a minute old', () => {
    expect(formatRelativeDate(Date.now() - 30_000, t, 'es')).toBe('now');
  });

  it('returns minutesAgo with the elapsed minutes under an hour', () => {
    expect(formatRelativeDate(Date.now() - 5 * MINUTE, t, 'es')).toBe('minutesAgo:5');
  });

  it('returns hoursAgo with the elapsed hours under a day', () => {
    expect(formatRelativeDate(Date.now() - 3 * HOUR, t, 'es')).toBe('hoursAgo:3');
  });

  it('returns yesterday for exactly one day ago', () => {
    expect(formatRelativeDate(Date.now() - 1 * DAY - HOUR, t, 'es')).toBe('yesterday');
  });

  it('returns daysAgo under a week', () => {
    expect(formatRelativeDate(Date.now() - 3 * DAY, t, 'es')).toBe('daysAgo:3');
  });

  it('falls back to a short localized date beyond a week', () => {
    const result = formatRelativeDate(Date.now() - 30 * DAY, t, 'es');
    // Not an i18n bucket  -  an actual formatted date like "13 jun"
    expect(result).not.toMatch(/now|minutesAgo|hoursAgo|yesterday|daysAgo/);
    expect(result.length).toBeGreaterThan(0);
  });
});
