/**
 * The login page's beta hint sends people to signup "with this email". The
 * address waits in sessionStorage instead of the link: analytics record page
 * URLs and clicked hrefs, and navigation sends the URL to the server.
 *
 * Only a plain left click hands it off: a modified click opens signup in
 * another tab or window and would leave the address behind in this one. It
 * expires after two minutes, since signup may never mount (the auth shell
 * redirects a signed-in visitor first), and signup clears it once read, so an
 * abandoned handoff never prefills a later visit.
 */
const SIGNUP_EMAIL_KEY = 'toptech-signup-email';
const HANDOFF_TTL_MS = 2 * 60_000;

type Click = Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>;
type StoredHandoff = { email?: unknown; expiresAt?: unknown } | null;

function opensInThisTab(click: Click): boolean {
  return click.button === 0 && !click.metaKey && !click.ctrlKey && !click.shiftKey && !click.altKey;
}

// Storage can be disabled; the prefill is a convenience and never blocks the flow.

export function handOffSignupEmail(email: string, click: Click): void {
  try {
    if (email && opensInThisTab(click)) {
      sessionStorage.setItem(SIGNUP_EMAIL_KEY, JSON.stringify({ email, expiresAt: Date.now() + HANDOFF_TTL_MS }));
    } else {
      sessionStorage.removeItem(SIGNUP_EMAIL_KEY);
    }
  } catch {}
}

export function readSignupEmail(): string {
  try {
    const handoff = JSON.parse(sessionStorage.getItem(SIGNUP_EMAIL_KEY) ?? 'null') as StoredHandoff;
    if (typeof handoff?.email === 'string' && typeof handoff.expiresAt === 'number' && Date.now() < handoff.expiresAt) {
      return handoff.email;
    }
  } catch {}
  clearSignupEmail();
  return '';
}

export function clearSignupEmail(): void {
  try {
    sessionStorage.removeItem(SIGNUP_EMAIL_KEY);
  } catch {}
}
