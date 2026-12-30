import { getIntlLocale } from '@/lib/utils/locale';

/** Licence times are set and shown in Madrid time, wherever the browser is. */
const LICENSE_TIME_ZONE = 'Europe/Madrid';

export function formatLicenseTime(ms: number, locale: string): string {
  return new Intl.DateTimeFormat(getIntlLocale(locale), {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: LICENSE_TIME_ZONE,
  }).format(new Date(ms));
}

export function formatLicenseDate(ms: number, locale: string): string {
  return new Intl.DateTimeFormat(getIntlLocale(locale), {
    day: 'numeric',
    month: 'long',
    timeZone: LICENSE_TIME_ZONE,
  }).format(new Date(ms));
}

/** Offset of Madrid from UTC, in minutes, at `utcMs` (60 in winter, 120 in summer). */
function madridOffsetMinutes(utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: LICENSE_TIME_ZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return Math.round((asUtc - Math.floor(utcMs / 60000) * 60000) / 60000);
}

/**
 * A `datetime-local` value ("2027-01-20T22:30") read as Madrid wall-clock time,
 * as a UTC timestamp. Null for an empty or malformed value.
 */
export function madridLocalToUtc(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, y, mo, d, h, mi] = match.map(Number);
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  // Two passes settle the offset across a DST change.
  let utc = naive - madridOffsetMinutes(naive) * 60000;
  utc = naive - madridOffsetMinutes(utc) * 60000;
  return utc;
}
