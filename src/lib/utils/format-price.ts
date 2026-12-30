import { getIntlLocale } from './locale';

export interface MoneyFormatOptions {
  /** `compact`: "45 K €". */
  notation?: Intl.NumberFormatOptions['notation'];
  /** Most decimals shown, else the currency default; unset, whole amounts show none and fractional ones two. */
  maxFractionDigits?: number;
  /** An Intl locale (`es-ES`) that overrides the app locale, e.g. a salary market's convention. */
  intlLocale?: string;
}

/**
 * An amount of money in the app locale's convention ("150 €" in es/fr/it,
 * "€150" in en). Every amount shown in the UI goes through here so the format
 * never drifts; an em dash for NaN/Infinity from corrupt or partial data.
 */
export function formatMoney(
  amount: number,
  currency: string,
  locale: string,
  options: MoneyFormatOptions = {},
): string {
  if (!Number.isFinite(amount)) return '—';
  const auto = Number.isInteger(amount) ? 0 : 2;
  return new Intl.NumberFormat(options.intlLocale ?? getIntlLocale(locale), {
    style: 'currency',
    currency,
    notation: options.notation,
    minimumFractionDigits: options.maxFractionDigits === undefined ? auto : undefined,
    maximumFractionDigits: options.maxFractionDigits ?? auto,
  }).format(amount);
}

/** A euro price: "150 €" in es/fr/it, "€150" in en. */
export function formatEur(amount: number, locale: string): string {
  return formatMoney(amount, 'EUR', locale);
}
