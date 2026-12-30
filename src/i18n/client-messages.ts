/**
 * Namespaces only the signed-in app, the admin panel and the B2B workspace
 * read on the client. The root layout leaves them out, so public pages (the
 * landing first) do not ship them; `AreaMessages` adds them back in those areas.
 * tests/unit/i18n/client-messages.test.ts fails when a file outside those
 * areas starts reading one of them.
 */
export const AREA_ONLY_NAMESPACES = [
  'admin',
  'adminNavigation',
  'adminOrganizations',
  'applications',
  'b2b',
  'features',
  'onboarding',
] as const;

/** Read only by server code (`generateMetadata`), never by a client component. */
export const SERVER_ONLY_NAMESPACES = ['metadata'] as const;

type Catalogue = Record<string, unknown>;

function omit<T extends Catalogue>(messages: T, keys: readonly string[]): Partial<T> {
  return Object.fromEntries(Object.entries(messages).filter(([key]) => !keys.includes(key))) as Partial<T>;
}

function pick<T extends Catalogue>(messages: T, keys: readonly string[]): Partial<T> {
  return Object.fromEntries(Object.entries(messages).filter(([key]) => keys.includes(key))) as Partial<T>;
}

/** What every page's client tree gets from the root layout. */
export function publicClientMessages<T extends Catalogue>(messages: T): Partial<T> {
  return omit(messages, [...AREA_ONLY_NAMESPACES, ...SERVER_ONLY_NAMESPACES]);
}

/** The extra namespaces the app, admin and B2B areas add on top of the root's. */
export function areaClientMessages<T extends Catalogue>(messages: T): Partial<T> {
  return pick(messages, AREA_ONLY_NAMESPACES);
}
