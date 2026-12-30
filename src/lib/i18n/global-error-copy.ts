import { routing, type Locale } from '@/i18n/routing';

/**
 * Copy for `src/app/global-error.tsx`, which renders outside the next-intl
 * provider (it replaces the root layout), so it cannot call useTranslations.
 * Keep this map tiny and in sync with the locales in `routing`.
 */
export interface GlobalErrorCopy {
  title: string;
  description: string;
  retry: string;
}

const COPY: Record<Locale, GlobalErrorCopy> = {
  es: {
    title: 'Algo salió mal',
    description: 'Ha ocurrido un error inesperado. Inténtalo de nuevo.',
    retry: 'Intentar de nuevo',
  },
  en: {
    title: 'Something went wrong',
    description: 'An unexpected error occurred. Please try again.',
    retry: 'Try again',
  },
  fr: {
    title: "Une erreur s'est produite",
    description: "Une erreur inattendue s'est produite. Réessayez.",
    retry: 'Réessayer',
  },
  it: {
    title: 'Qualcosa è andato storto',
    description: 'Si è verificato un errore inatteso. Riprova.',
    retry: 'Riprova',
  },
};

/** Reads the locale from the first path segment; falls back to the default locale. */
export function detectLocaleFromPathname(pathname: string | undefined | null): Locale {
  const first = pathname?.split('/').filter(Boolean)[0];
  return (routing.locales as readonly string[]).includes(first ?? '') ? (first as Locale) : routing.defaultLocale;
}

export function getGlobalErrorCopy(locale: Locale): GlobalErrorCopy {
  return COPY[locale] ?? COPY[routing.defaultLocale];
}
