import type { NextRequest } from 'next/server';

/**
 * What a POST to Convex Auth's `/api/auth` proxy asks for, read from its body
 * once per request (the proxy's handlers each need it, and a body can only be
 * read by cloning).
 *   - `sendsEmail`: a password sign-up or reset, which emails a code.
 *   - `passwordSignIn`: the password `signIn` flow (its args), answered by our proxy.
 *   - `refreshBody`: the browser's token refresh (its raw body, replayed on retry).
 * Null for anything that is not a POST to /api/auth.
 */
export interface AuthRequest {
  sendsEmail: boolean;
  passwordSignIn: Record<string, unknown> | null;
  refreshBody: string | null;
}

interface AuthProxyBody {
  action?: unknown;
  args?: { provider?: unknown; refreshToken?: unknown; params?: { flow?: unknown; code?: unknown } };
}

const EMAIL_FLOWS = new Set(['signUp', 'reset']);

async function classify(request: NextRequest): Promise<AuthRequest | null> {
  if (request.method !== 'POST' || request.nextUrl.pathname.replace(/\/$/, '') !== '/api/auth') return null;
  const text = await request
    .clone()
    .text()
    .catch(() => '');
  let body: AuthProxyBody | null;
  try {
    body = JSON.parse(text) as AuthProxyBody | null;
  } catch {
    body = null;
  }
  const signIn = body?.action === 'auth:signIn';
  const args = body?.args;
  const flow = args?.params?.flow;
  const password = signIn && args?.provider === 'password';
  return {
    sendsEmail: password && typeof flow === 'string' && EMAIL_FLOWS.has(flow),
    passwordSignIn:
      password && flow === 'signIn' && args?.refreshToken === undefined && args?.params?.code === undefined
        ? (args as Record<string, unknown>)
        : null,
    refreshBody: signIn && args?.refreshToken !== undefined ? text : null,
  };
}

const classified = new WeakMap<NextRequest, Promise<AuthRequest | null>>();

export function classifyAuthRequest(request: NextRequest): Promise<AuthRequest | null> {
  let result = classified.get(request);
  if (!result) {
    result = classify(request);
    classified.set(request, result);
  }
  return result;
}
