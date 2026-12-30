import { LOCALES, type Locale } from '../../i18n/locales';

export const SALARY_COUNTRY_CODES = ['ES', 'US', 'GB', 'FR', 'IT', 'DE', 'IE', 'CH', 'CA', 'MX', 'BR'] as const;
export type SalaryCountryCode = (typeof SALARY_COUNTRY_CODES)[number];

export const CURRENCY_CODES = ['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'MXN', 'BRL'] as const;
export type CurrencyCode = (typeof CURRENCY_CODES)[number];

export const PAY_PERIODS = ['annual', 'monthly', 'hourly'] as const;
export type PayPeriod = (typeof PAY_PERIODS)[number];

/** A salary analysis is written in any app locale. */
export const SALARY_LOCALES = LOCALES;
export type SalaryLocale = Locale;

export const DEFAULT_SALARY_COUNTRY_CODE: SalaryCountryCode = 'ES';
export const DEFAULT_SALARY_CURRENCY_CODE: CurrencyCode = 'EUR';
export const DEFAULT_PAY_PERIOD: PayPeriod = 'annual';
export const DEFAULT_SALARY_LOCALE: SalaryLocale = 'es';

type SalaryMarketConfig = {
  defaultCurrencyCode: CurrencyCode;
  allowedCurrencyCodes: readonly CurrencyCode[];
  intlLocale: string;
};

/**
 * Initial supported salary markets. Each market accepts its local currency and
 * selected currencies commonly used for international compensation packages.
 */
const SALARY_MARKETS: Record<SalaryCountryCode, SalaryMarketConfig> = {
  ES: { defaultCurrencyCode: 'EUR', allowedCurrencyCodes: ['EUR', 'USD'], intlLocale: 'es-ES' },
  US: { defaultCurrencyCode: 'USD', allowedCurrencyCodes: ['USD'], intlLocale: 'en-US' },
  GB: { defaultCurrencyCode: 'GBP', allowedCurrencyCodes: ['GBP', 'USD'], intlLocale: 'en-GB' },
  FR: { defaultCurrencyCode: 'EUR', allowedCurrencyCodes: ['EUR', 'USD'], intlLocale: 'fr-FR' },
  IT: { defaultCurrencyCode: 'EUR', allowedCurrencyCodes: ['EUR', 'USD'], intlLocale: 'it-IT' },
  DE: { defaultCurrencyCode: 'EUR', allowedCurrencyCodes: ['EUR', 'USD'], intlLocale: 'de-DE' },
  IE: { defaultCurrencyCode: 'EUR', allowedCurrencyCodes: ['EUR', 'USD'], intlLocale: 'en-IE' },
  CH: { defaultCurrencyCode: 'CHF', allowedCurrencyCodes: ['CHF', 'EUR', 'USD'], intlLocale: 'de-CH' },
  CA: { defaultCurrencyCode: 'CAD', allowedCurrencyCodes: ['CAD', 'USD'], intlLocale: 'en-CA' },
  MX: { defaultCurrencyCode: 'MXN', allowedCurrencyCodes: ['MXN', 'USD'], intlLocale: 'es-MX' },
  BR: { defaultCurrencyCode: 'BRL', allowedCurrencyCodes: ['BRL', 'USD'], intlLocale: 'pt-BR' },
};

export interface SalaryAnalysisContext {
  role: string;
  companyOrSector: string;
  location: string;
  yearsExperience: string;
  level: string;
  workMode: string;
  countryCode: SalaryCountryCode;
  currencyCode: CurrencyCode;
  payPeriod: PayPeriod;
  currentSalary?: number;
  locale: SalaryLocale;
}

function getSalaryMarket(countryCode: SalaryCountryCode): SalaryMarketConfig {
  return SALARY_MARKETS[countryCode];
}

export function getDefaultCurrencyCode(countryCode: SalaryCountryCode): CurrencyCode {
  return getSalaryMarket(countryCode).defaultCurrencyCode;
}

export function getAllowedCurrencyCodes(countryCode: SalaryCountryCode): readonly CurrencyCode[] {
  return getSalaryMarket(countryCode).allowedCurrencyCodes;
}

export function isSalaryCurrencyAllowed(countryCode: SalaryCountryCode, currencyCode: CurrencyCode): boolean {
  return getAllowedCurrencyCodes(countryCode).includes(currencyCode);
}

export function getSalaryIntlLocale(countryCode: SalaryCountryCode): string {
  return getSalaryMarket(countryCode).intlLocale;
}

export function withSalaryContextDefaults<
  T extends {
    countryCode?: SalaryCountryCode;
    currencyCode?: CurrencyCode;
    payPeriod?: PayPeriod;
    locale?: SalaryLocale;
  },
>(
  value: T,
): T & {
  countryCode: SalaryCountryCode;
  currencyCode: CurrencyCode;
  payPeriod: PayPeriod;
  locale: SalaryLocale;
} {
  return {
    ...value,
    countryCode: value.countryCode ?? DEFAULT_SALARY_COUNTRY_CODE,
    currencyCode: value.currencyCode ?? getDefaultCurrencyCode(value.countryCode ?? DEFAULT_SALARY_COUNTRY_CODE),
    payPeriod: value.payPeriod ?? DEFAULT_PAY_PERIOD,
    locale: value.locale ?? DEFAULT_SALARY_LOCALE,
  };
}
