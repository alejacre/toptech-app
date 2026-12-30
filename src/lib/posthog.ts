import posthog, { type CaptureResult, type PostHog, type Properties } from 'posthog-js';
import { maskEmailAddresses } from '@/lib/email/address-mask';
import { withoutSensitiveParams } from '@/lib/privacy/analytics-url';

let initialized = false;

/** Dispatched on window once PostHog has started, for components that mounted before it. */
export const POSTHOG_READY_EVENT = 'posthog-ready';

const ABSOLUTE_URL = /^(?:https?:)?\/\//i;
const RELATIVE_URL = /^[/?#]/;
// $elements_chain carries a clicked link's href twice: `href="…"` and `attr__href="…"`.
const CHAIN_HREF = /\b((?:attr__)?href)="((?:[^"\\]|\\.)*)"/g;

function isCrossOrigin(href: string): boolean {
  if (!ABSOLUTE_URL.test(href)) return false;
  try {
    return new URL(href, window.location.href).host !== window.location.host;
  } catch {
    return true;
  }
}

/** A clicked link's href as analytics may keep it: same-site and without sensitive parameters; null to drop it. */
function safeHref(href: string): string | null {
  if (isCrossOrigin(href)) return null;
  return withoutSensitiveParams(href);
}

function cleanElementsChain(chain: string): string {
  return chain.replace(CHAIN_HREF, (_match: string, name: string, href: string) => {
    const safe = safeHref(href.replace(/\\"/g, '"'));
    return safe === null ? '' : `${name}="${safe.replace(/"/g, '\\"')}"`;
  });
}

function cleanBag(bag: Properties | undefined): void {
  if (!bag) return;
  for (const [key, value] of Object.entries(bag)) {
    if (typeof value !== 'string') continue;
    let cleaned = value;
    if (key === '$elements_chain') cleaned = cleanElementsChain(cleaned);
    else if (ABSOLUTE_URL.test(cleaned) || RELATIVE_URL.test(cleaned)) cleaned = withoutSensitiveParams(cleaned);
    bag[key] = maskEmailAddresses(cleaned);
  }
}

/** The legacy `$elements` array autocapture sends when the chain string is off. */
function cleanElements(elements: unknown): void {
  if (!Array.isArray(elements)) return;
  for (const element of elements) {
    if (!element || typeof element !== 'object') continue;
    const el = element as Record<string, unknown>;
    if (typeof el.attr__href !== 'string') continue;
    const safe = safeHref(el.attr__href);
    if (safe === null) delete el.attr__href;
    else el.attr__href = safe;
  }
}

/**
 * Cleans what an event would send before it leaves the browser:
 * - email addresses become `<masked>` (PostHog's own mask) in the top-level
 *   strings of its properties, $set and $set_once ($current_url, $referrer,
 *   $elements_chain, ...);
 * - URLs lose the parameters `withoutSensitiveParams` drops (`?role=`,
 *   `?token=`, ...);
 * - clicked links keep only same-site hrefs: a link out of the site (a job
 *   posting, a company page) names an employer, so its href and
 *   $external_click_url are dropped. `mask_all_element_attributes` does not
 *   cover hrefs: autocapture records the clicked link's href regardless.
 * The proxy only cleans page navigation URLs; this covers clicked links and
 * URLs a client-side navigation sets. Other nested payloads pass untouched
 * ($snapshot_data, $heatmap_data): replay gzips snapshots before this hook, so
 * a text mask would miss or corrupt them. App code must never put an email
 * into a URL or href.
 */
function cleanEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return null;
  if (event.properties) {
    delete event.properties.$external_click_url;
    cleanElements(event.properties.$elements);
  }
  cleanBag(event.properties);
  cleanBag(event.$set);
  cleanBag(event.$set_once);
  return event;
}

export function initPostHog(): PostHog | null {
  if (typeof window === 'undefined') return null;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) return null;

  if (!initialized) {
    posthog.init(key, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? 'https://eu.i.posthog.com',
      capture_pageview: false,
      capture_pageleave: true,
      autocapture: true,
      // Clicks are recorded by element and position only: no text (career data on
      // screen) and no attributes (aria-labels, titles, data-* values).
      mask_all_text: true,
      mask_all_element_attributes: true,
      // Replays never show what people type or the career data on screen.
      session_recording: { maskAllInputs: true, maskTextSelector: '*' },
      person_profiles: 'identified_only',
      persistence: 'localStorage+cookie',
      // Withdrawing consent also deletes PostHog's cookie and localStorage entry.
      opt_out_persistence_by_default: true,
      before_send: cleanEvent,
      loaded: (instance) => {
        if (process.env.NODE_ENV === 'development') instance.debug(false);
      },
    });
    initialized = true;
    window.dispatchEvent(new Event(POSTHOG_READY_EVENT));
  }
  return posthog;
}

export function setOptIn(optIn: boolean): void {
  if (typeof window === 'undefined' || !initialized) return;
  if (optIn) {
    posthog.opt_in_capturing();
  } else {
    // Forget the anonymous id, identified person and super properties first:
    // reset() also clears the stored consent, so it must not run after the opt-out.
    posthog.reset();
    posthog.opt_out_capturing();
  }
}

/** Whether PostHog is loaded and the visitor accepted analytics, so `capture` and `identify` send. */
export function isCapturing(): boolean {
  return typeof window !== 'undefined' && initialized && !posthog.has_opted_out_capturing();
}

export function capture(event: string, properties?: Record<string, unknown>): void {
  if (!isCapturing()) return;
  posthog.capture(event, properties);
}

export function identify(distinctId: string, properties?: Record<string, unknown>): void {
  if (!isCapturing()) return;
  posthog.identify(distinctId, properties);
}

export function resetIdentity(): void {
  if (typeof window === 'undefined' || !initialized) return;
  posthog.reset();
}
