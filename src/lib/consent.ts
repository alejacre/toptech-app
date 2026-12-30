'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/**
 * The visitor's cookie choice: what it is, where it is stored, how it changes
 * and who hears about it. The cookie banner renders it; analytics, Clarity,
 * Google One Tap and the first-visit overlays read it from here.
 */

export interface CookieConsent {
  /** Always true: essential cookies cannot be refused. */
  essential: boolean;
  analytics: boolean;
  preferences: boolean;
  timestamp: number;
}

export type CookieChoice = Omit<CookieConsent, 'timestamp'>;

/** localStorage key of the stored choice. */
const COOKIE_CONSENT_KEY = 'toptech-cookie-consent';
/** Window event carrying the new `CookieConsent` as `detail` whenever the choice is saved. */
const COOKIE_CONSENT_EVENT = 'cookie-consent-changed';
/** Window event asking the banner to reopen its settings (footer link, cookies page). */
const OPEN_COOKIE_SETTINGS_EVENT = 'open-cookie-settings';

/** What a visitor who has not chosen yet gets: essential cookies only. */
export const DEFAULT_CONSENT: CookieConsent = { essential: true, analytics: false, preferences: false, timestamp: 0 };

/** The stored choice, or null before the visitor answers (and on the server). */
export function getCookieConsent(): CookieConsent | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = localStorage.getItem(COOKIE_CONSENT_KEY);
    return stored ? (JSON.parse(stored) as CookieConsent) : null;
  } catch {
    return null;
  }
}

/** Stores a choice (essential always on) and announces it once with the full consent. */
export function saveCookieConsent(choice: CookieChoice): CookieConsent {
  const consent: CookieConsent = { ...choice, essential: true, timestamp: Date.now() };
  localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify(consent));
  window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_EVENT, { detail: consent }));
  return consent;
}

/** Calls `onChange` with the new consent every time the visitor saves a choice. */
export function subscribeCookieConsent(onChange: (consent: CookieConsent | undefined) => void): () => void {
  const handle = (event: Event) => onChange((event as CustomEvent<CookieConsent | undefined>).detail);
  window.addEventListener(COOKIE_CONSENT_EVENT, handle);
  return () => window.removeEventListener(COOKIE_CONSENT_EVENT, handle);
}

/** Reopens the banner's settings; can be called from anywhere (e.g. a footer link). */
export function openCookieSettings(): void {
  window.dispatchEvent(new CustomEvent(OPEN_COOKIE_SETTINGS_EVENT));
}

/** Calls `onOpen` when something asks for the cookie settings. */
export function subscribeOpenCookieSettings(onOpen: () => void): () => void {
  window.addEventListener(OPEN_COOKIE_SETTINGS_EVENT, onOpen);
  return () => window.removeEventListener(OPEN_COOKIE_SETTINGS_EVENT, onOpen);
}

function hasStoredConsent(): boolean {
  try {
    return localStorage.getItem(COOKIE_CONSENT_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * Whether the visitor already answered the cookie banner. The server snapshot
 * is `true` so nothing waits on it during SSR.
 */
export function useHasCookieDecision(): boolean {
  return useSyncExternalStore(subscribeCookieConsent, hasStoredConsent, () => true);
}

/** Whether the visitor allowed a cookie category; false on the server and before they choose. */
export function useCookieCategory(category: 'analytics' | 'preferences'): boolean {
  return useSyncExternalStore(
    subscribeCookieConsent,
    () => getCookieConsent()?.[category] === true,
    () => false,
  );
}

/**
 * A counter that goes up on every cookie consent change, and on `alsoOn` when
 * given, so an effect that lists it re-runs once the new state applies.
 * `onChange` runs first, inside the event, with the new consent. Listeners of
 * the same event (PostHog starting or stopping) have all run before the effect.
 */
export function useConsentVersion({
  onChange,
  alsoOn,
}: { onChange?: (consent: CookieConsent) => void; alsoOn?: string } = {}): number {
  const [version, setVersion] = useState(0);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    const unsubscribe = subscribeCookieConsent((consent) => {
      if (consent) onChangeRef.current?.(consent);
      bump();
    });
    if (alsoOn) window.addEventListener(alsoOn, bump);
    return () => {
      unsubscribe();
      if (alsoOn) window.removeEventListener(alsoOn, bump);
    };
  }, [alsoOn]);

  return version;
}
