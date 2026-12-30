import type { ConvexHttpClient } from 'convex/browser';
import { deployKeyClient } from '@/lib/server/convex-deploy-client';

/**
 * A deploy-key client acting as `subject` (`<userId>|<session>`; getAuthUserId
 * splits on '|'). The admin MCP acts as the fixed TOPTECH_ADMIN_USER_ID, the
 * user and b2b tools as the OAuth token's own user.
 */
function buildImpersonatingClient(subject: string, issuer: string): ConvexHttpClient {
  return deployKeyClient({ subject, issuer });
}

/**
 * The client the `user`/`b2b` tools run as: the token's OWN user, so Convex's
 * auth, quota, ownership and membership checks apply to them. Built per call:
 * the userId varies per request and a per-user cache would grow unbounded on a
 * warm serverless instance.
 */
export function buildPrincipalClient(userId: string, surface: 'user' | 'b2b'): ConvexHttpClient {
  return buildImpersonatingClient(`${userId}|mcp-${surface}-session`, `toptech-${surface}-mcp`);
}

let client: ConvexHttpClient | null = null;

export function getConvexAdminClient(): ConvexHttpClient {
  if (client) return client;

  const adminUserId = process.env.TOPTECH_ADMIN_USER_ID;
  if (!adminUserId) {
    throw new Error('TOPTECH_ADMIN_USER_ID is not set');
  }

  client = buildImpersonatingClient(`${adminUserId}|mcp-session`, 'toptech-admin-mcp');
  return client;
}
