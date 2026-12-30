import { defineRouting } from 'next-intl/routing';

import { DEFAULT_LOCALE, LOCALES } from './locales';

export const routing = defineRouting({
  locales: LOCALES,
  defaultLocale: DEFAULT_LOCALE,
  localePrefix: 'as-needed', // /cv-roast para es, /en/cv-roast para en
  localeDetection: false, // No detectar idioma del navegador, siempre español por defecto
});

export type { Locale } from './locales';
