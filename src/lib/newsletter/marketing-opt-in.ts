/**
 * The signup page's marketing checkbox has to survive the Google redirect and
 * the email-code step, so the tick waits in localStorage until a session
 * exists; `MarketingOptInSync` then calls `newsletter.subscribeSelf`.
 *
 * The tick stores when it was made and only applies to an account created
 * within the same window, so an abandoned signup on a shared browser never
 * subscribes whoever signs in next.
 */
export const MARKETING_OPT_IN_KEY = 'toptech-marketing-optin';
const MARKETING_OPT_IN_WINDOW_MS = 60 * 60 * 1000;
/** Browser and server clocks differ; the account may look slightly older than the tick. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** Store the box's state at submit time; an unticked box clears any stale tick. */
export function rememberMarketingOptIn(optIn: boolean): void {
  if (typeof window === 'undefined') return;
  if (optIn) window.localStorage.setItem(MARKETING_OPT_IN_KEY, String(Date.now()));
  else window.localStorage.removeItem(MARKETING_OPT_IN_KEY);
}

/**
 * Read and clear the tick. True only when it is recent and the account was
 * created after it, i.e. this is the signup the box was ticked for.
 */
export function takeMarketingOptIn(accountCreatedAt: number, now = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  const raw = window.localStorage.getItem(MARKETING_OPT_IN_KEY);
  if (raw === null) return false;
  window.localStorage.removeItem(MARKETING_OPT_IN_KEY);
  const tickedAt = Number(raw);
  return (
    Number.isFinite(tickedAt) &&
    now - tickedAt <= MARKETING_OPT_IN_WINDOW_MS &&
    accountCreatedAt >= tickedAt - CLOCK_SKEW_MS
  );
}
