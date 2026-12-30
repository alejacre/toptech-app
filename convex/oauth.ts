import { mutation, query, internalMutation, internalQuery } from './_generated/server';
import { v } from 'convex/values';
import { ConvexError } from 'convex/values';
import { getAuthUserId } from './auth';
import { hasActiveB2bMembership } from './lib/organizationAuth';
import { checkRedirectUri, sanitizeClientName, validateRedirectUris } from './lib/oauthRedirect';
import { USER_SCOPE, B2B_SCOPE } from '../src/lib/mcp/scopes';

/**
 * OAuth 2.1 authorization-server state for the single MCP server (/api/mcp). These functions
 * back the Next.js route handlers under src/app/api/oauth/*. Security model:
 *
 * - The route handlers do ALL crypto (SHA-256 of codes/tokens, PKCE S256
 *   verification, random token bytes) and only ever pass HASHES here, so plaintext
 *   secrets never touch the database.
 * - Every machine-to-machine function is an internalMutation/internalQuery,
 *   callable ONLY by a trusted server holding the Convex deploy key (the route
 *   handlers, via setAdminAuth)  -  never by the public browser. This is what stops
 *   an attacker from calling storeTokens with role:'admin' to forge a token.
 * - The one function that reads the human's identity, `mintAuthCode`, is a public
 *   mutation on purpose: it must run in the browser user's Convex Auth session so
 *   getAuthUserId resolves them. It DERIVES the role server-side and never trusts a
 *   client-supplied role/userId/scope.
 * - OAuth never grants a staff role. Registration is open by
 *   protocol, so any app can reach the consent screen; one click must not hand
 *   it admin tools. Staff use the static per-role tokens (`MCP_*_API_KEY`), the
 *   separate admin trust model of ADR 0004; OAuth grants `user` (+ `b2b`).
 *
 * Codes are single-use and ~60s; access tokens ~1h; refresh tokens ~60d with
 * mandatory rotation. Crons sweep expired rows.
 */

/**
 * Derive the MCP scopes an account holds RIGHT NOW through OAuth. Single
 * server-side source of truth for the single MCP server (/api/mcp): every
 * signed-in account gets `user` (its own career tools); a live active
 * coordinator or org-admin membership adds `b2b`. Staff roles (isAdmin /
 * mcpRole) are never derived here: the admin surface only accepts the static
 * per-role tokens. The requested `resource` and `scope` parameters are never
 * consulted: a client cannot ask for more than its account holds. Returns an
 * empty array when the account no longer exists.
 */
async function deriveOAuthScopes(
  ctx: Parameters<typeof hasActiveB2bMembership>[0],
  userId: NonNullable<Awaited<ReturnType<typeof getAuthUserId>>>,
): Promise<string[]> {
  const user = await ctx.db.get(userId);
  if (!user) return [];
  const scopes = [USER_SCOPE];
  if (await hasActiveB2bMembership(ctx, userId)) scopes.push(B2B_SCOPE);
  return scopes;
}

/**
 * Live scopes limited to what the user approved at consent. A grant only ever
 * loses scopes after the fact (a lost membership); gaining one (a new
 * coordinator role) needs a new consent. Rows minted before `scope` was stored
 * fall back to the live set.
 */
async function liveGrantedScopes(
  ctx: Parameters<typeof hasActiveB2bMembership>[0],
  userId: NonNullable<Awaited<ReturnType<typeof getAuthUserId>>>,
  grantedScope: string | undefined,
): Promise<string[]> {
  const live = await deriveOAuthScopes(ctx, userId);
  if (grantedScope === undefined) return live;
  const granted = new Set(grantedScope.split(' '));
  return live.filter((scope) => granted.has(scope));
}

/**
 * The grant's `role` (oauthAuthCodes / oauthTokens, audit-log role). OAuth
 * grants carry no staff role, so it is always `user`; the field is kept so the
 * stored shape stays unchanged.
 */
const OAUTH_GRANT_ROLE = USER_SCOPE;

const AUTH_REQUEST_TTL_MS = 10 * 60 * 1000; // 10 min to complete login+consent
const AUTH_CODE_TTL_MS = 60 * 1000; // 60s
const ACCESS_TTL_MS = 60 * 60 * 1000; // 1h
const REFRESH_TTL_MS = 60 * 24 * 60 * 60 * 1000; // 60d
/** A registration that never completes a token exchange is deleted after this. */
const UNUSED_CLIENT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7d

// ---------- Dynamic client registration (RFC 7591) ----------

export const registerClient = internalMutation({
  args: {
    clientId: v.string(),
    clientSecretHash: v.optional(v.string()),
    redirectUris: v.array(v.string()),
    clientName: v.optional(v.string()),
    tokenEndpointAuthMethod: v.string(),
  },
  returns: v.object({ clientId: v.string() }),
  handler: async (ctx, args) => {
    const problem = validateRedirectUris(args.redirectUris);
    if (problem) throw new ConvexError(problem);
    const now = Date.now();
    await ctx.db.insert('oauthClients', {
      clientId: args.clientId,
      clientSecretHash: args.clientSecretHash,
      redirectUris: args.redirectUris,
      clientName: sanitizeClientName(args.clientName),
      tokenEndpointAuthMethod: args.tokenEndpointAuthMethod,
      createdAt: now,
      unusedExpiresAt: now + UNUSED_CLIENT_TTL_MS,
    });
    return { clientId: args.clientId };
  },
});

export const getClient = internalQuery({
  args: { clientId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      clientId: v.string(),
      clientSecretHash: v.optional(v.string()),
      redirectUris: v.array(v.string()),
      tokenEndpointAuthMethod: v.string(),
    }),
  ),
  handler: async (ctx, { clientId }) => {
    const c = await ctx.db
      .query('oauthClients')
      .withIndex('by_clientId', (q) => q.eq('clientId', clientId))
      .first();
    if (!c) return null;
    return {
      clientId: c.clientId,
      clientSecretHash: c.clientSecretHash,
      redirectUris: c.redirectUris,
      tokenEndpointAuthMethod: c.tokenEndpointAuthMethod,
    };
  },
});

// ---------- Parked /authorize requests ----------

export const createAuthRequest = internalMutation({
  args: {
    requestId: v.string(),
    clientId: v.string(),
    redirectUri: v.string(),
    codeChallenge: v.string(),
    codeChallengeMethod: v.string(),
    scope: v.optional(v.string()),
    state: v.optional(v.string()),
    resource: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.insert('oauthAuthRequests', { ...args, expiresAt: Date.now() + AUTH_REQUEST_TTL_MS });
    return null;
  },
});

// Public: the consent PAGE reads this (with the user's session) to render "Claude
// wants to connect". It exposes no secrets  -  only what the UI needs, including
// the host the code will be sent to and whether that host is a known connector,
// because the client name is self-declared at registration.
export const getAuthRequestPublic = query({
  args: { requestId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      clientName: v.optional(v.string()),
      redirectHost: v.string(),
      redirectKind: v.union(v.literal('known'), v.literal('loopback'), v.literal('unverified')),
      role: v.union(v.string(), v.null()),
      scopes: v.array(v.string()),
      expired: v.boolean(),
    }),
  ),
  handler: async (ctx, { requestId }) => {
    const userId = await getAuthUserId(ctx);
    const r = await ctx.db
      .query('oauthAuthRequests')
      .withIndex('by_requestId', (q) => q.eq('requestId', requestId))
      .first();
    if (!r) return null;
    // The consent screen shows exactly what the account will be granted.
    const scopes = userId ? await deriveOAuthScopes(ctx, userId) : [];
    const client = await ctx.db
      .query('oauthClients')
      .withIndex('by_clientId', (q) => q.eq('clientId', r.clientId))
      .first();
    const redirect = checkRedirectUri(r.redirectUri);
    return {
      clientName: client?.clientName,
      redirectHost: redirect.ok ? redirect.host : r.redirectUri.slice(0, 100),
      redirectKind: redirect.ok ? redirect.kind : 'unverified',
      role: scopes.length > 0 ? OAUTH_GRANT_ROLE : null,
      scopes,
      expired: r.expiresAt < Date.now(),
    };
  },
});

/**
 * The consent-approval step. PUBLIC by design: requires an authenticated Convex
 * Auth session (the browser user), derives the granted role from that user, and
 * never trusts a client-supplied role/userId. Consumes the auth request and mints
 * a single-use code (hash stored). The plaintext code is generated by the caller
 * and only its hash is persisted.
 */
export const mintAuthCode = mutation({
  args: { requestId: v.string(), codeHash: v.string() },
  returns: v.object({
    redirectUri: v.string(),
    state: v.optional(v.string()),
    role: v.string(),
    scopes: v.array(v.string()),
  }),
  handler: async (ctx, { requestId, codeHash }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('Not authenticated');

    const req = await ctx.db
      .query('oauthAuthRequests')
      .withIndex('by_requestId', (q) => q.eq('requestId', requestId))
      .first();
    if (!req) throw new ConvexError('Unknown authorization request');
    if (req.expiresAt < Date.now()) {
      await ctx.db.delete(req._id);
      throw new ConvexError('Authorization request expired');
    }

    // Grant exactly the scopes the account holds; the persisted `scope` is the
    // granted set (space-separated, RFC 6749 §3.3), not what the client asked for.
    const scopes = await deriveOAuthScopes(ctx, userId);
    if (scopes.length === 0) throw new ConvexError('This account has no MCP access');
    const role = OAUTH_GRANT_ROLE;

    await ctx.db.insert('oauthAuthCodes', {
      codeHash,
      clientId: req.clientId,
      userId,
      role,
      codeChallenge: req.codeChallenge,
      codeChallengeMethod: req.codeChallengeMethod,
      redirectUri: req.redirectUri,
      scope: scopes.join(' '),
      resource: req.resource,
      used: false,
      expiresAt: Date.now() + AUTH_CODE_TTL_MS,
    });
    await ctx.db.delete(req._id); // one request -> one code
    return { redirectUri: req.redirectUri, state: req.state, role, scopes };
  },
});

/**
 * The signed-in user denied consent: consume the parked request (so it cannot
 * be approved later) and return where to send the browser, so the decision
 * route can redirect with `error=access_denied` (RFC 6749 §4.1.2.1). The
 * redirect URI is the one validated against the client's registration in
 * /api/oauth/authorize.
 */
export const denyAuthRequest = mutation({
  args: { requestId: v.string() },
  returns: v.object({ redirectUri: v.string(), state: v.optional(v.string()) }),
  handler: async (ctx, { requestId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('Not authenticated');

    const req = await ctx.db
      .query('oauthAuthRequests')
      .withIndex('by_requestId', (q) => q.eq('requestId', requestId))
      .first();
    if (!req) throw new ConvexError('Unknown authorization request');
    await ctx.db.delete(req._id);
    if (req.expiresAt < Date.now()) throw new ConvexError('Authorization request expired');
    return { redirectUri: req.redirectUri, state: req.state };
  },
});

// ---------- Token endpoint (internal; called by /api/oauth/token) ----------

/**
 * Atomically consume an authorization code and return what the handler needs to
 * verify PKCE and mint tokens. Marks the code used in the same transaction so a
 * replay finds it consumed. Returns null when the code is unknown/used/expired.
 */
export const consumeAuthCode = internalMutation({
  args: { codeHash: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      clientId: v.string(),
      userId: v.id('users'),
      role: v.string(),
      codeChallenge: v.string(),
      codeChallengeMethod: v.string(),
      redirectUri: v.string(),
      scope: v.optional(v.string()),
      resource: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, { codeHash }) => {
    const code = await ctx.db
      .query('oauthAuthCodes')
      .withIndex('by_codeHash', (q) => q.eq('codeHash', codeHash))
      .first();
    if (!code || code.used || code.expiresAt < Date.now()) return null;
    await ctx.db.patch(code._id, { used: true });
    // First token exchange: the registration is in use and no longer swept.
    const client = await ctx.db
      .query('oauthClients')
      .withIndex('by_clientId', (q) => q.eq('clientId', code.clientId))
      .first();
    if (client?.unusedExpiresAt !== undefined) await ctx.db.patch(client._id, { unusedExpiresAt: undefined });
    return {
      clientId: code.clientId,
      userId: code.userId,
      role: OAUTH_GRANT_ROLE,
      codeChallenge: code.codeChallenge,
      codeChallengeMethod: code.codeChallengeMethod,
      redirectUri: code.redirectUri,
      scope: code.scope,
      resource: code.resource,
    };
  },
});

export const storeTokens = internalMutation({
  args: {
    accessTokenHash: v.string(),
    refreshTokenHash: v.string(),
    clientId: v.string(),
    userId: v.id('users'),
    role: v.string(),
    scope: v.optional(v.string()),
    rotatedFrom: v.optional(v.string()),
  },
  returns: v.object({ accessExpiresAt: v.number(), refreshExpiresAt: v.number() }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const accessExpiresAt = now + ACCESS_TTL_MS;
    const refreshExpiresAt = now + REFRESH_TTL_MS;
    await ctx.db.insert('oauthTokens', {
      accessTokenHash: args.accessTokenHash,
      refreshTokenHash: args.refreshTokenHash,
      clientId: args.clientId,
      userId: args.userId,
      role: OAUTH_GRANT_ROLE,
      scope: args.scope,
      accessExpiresAt,
      refreshExpiresAt,
      revoked: false,
      rotatedFrom: args.rotatedFrom,
      createdAt: now,
    });
    return { accessExpiresAt, refreshExpiresAt };
  },
});

/**
 * Verify an access token hash for the MCP route. Returns the scopes re-derived
 * live from the account (so a demotion, a suspended membership, or a deleted
 * account takes effect immediately) or null when the token/account is gone.
 */
export const verifyAccessToken = internalQuery({
  args: { accessTokenHash: v.string() },
  returns: v.union(v.null(), v.object({ role: v.string(), scopes: v.array(v.string()), userId: v.id('users') })),
  handler: async (ctx, { accessTokenHash }) => {
    const tok = await ctx.db
      .query('oauthTokens')
      .withIndex('by_accessTokenHash', (q) => q.eq('accessTokenHash', accessTokenHash))
      .first();
    if (!tok || tok.revoked || tok.accessExpiresAt < Date.now()) return null;
    const scopes = await liveGrantedScopes(ctx, tok.userId, tok.scope);
    if (scopes.length === 0) return null;
    return { role: OAUTH_GRANT_ROLE, scopes, userId: tok.userId };
  },
});

/**
 * Rotate a refresh token: verify it belongs to `clientId`, revoke the row, and
 * return the grant so the handler can mint a fresh access+refresh pair.
 * Returns null if the token is unknown, expired, revoked, or another client's
 * (left untouched, so a client mix-up cannot burn someone's grant). Presenting
 * an already-revoked token is treated as theft (OAuth 2.1 §4.3.1): every live
 * token of that user+client grant is revoked, including the one it rotated
 * into. A replay within 30 s of its rotation is only refused, so
 * a connector retrying a refresh whose answer it lost keeps its new token.
 */
const REFRESH_REUSE_GRACE_MS = 30_000;

export const consumeRefreshToken = internalMutation({
  args: { refreshTokenHash: v.string(), clientId: v.string() },
  returns: v.union(
    v.null(),
    v.object({ clientId: v.string(), userId: v.id('users'), role: v.string(), scope: v.optional(v.string()) }),
  ),
  handler: async (ctx, { refreshTokenHash, clientId }) => {
    const tok = await ctx.db
      .query('oauthTokens')
      .withIndex('by_refreshTokenHash', (q) => q.eq('refreshTokenHash', refreshTokenHash))
      .first();
    const now = Date.now();
    if (!tok || tok.clientId !== clientId || tok.refreshExpiresAt < now) return null;
    if (tok.revoked) {
      // A client retrying a rotation whose answer it lost is not theft.
      if (tok.revokedAt !== undefined && now - tok.revokedAt < REFRESH_REUSE_GRACE_MS) return null;
      // Newest first: the live token is the latest row, behind every rotated one.
      const family = await ctx.db
        .query('oauthTokens')
        .withIndex('by_user_client', (q) => q.eq('userId', tok.userId).eq('clientId', tok.clientId))
        .order('desc')
        .take(200);
      for (const row of family) if (!row.revoked) await ctx.db.patch(row._id, { revoked: true });
      return null;
    }
    await ctx.db.patch(tok._id, { revoked: true, revokedAt: now });
    // Re-derive on rotation so the new token's `scope` reflects the account now,
    // never more than the user approved.
    const scopes = await liveGrantedScopes(ctx, tok.userId, tok.scope);
    if (scopes.length === 0) return null;
    return { clientId: tok.clientId, userId: tok.userId, role: OAUTH_GRANT_ROLE, scope: scopes.join(' ') };
  },
});

export const revokeToken = internalMutation({
  args: { tokenHash: v.string() },
  returns: v.object({ revoked: v.boolean() }),
  handler: async (ctx, { tokenHash }) => {
    const byAccess = await ctx.db
      .query('oauthTokens')
      .withIndex('by_accessTokenHash', (q) => q.eq('accessTokenHash', tokenHash))
      .first();
    const byRefresh = byAccess
      ? null
      : await ctx.db
          .query('oauthTokens')
          .withIndex('by_refreshTokenHash', (q) => q.eq('refreshTokenHash', tokenHash))
          .first();
    const row = byAccess ?? byRefresh;
    if (!row) return { revoked: false };
    await ctx.db.patch(row._id, { revoked: true });
    return { revoked: true };
  },
});

// ---------- Retention sweeps (cron) ----------

export const cleanupExpired = internalMutation({
  args: {},
  returns: v.object({ codes: v.number(), requests: v.number(), tokens: v.number(), clients: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    let codes = 0;
    let requests = 0;
    let tokens = 0;
    let clients = 0;

    // Registrations that never exchanged a code. Rows without the field (older
    // registrations, or clients already used) are outside the range.
    const staleClients = await ctx.db
      .query('oauthClients')
      .withIndex('by_unusedExpiresAt', (q) => q.gt('unusedExpiresAt', 0).lt('unusedExpiresAt', now))
      .take(200);
    for (const c of staleClients) {
      await ctx.db.delete(c._id);
      clients++;
    }

    const oldCodes = await ctx.db
      .query('oauthAuthCodes')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', now))
      .take(500);
    for (const c of oldCodes) {
      await ctx.db.delete(c._id);
      codes++;
    }

    const oldReqs = await ctx.db
      .query('oauthAuthRequests')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', now))
      .take(500);
    for (const r of oldReqs) {
      await ctx.db.delete(r._id);
      requests++;
    }

    const oldTokens = await ctx.db
      .query('oauthTokens')
      .withIndex('by_refreshExpiresAt', (q) => q.lt('refreshExpiresAt', now))
      .take(500);
    for (const t of oldTokens) {
      await ctx.db.delete(t._id);
      tokens++;
    }

    return { codes, requests, tokens, clients };
  },
});
