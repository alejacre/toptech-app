'use client';

import { useCallback, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { ViewParam } from '@/lib/view-params';
import { useAdjustOnChange } from './use-adjust-on-change';

/**
 * One tab or filter kept in the URL, so the view survives a refresh and can be
 * shared. The default value stays out of the URL and an unknown one reads as
 * the default. `initial` opens a view whose URL names none on another value.
 * Writes replace the history entry without a server request, and
 * several writes in one handler add up. Never use it for text that can hold
 * personal data (a search box): URLs reach logs and analytics.
 */
export function useQueryParam<T extends string>(
  key: ViewParam,
  defaultValue: T,
  isValid: (value: string) => value is T,
  initial: T = defaultValue,
): [T, (value: T) => void] {
  const raw = useSearchParams()?.get(key) ?? null;
  const fromUrl = raw !== null && isValid(raw) ? raw : defaultValue;
  const [value, setValue] = useState<T>(raw === null ? initial : fromUrl);
  // Back, forward and links to the same page change the URL under the view.
  useAdjustOnChange(() => setValue(fromUrl), [fromUrl]);

  const update = useCallback(
    (next: T) => {
      setValue(next);
      const url = new URL(window.location.href);
      // The default is written when the view opened elsewhere, or a refresh would go back there.
      if (next === defaultValue && initial === defaultValue) url.searchParams.delete(key);
      else url.searchParams.set(key, next);
      // `null` state: with Next's own state in it, the router would not see the change.
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    },
    [defaultValue, initial, key],
  );

  // The options can change under the view (a list that loads its own).
  return [isValid(value) ? value : defaultValue, update];
}

/** Validator for `useQueryParam` from a list of allowed values. */
export function oneOf<T extends string>(values: readonly T[]): (value: string) => value is T {
  return (value): value is T => (values as readonly string[]).includes(value);
}
