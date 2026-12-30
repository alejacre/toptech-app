import { createMcpHandler } from 'mcp-handler';
import { initServerForRequest } from '@/lib/mcp/server';
import {
  McpAuthUnavailableError,
  authUnavailableResponse,
  bearerFromRequest,
  checkUserRateLimit,
  isRateLimited,
  resolveAuth,
  tooManyRequestsResponse,
  unauthorizedResponse,
  type McpPrincipal,
} from '@/lib/mcp/auth';
import { isAppClosed } from '@/lib/app-closed/flag';
import { contextForPrincipal, runWithContext } from '@/lib/mcp/request-context';

// Node.js runtime: the Convex admin client, Stripe SDK, and crypto timingSafeEqual
// all require Node APIs (not the edge runtime).
export const runtime = 'nodejs';
// Long-running CV tools enqueue aiJobs and are polled through get_ai_job_result;
// no MCP request needs to hold an AI generation open inside this window.
export const maxDuration = 60;

/**
 * The single TOPTECH MCP server. mcp-handler 2.x serves Streamable HTTP only, so
 * the `[transport]` segment is nominal: clients connect to /api/mcp.
 *
 * Authentication happens once in dispatch() via resolveAuth (the single source
 * of truth for token -> scopes). mcp-handler builds a fresh McpServer per
 * request, and initServerForRequest registers only the tools the request's
 * scopes unlock, so the tool list a client sees is exactly what its credential
 * may invoke. The handler is only ever reached with a verified principal.
 */
const handler = createMcpHandler(initServerForRequest, {
  serverInfo: { name: 'toptech', version: '3.0.0' },
  capabilities: { tools: {}, resources: {}, prompts: {} },
});

/** The request's principal, or the refusal: 401 for an unknown token, 503 when it could not be checked. */
async function authenticate(req: Request): Promise<McpPrincipal | Response> {
  try {
    return (await resolveAuth(bearerFromRequest(req))) ?? unauthorizedResponse();
  } catch (err) {
    if (!(err instanceof McpAuthUnavailableError)) throw err;
    console.error('[mcp] token verification failed, refusing with 503:', err.cause);
    return authUnavailableResponse();
  }
}

// Fail closed: no verified principal never reaches the handler.
async function dispatch(req: Request): Promise<Response> {
  const principal = await authenticate(req);
  if (principal instanceof Response) return principal;
  // Tools closed: only admin keys (newsletter, settings) keep working.
  if (isAppClosed() && isRateLimited(principal)) {
    return Response.json({ error: 'APP_CLOSED' }, { status: 410 });
  }
  // Per-user cap for OAuth end users: unlike the web AI routes (IP-based
  // withRateLimit), the MCP caller is a stable token, so rate-limit by userId.
  if (isRateLimited(principal) && !(await checkUserRateLimit(principal.userId))) return tooManyRequestsResponse();
  // Propagate scopes (tool registration) + role/userId (audit, impersonation).
  return runWithContext(contextForPrincipal(principal), () => handler(req));
}

export { dispatch as GET, dispatch as POST, dispatch as DELETE };
