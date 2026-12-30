import { useMemo, useSyncExternalStore } from 'react';

const getServerSnapshot = () => null;

/** Subscribe and read one query through a single `MediaQueryList`, created on first use. */
function createMediaStore(query: string) {
  let list: MediaQueryList | null | undefined;
  const media = () => {
    if (list === undefined) list = typeof window.matchMedia === 'function' ? window.matchMedia(query) : null;
    return list;
  };
  return {
    subscribe(onChange: () => void) {
      const current = media();
      current?.addEventListener('change', onChange);
      return () => current?.removeEventListener('change', onChange);
    },
    getSnapshot: () => media()?.matches ?? false,
  };
}

/**
 * Whether a CSS media query matches, kept in sync as the viewport changes.
 * `null` on the server and during hydration, so the first client render matches
 * the server markup (let CSS pick what shows until then); the real value comes
 * right after hydration.
 */
export function useMediaQuery(query: string): boolean | null {
  const store = useMemo(() => createMediaStore(query), [query]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, getServerSnapshot);
}
