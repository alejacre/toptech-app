import type { ConvexHttpClient } from 'convex/browser';
import { checkUserRouteBudget } from '@/lib/api/with-rate-limit';
import { buildPrincipalClient } from './convex-client';
import { getRequestContext } from './request-context';
import { getConvexUserClient } from './user/convex-client';

/**
 * The OAuth principal a `user` or `b2b` tool runs for, read from the request
 * context dispatch() set up. Every tool module receives this instead of
 * re-reading the context: it is the one place that refuses a request without a
 * user (static staff tokens never reach these tools).
 */
export interface McpPrincipalContext {
  /** The token's user id; throws when the request carries none. */
  userId(): string;
  /** A Convex client acting as that user, so Convex's auth, quota and ownership checks apply. */
  userClient(): ConvexHttpClient;
  /**
   * Whether the user spent the web route's hourly budget. MCP counts in the
   * same per-user bucket the route does, so web and MCP together get it once.
   */
  overRouteBudget(route: string): Promise<boolean>;
}

function requestUserId(): string {
  const userId = getRequestContext()?.userId;
  if (!userId) throw new Error('No authenticated user in request context');
  return userId;
}

/** The `user`-scope principal: the token's own career data. */
export const userPrincipal: McpPrincipalContext = {
  userId: requestUserId,
  userClient: () => getConvexUserClient(requestUserId()),
  overRouteBudget: async (route) => (await checkUserRouteBudget(requestUserId(), route)) !== null,
};

/** The `b2b`-scope principal: the same user, with the coordinator session identity. */
export const b2bPrincipal: McpPrincipalContext = {
  ...userPrincipal,
  userClient: () => buildPrincipalClient(requestUserId(), 'b2b'),
};
