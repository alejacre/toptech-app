import { resolveLocale, type Locale as AppLocale } from '../../i18n/locales';

const INTL_LOCALES: Record<AppLocale, string> = {
  es: 'es-ES',
  en: 'en-US',
  fr: 'fr-FR',
  it: 'it-IT',
};

/** Map app locale ('es', 'en', 'fr', 'it') to Intl locale ('es-ES', 'en-US', 'fr-FR', 'it-IT'); unknown ones read as English. */
export function getIntlLocale(locale: string): string {
  return INTL_LOCALES[resolveLocale(locale, 'en')];
}

/** Language names the prompts use; 'Spanish (Spain)' pins Castilian. */
export const PROMPT_LANGUAGE_NAME: Readonly<Record<AppLocale, string>> = {
  es: 'Spanish (Spain)',
  en: 'English',
  fr: 'French',
  it: 'Italian',
};

/** Pick a localized value from an {es, en, fr, it} record. Falls back gracefully. */
export function localized<T>(locale: string, texts: Record<string, T> | Partial<Record<AppLocale, T>>): T {
  const appLocale = locale as AppLocale;
  const records = texts as Record<string, T>;
  return records[appLocale] ?? records.es ?? records.en ?? Object.values(records)[0]!;
}
