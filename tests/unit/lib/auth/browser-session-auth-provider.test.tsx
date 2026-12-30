import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { useAuthActions, useAuthToken, useConvexAuth } from '@convex-dev/auth/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Read when the provider module loads, as Next inlines it at build time.
const NAMESPACE = vi.hoisted(() => {
  const url = 'https://cool-otter-456.convex.cloud';
  process.env.NEXT_PUBLIC_CONVEX_URL = url;
  return url;
});

import { BrowserSessionAuthProvider } from '@/lib/auth/browser-session-auth-provider';
import { hasSessionCookie, sessionHintScript, sessionStorageKeys } from '@/lib/auth/session-hint';

// Convex Auth's real AuthProvider and hooks, the provider imports the former by an alias:
// these tests fail if an upgrade moves it, splits its context from the exported hooks or
// changes how it stores the session.
const KEYS = sessionStorageKeys(NAMESPACE);
const fetchMock = vi.fn<typeof fetch>();

function SessionProbe(): React.ReactElement {
  const { isLoading, fetchAccessToken } = useConvexAuth();
  const token = useAuthToken();
  const { signOut } = useAuthActions();
  return (
    <>
      <output data-testid="session">{isLoading ? 'pending' : (token ?? 'none')}</output>
      <button onClick={() => void signOut()}>sign out</button>
      <button onClick={() => void fetchAccessToken({ forceRefreshToken: true })}>refresh</button>
    </>
  );
}

function renderProvider() {
  return render(
    <BrowserSessionAuthProvider>
      <SessionProbe />
    </BrowserSessionAuthProvider>,
  );
}

function storeSession(): void {
  localStorage.setItem(KEYS.token, 'person-a-jwt');
  localStorage.setItem(KEYS.refreshToken, 'dummy');
}

function setSessionCookie(present: boolean): void {
  document.cookie = present
    ? 'tt_has_session=1; path=/'
    : 'tt_has_session=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
}

beforeEach(() => {
  localStorage.clear();
  setSessionCookie(false);
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  setSessionCookie(false);
  document.documentElement.removeAttribute('data-session');
});

describe('browser session auth provider', () => {
  it('reads the stored session while the session cookie lives, without any server call', async () => {
    storeSession();
    setSessionCookie(true);
    // Every network call fails (a deploy skew, offline): finding the session must not depend on one.
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const { container } = renderProvider();
    // The first render is what the static HTML holds: nothing is known yet.
    expect(container).toHaveTextContent('pending');
    await waitFor(() => expect(screen.getByTestId('session')).toHaveTextContent('person-a-jwt'));
    // No Router Cache Server Action: nothing can reject and leave the session pending.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // A shared browser: person A's session cookie died with the browser, the stored token did not.
  it('treats a stored session without the session cookie as a guest and deletes it', async () => {
    storeSession();
    renderProvider();
    await waitFor(() => expect(screen.getByTestId('session')).toHaveTextContent('none'));
    expect(localStorage.getItem(KEYS.token)).toBeNull();
    expect(localStorage.getItem(KEYS.refreshToken)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('starts signed out, in memory, when the stale session cannot be deleted', async () => {
    storeSession();
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    renderProvider();
    await waitFor(() => expect(screen.getByTestId('session')).toHaveTextContent('none'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('starting signed out'), expect.anything());
    removeItem.mockRestore();
    warn.mockRestore();
  });

  it('signs out through /api/auth and deletes both stored tokens', async () => {
    storeSession();
    setSessionCookie(true);
    fetchMock.mockResolvedValue(Response.json(null));
    renderProvider();
    await waitFor(() => expect(screen.getByTestId('session')).toHaveTextContent('person-a-jwt'));
    await act(async () => screen.getByRole('button', { name: 'sign out' }).click());
    await waitFor(() => expect(screen.getByTestId('session')).toHaveTextContent('none'));
    expect(fetchMock).toHaveBeenCalledWith('/api/auth', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ action: 'auth:signOut' });
    expect(localStorage.getItem(KEYS.token)).toBeNull();
    expect(localStorage.getItem(KEYS.refreshToken)).toBeNull();
  });

  it('deletes both stored tokens when the proxy answers a refresh as signed out', async () => {
    storeSession();
    setSessionCookie(true);
    fetchMock.mockResolvedValue(Response.json({ tokens: null }));
    renderProvider();
    await waitFor(() => expect(screen.getByTestId('session')).toHaveTextContent('person-a-jwt'));
    await act(async () => screen.getByRole('button', { name: 'refresh' }).click());
    await waitFor(() => expect(screen.getByTestId('session')).toHaveTextContent('none'));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      action: 'auth:signIn',
      args: { refreshToken: 'dummy' },
    });
    expect(screen.getByTestId('session')).toHaveTextContent('none');
    expect(localStorage.getItem(KEYS.token)).toBeNull();
    expect(localStorage.getItem(KEYS.refreshToken)).toBeNull();
  });

  it('leaves a sign-in code in the URL to the proxy', async () => {
    window.history.replaceState({}, '', '/pricing?code=12345678');
    renderProvider();
    await waitFor(() => expect(screen.getByTestId('session')).toHaveTextContent('none'));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(window.location.search).toBe('?code=12345678');
    window.history.replaceState({}, '', '/');
  });
});

describe('pre-paint session hint', () => {
  const runHint = () => new Function(sessionHintScript(NAMESPACE))();

  it('marks <html> only for a stored session whose session cookie lives', () => {
    setSessionCookie(true);
    runHint();
    expect(document.documentElement).not.toHaveAttribute('data-session');
    storeSession();
    runHint();
    expect(document.documentElement).toHaveAttribute('data-session');
  });

  it('deletes a stored session without the session cookie and leaves no mark', () => {
    storeSession();
    document.documentElement.setAttribute('data-session', '');
    runHint();
    expect(document.documentElement).not.toHaveAttribute('data-session');
    expect(localStorage.getItem(KEYS.token)).toBeNull();
    expect(localStorage.getItem(KEYS.refreshToken)).toBeNull();
  });

  it('leaves no mark when storage cannot be read', () => {
    setSessionCookie(true);
    document.documentElement.setAttribute('data-session', '');
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    runHint();
    expect(document.documentElement).not.toHaveAttribute('data-session');
    getItem.mockRestore();
  });

  it('names the storage keys only, never a token', () => {
    storeSession();
    const script = sessionHintScript(NAMESPACE);
    expect(script).not.toContain('person-a-jwt');
    expect(script).toContain(KEYS.token);
    expect(script).toContain(KEYS.refreshToken);
  });

  // A parent or sibling domain can set a plain-named cookie for this host, not a __Host- one.
  it('counts only the __Host- companion over https', () => {
    expect(hasSessionCookie('__Host-tt_has_session=1', true)).toBe(true);
    expect(hasSessionCookie('a=b; tt_has_session=1', true)).toBe(false);
    expect(hasSessionCookie('a=b; tt_has_session=1', false)).toBe(true);
    expect(hasSessionCookie('__Host-tt_has_session=1', false)).toBe(false);
    expect(hasSessionCookie('x__Host-tt_has_session=1', true)).toBe(false);
  });

  it('deletes the stored session over https when only a plain-named companion is there', () => {
    storeSession();
    setSessionCookie(true);
    new Function('location', sessionHintScript(NAMESPACE))({ protocol: 'https:' });
    expect(localStorage.getItem(KEYS.token)).toBeNull();
    expect(document.documentElement).not.toHaveAttribute('data-session');
  });
});
