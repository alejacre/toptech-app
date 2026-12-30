import type { NextRequest } from 'next/server';

/**
 * HTTP conventions shared by the public OAuth endpoints (token, register,
 * revoke): connectors call them cross-origin, so every answer carries the same
 * CORS headers and the preflight allows POST only.
 */
export const OAUTH_CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };

/** RFC 6749 §5.2 error body. */
export function oauthError(error: string, description: string, status = 400): Response {
  return Response.json({ error, error_description: description }, { status, headers: OAUTH_CORS });
}

export function oauthPreflight(): Response {
  return new Response(null, {
    status: 204,
    headers: { ...OAUTH_CORS, 'Access-Control-Allow-Methods': 'POST, OPTIONS' },
  });
}

/**
 * A JSON or application/x-www-form-urlencoded body as a flat record of strings
 * (both are allowed by the specs these endpoints implement). Null when the body
 * cannot be parsed.
 */
export async function readOAuthForm(req: NextRequest): Promise<Record<string, string> | null> {
  try {
    if ((req.headers.get('content-type') ?? '').includes('application/json')) {
      const json = (await req.json()) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(json).map(([k, v]) => [k, String(v)]));
    }
    const out: Record<string, string> = {};
    for (const [k, v] of (await req.formData()).entries()) out[k] = String(v);
    return out;
  } catch {
    return null;
  }
}

/** A JSON object body (RFC 7591 registration metadata), or null when it is not one. */
export async function readJsonObject(req: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const json: unknown = await req.json();
    return json !== null && typeof json === 'object' ? (json as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
