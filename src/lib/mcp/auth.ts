import { ROLES, ROLE_ENV_VARS, isScope, previousKeyEnvVar, staffRoleOf, type Role, type Scope } from './roles';
import { secretMatches } from '@/lib/server/secret-compare';
import { staticKeyStatus } from './static-keys';
import { callInternalQuery, resourceIdentifier, publicOrigin } from '@/lib/oauth/server';
import { sha256Base64url } from '@/lib/oauth/crypto';
import { getConvexClient } from '@/lib/convex-client';
import { RATE_LIMITS } from '@/lib/constants/api';
import type { FunctionReturnType } from 'convex/server';
import { internal, api } from '../../../convex/_generated/api';

/** Extract the bearer token from a request's Authorization header, if present. */
export function bearerFromRequest(req: Request): string | undefined {
  const header = req.headers.get('Authorization');
  const [type, token] = header?.split(' ') ?? [];
  return type?.toLowerCase() === 'bearer' ? token : undefined;
}

const warnedLegacyKeys = new Set<string>();

/**
 * Match a token against the static per-role env secrets (Claude Code CLI path).
 * Each role has a current key and an optional `<VAR>_PREVIOUS` key so a
 * rotation never cuts access; either only counts while it is unexpired
 * (src/lib/mcp/static-keys.ts).
 */
function resolveStaticRole(token: string): Role | null {
  const now = new Date();
  for (const role of ROLES) {
    for (const envVar of [ROLE_ENV_VARS[role], previousKeyEnvVar(role)]) {
      const configured = process.env[envVar];
      if (!secretMatches(token, configured)) continue;
      const status = staticKeyStatus(configured, now);
      if (!status.usable) {
        console.warn(`[mcp] ${envVar} is expired or malformed; rotate it (scripts/mcp-static-key.ts).`);
        return null;
      }
      if (status.kind === 'legacy' && !warnedLegacyKeys.has(envVar)) {
        warnedLegacyKeys.add(envVar);
        console.warn(`[mcp] ${envVar} is an undated key that stops working at ${status.expiresAt}; rotate it.`);
      }
      return role;
    }
  }
  return null;
}

/**
 * The authenticated principal behind an MCP request. `scopes` is what the
 * server registers tools for; `userId` is the OAuth grant's user, absent for
 * static staff tokens (which therefore never unlock user/b2b tools).
 */
export interface McpPrincipal {
  userId?: string;
  scopes: ReadonlySet<Scope>;
}

/**
 * Resolve a bearer token to a principal. Two credential types are accepted:
 *   1. An OAuth access token minted by our authorization server (the Claude app
 *      path)  -  looked up by SHA-256 hash in Convex, which re-derives the scopes
 *      from the live account (any account -> `user`; active coordinator/org-admin
 *      membership -> `b2b`), capped at what the user approved, so a revoked or
 *      downgraded account loses access at once. OAuth never grants staff tools.
 *   2. A static per-role secret from env (the Claude Code CLI path)  -  exactly one
 *      staff scope, no userId.
 * Static secrets are checked first (cheap, no network). Returns null for a
 * missing or unknown token (the route answers 401, which makes clients start
 * OAuth). Throws McpAuthUnavailableError when the token could not be checked
 * (Convex unreachable): the route still refuses, but with a 503 the client
 * retries instead of discarding a valid grant.
 */
export async function resolveAuth(token: string | undefined): Promise<McpPrincipal | null> {
  if (!token) return null;

  const staticRole = resolveStaticRole(token);
  if (staticRole) return { scopes: new Set<Scope>([staticRole]) };

  if (!process.env.CONVEX_DEPLOY_KEY) return null;
  const hash = await sha256Base64url(token);
  let result: FunctionReturnType<typeof internal.oauth.verifyAccessToken>;
  try {
    result = await callInternalQuery(internal.oauth.verifyAccessToken, { accessTokenHash: hash });
  } catch (err) {
    throw new McpAuthUnavailableError(err);
  }
  if (!result?.userId) return null;
  // Only known scopes drive the server; anything unknown is dropped rather
  // than trusted. OAuth never carries a staff role (convex/oauth.ts derives
  // none): staff tools need a static per-role token, so a staff scope arriving
  // here is dropped as well. An empty set is not a usable grant.
  const scopes = new Set<Scope>(
    result.scopes.filter((scope): scope is Scope => isScope(scope) && staffRoleOf([scope]) === null),
  );
  if (scopes.size === 0) return null;
  return { userId: result.userId, scopes };
}

/** The token lookup itself failed (infrastructure), as opposed to an unknown token. */
export class McpAuthUnavailableError extends Error {
  constructor(cause: unknown) {
    super('MCP token verification unavailable', { cause });
    this.name = 'McpAuthUnavailableError';
  }
}

/** 503 for a request whose credential could not be checked: refused, but retryable. */
export function authUnavailableResponse(): Response {
  return new Response(JSON.stringify({ error: 'temporarily_unavailable', error_description: 'Try again shortly.' }), {
    status: 503,
    headers: { 'Content-Type': 'application/json', 'Retry-After': '5' },
  });
}

/**
 * Whether the per-user rate limit applies: OAuth principals without a staff
 * role. Staff keep the previous unlimited behavior; static tokens have no user.
 */
export function isRateLimited(principal: McpPrincipal): principal is McpPrincipal & { userId: string } {
  return principal.userId !== undefined && staffRoleOf(principal.scopes) === null;
}

/**
 * Per-user rate limit for OAuth (non-staff) principals. Reuses the ipRateLimit
 * table (keyed by `mcp-user:<userId>` instead of an IP, since the OAuth token is
 * stable and NAT would otherwise let many users share one IP bucket). Caps abuse
 *  -  notably a quota-exempt (Elite/tester) account looping run_* to burn AI
 * budget, which no per-feature quota would stop  -  and bounds sensitive B2B
 * roster reads. Fails closed on infrastructure errors because allowing expensive
 * calls without the only abuse ceiling is unsafe.
 */
export async function checkUserRateLimit(userId: string): Promise<boolean> {
  try {
    const convex = getConvexClient();
    const res = await convex.mutation(api.ipRateLimit.checkAndIncrement, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      ip: `mcp-user:${userId}`,
      endpoint: '/api/mcp',
      windowMs: RATE_LIMITS.mcpUser.windowMs,
      maxRequests: RATE_LIMITS.mcpUser.maxRequests,
    });
    return res.allowed;
  } catch (err) {
    console.error('[mcp] rate-limit check failed, denying:', err);
    return false;
  }
}

/** Spec 429 when the per-user rate limit is exceeded. */
export function tooManyRequestsResponse(): Response {
  return new Response(
    JSON.stringify({ error: 'rate_limited', error_description: 'Too many requests. Try again later.' }),
    { status: 429, headers: { 'Content-Type': 'application/json' } },
  );
}

/**
 * Spec-compliant 401 for an unauthenticated/unknown MCP request. The
 * WWW-Authenticate header points MCP clients at the protected-resource metadata
 * (RFC 9728), which is what makes the Claude app auto-start OAuth discovery.
 */
export function unauthorizedResponse(): Response {
  const metadataUrl = `${publicOrigin()}/.well-known/oauth-protected-resource`;
  return new Response(JSON.stringify({ error: 'invalid_token', error_description: 'Authorization required' }), {
    status: 401,
    headers: {
      'WWW-Authenticate': `Bearer error="invalid_token", error_description="Authorization required", resource_metadata="${metadataUrl}", resource="${resourceIdentifier()}"`,
      'Content-Type': 'application/json',
    },
  });
}
