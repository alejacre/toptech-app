import { AsyncLocalStorage } from 'async_hooks';
import { primaryScope, type Scope } from './scopes';

/**
 * Per-request context propagated from dispatch() to the server initializer and
 * tool callbacks via ALS. `scopes` drives which tools get registered; `role` is
 * the primary scope written to the audit log; `userId` is the OAuth grant's user
 * (absent for static staff tokens). Build it with `contextForPrincipal`.
 */
export interface McpRequestContext {
  role: string;
  userId?: string;
  scopes: ReadonlySet<Scope>;
}

/** The context for an authenticated principal; `role` is derived, never passed in. */
export function contextForPrincipal(principal: { userId?: string; scopes: ReadonlySet<Scope> }): McpRequestContext {
  return { role: primaryScope(principal.scopes), userId: principal.userId, scopes: principal.scopes };
}

const store = new AsyncLocalStorage<McpRequestContext>();

export function runWithContext<T>(ctx: McpRequestContext, fn: () => T): T {
  return store.run(ctx, fn);
}

export function getRequestContext(): McpRequestContext | undefined {
  return store.getStore();
}
