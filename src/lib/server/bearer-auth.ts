/**
 * `Authorization: Bearer <Convex Auth JWT>` for API routes called by the
 * native iOS app, which has no session cookie (docs/decisions/0012). The
 * token is verified by Convex itself (signature, issuer, audience, expiry
 * against `convex/auth.config.ts`), exactly as for the cookie; this module
 * only reads the header and recognises Convex's rejection.
 */

/** Convex Auth JWTs are ~1 KB; anything far larger is not one. */
const MAX_TOKEN_LENGTH = 8192;
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export type BearerCredential =
  /** No Authorization header: the cookie path applies. */
  | { kind: 'none' }
  /** An Authorization header that is not a single well-formed Bearer JWT. */
  | { kind: 'malformed' }
  | { kind: 'token'; token: string };

/**
 * Reads the Authorization header. Any header that is present but not exactly
 * `Bearer <jwt>` is `malformed`, so the caller answers 401 instead of falling
 * back to the cookie or to an anonymous request.
 */
export function readBearerCredential(request: Request): BearerCredential {
  const header = request.headers.get('authorization');
  if (header === null) return { kind: 'none' };
  const match = /^Bearer ([^\s]+)$/i.exec(header.trim());
  const token = match?.[1];
  if (!token || token.length > MAX_TOKEN_LENGTH || !JWT_SHAPE.test(token)) return { kind: 'malformed' };
  return { kind: 'token', token };
}

/** Error codes Convex answers (HTTP 401) when it cannot verify a request's JWT. */
const CONVEX_AUTH_REJECTION_CODES = new Set(['Unauthenticated', 'InvalidAuthHeader', 'NoAuthProvider']);

/**
 * True when a ConvexHttpClient call failed because Convex refused the token
 * (bad signature, expired, wrong issuer). `ConvexHttpClient` throws the
 * response body, `{"code":"Unauthenticated","message":...}`, as the message.
 */
export function isConvexAuthRejection(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  try {
    const body = JSON.parse(error.message) as { code?: unknown };
    return typeof body?.code === 'string' && CONVEX_AUTH_REJECTION_CODES.has(body.code);
  } catch {
    return false;
  }
}
