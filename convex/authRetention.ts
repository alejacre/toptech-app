import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';

const BATCH = { refreshTokens: 200, verificationCodes: 200, sessions: 10, sessionChildren: 50 } as const;

type PurgeResult = {
  dryRun: boolean;
  matched: { refreshTokens: number; verificationCodes: number; sessions: number; verifiers: number };
  backlog: boolean;
};

/**
 * Counts one bounded batch by default. Auth 0.0.99 treats expirationTime ===
 * now as valid, and expired token ancestors must not cascade into live sessions.
 * Verifier cleanup requires the schema's by_sessionId extension: the library
 * itself only supplies a signature index.
 */
export const purgeExpired = internalMutation({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun = true }): Promise<PurgeResult> => {
    const now = Date.now();
    const sessionPage = await ctx.db
      .query('authSessions')
      .withIndex('by_expirationTime', (q) => q.lt('expirationTime', now))
      .take(BATCH.sessions + 1);
    let backlog = sessionPage.length > BATCH.sessions;
    const refreshTokenIds = new Set<Id<'authRefreshTokens'>>();
    const sessionIds: Id<'authSessions'>[] = [];
    const verifierIds: Id<'authVerifiers'>[] = [];

    for (const session of sessionPage.slice(0, BATCH.sessions)) {
      const tokenPage = await ctx.db
        .query('authRefreshTokens')
        .withIndex('sessionId', (q) => q.eq('sessionId', session._id))
        .take(BATCH.sessionChildren + 1);
      for (const token of tokenPage.slice(0, BATCH.sessionChildren)) {
        refreshTokenIds.add(token._id);
      }
      if (tokenPage.length > BATCH.sessionChildren) {
        backlog = true;
        continue;
      }
      const verifierPage = await ctx.db
        .query('authVerifiers')
        .withIndex('by_sessionId', (q) => q.eq('sessionId', session._id))
        .take(BATCH.sessionChildren + 1);
      for (const verifier of verifierPage.slice(0, BATCH.sessionChildren)) verifierIds.push(verifier._id);
      if (verifierPage.length > BATCH.sessionChildren) {
        backlog = true;
        continue;
      }
      sessionIds.push(session._id);
    }

    const tokenPage = await ctx.db
      .query('authRefreshTokens')
      .withIndex('by_expirationTime', (q) => q.lt('expirationTime', now))
      .take(BATCH.refreshTokens + 1);
    for (const token of tokenPage.slice(0, BATCH.refreshTokens)) {
      refreshTokenIds.add(token._id);
    }
    const codePage = await ctx.db
      .query('authVerificationCodes')
      .withIndex('by_expirationTime', (q) => q.lt('expirationTime', now))
      .take(BATCH.verificationCodes + 1);
    backlog ||= tokenPage.length > BATCH.refreshTokens || codePage.length > BATCH.verificationCodes;
    if (!dryRun) {
      // Select the whole batch before writing, so preview and execution have
      // identical candidates even when a session owns globally expired tokens.
      for (const tokenId of refreshTokenIds) await ctx.db.delete(tokenId);
      for (const verifierId of verifierIds) await ctx.db.delete(verifierId);
      for (const sessionId of sessionIds) await ctx.db.delete(sessionId);
      for (const code of codePage.slice(0, BATCH.verificationCodes)) await ctx.db.delete(code._id);
      if (backlog) await ctx.scheduler.runAfter(0, internal.authRetention.purgeExpired, { dryRun: false });
    }

    return {
      dryRun,
      matched: {
        refreshTokens: refreshTokenIds.size,
        verificationCodes: Math.min(codePage.length, BATCH.verificationCodes),
        sessions: sessionIds.length,
        verifiers: verifierIds.length,
      },
      backlog,
    };
  },
});
