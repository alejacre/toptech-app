import { getIntlLocale } from '@/lib/utils/locale';

/**
 * Format a timestamp as a relative date string (e.g. "hace 5 min", "yesterday").
 * Uses the `tools.common.dates` i18n keys.
 */
export function formatRelativeDate(
  timestamp: number,
  t: (key: string, values?: Record<string, number>) => string,
  locale: string,
): string {
  const now = Date.now();
  const diff = now - timestamp;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return t('now');
  if (minutes < 60) return t('minutesAgo', { count: minutes });
  if (hours < 24) return t('hoursAgo', { count: hours });
  if (days === 1) return t('yesterday');
  if (days < 7) return t('daysAgo', { count: days });

  return new Date(timestamp).toLocaleDateString(getIntlLocale(locale), { day: 'numeric', month: 'short' });
}
