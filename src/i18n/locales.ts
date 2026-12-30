// No imports: Convex bundles this module and resolves no `@/` aliases, and the
// browser, the API routes and the MCP server read the same list.

/** Every locale the app ships, in the order the language pickers show them. */
export const LOCALES = ['es', 'en', 'fr', 'it'] as const;

export type Locale = (typeof LOCALES)[number];

/** Spanish is the default: it has no URL prefix and is the fallback for unknown values. */
export const DEFAULT_LOCALE: Locale = 'es';

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** The value when it is a supported locale, else `fallback`. */
export function resolveLocale(value: unknown, fallback: Locale = DEFAULT_LOCALE): Locale {
  return isLocale(value) ? value : fallback;
}

/** Matches a leading `/<locale>` segment (`/en`, `/fr/cv-roast`), not `/english`. */
const LOCALE_PREFIX_PATTERN = new RegExp(`^/(${LOCALES.join('|')})(?=/|$)`);

/** The path without its leading locale segment; `/` when nothing is left. */
export function stripLocalePrefix(pathname: string): string {
  return pathname.replace(LOCALE_PREFIX_PATTERN, '') || '/';
}

/**
 * A locale-relative app path (`/salary`) as the URL path the router serves:
 * the default locale has no prefix (`localePrefix: 'as-needed'`).
 */
export function localizedPath(locale: Locale, path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (locale === DEFAULT_LOCALE) return normalized;
  return normalized === '/' ? `/${locale}` : `/${locale}${normalized}`;
}
