import { getIntlLocale } from '@/lib/utils/locale';

export function dateInputToTimestamp(value: string): number {
  return new Date(`${value}T00:00:00`).getTime();
}

export function timestampToDateInput(value: number | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDateRange(
  startsAt: number | undefined,
  endsAt: number | undefined,
  locale: string,
  empty: string,
): string {
  if (!startsAt && !endsAt) return empty;
  const formatter = new Intl.DateTimeFormat(getIntlLocale(locale), { dateStyle: 'medium' });
  if (startsAt && endsAt) return `${formatter.format(startsAt)} - ${formatter.format(endsAt)}`;
  return formatter.format(startsAt ?? endsAt);
}
