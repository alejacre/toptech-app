import { formatMoney } from '@/lib/utils/format-price';
import {
  getSalaryIntlLocale,
  type CurrencyCode,
  type PayPeriod,
  type SalaryCountryCode,
  type SalaryLocale,
} from './config';

const PAY_PERIOD_SUFFIXES: Record<SalaryLocale, Record<PayPeriod, string>> = {
  es: {
    annual: '/año',
    monthly: '/mes',
    hourly: '/hora',
  },
  en: {
    annual: '/year',
    monthly: '/month',
    hourly: '/hour',
  },
  fr: {
    annual: '/an',
    monthly: '/mois',
    hourly: '/heure',
  },
  it: {
    annual: '/anno',
    monthly: '/mese',
    hourly: '/ora',
  },
};

export interface SalaryFormatOptions {
  countryCode: SalaryCountryCode;
  currencyCode: CurrencyCode;
  payPeriod: PayPeriod;
  locale: SalaryLocale;
  includePayPeriod?: boolean;
}

export function formatSalaryAmount(amount: number, options: SalaryFormatOptions): string {
  // The market's convention (a Spanish salary reads "45.000 €" in every UI language).
  const formatted = formatMoney(amount, options.currencyCode, options.locale, {
    intlLocale: getSalaryIntlLocale(options.countryCode),
    maxFractionDigits: options.payPeriod === 'hourly' ? 2 : 0,
  });
  if (formatted === '—' || options.includePayPeriod === false) return formatted;
  return `${formatted}${PAY_PERIOD_SUFFIXES[options.locale][options.payPeriod]}`;
}

export function formatSalaryRange(range: { low: number; high: number }, options: SalaryFormatOptions): string {
  return `${formatSalaryAmount(range.low, options)} - ${formatSalaryAmount(range.high, options)}`;
}
