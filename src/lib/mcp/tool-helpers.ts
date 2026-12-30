import type { CallToolResult } from '@modelcontextprotocol/server';
import type { McpServer } from '@modelcontextprotocol/server';
import type { ConvexHttpClient } from 'convex/browser';
import type { FunctionReference } from 'convex/server';
import { getConvexAdminClient } from './convex-client';
import { getRequestContext } from './request-context';
import { callInternalMutation } from '@/lib/oauth/server';
import { aiRefusalCode, aiRefusalMessage } from '@/lib/ai/refusal-copy';
import { internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';

/** Wrap arbitrary data as a pretty-printed JSON tool result. */
export function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

/** Wrap an error message as a failed tool result (isError signals the client). */
export function errorResult(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

/** `String()` throws for a value with no primitive conversion (e.g. `Object.create(null)`). */
function safeString(value: unknown): string {
  try {
    return String(value);
  } catch {
    return '[unprintable error]';
  }
}

/** Fits a real refusal of the inactive rule: 7 editions in both lists plus its message. */
const ERROR_DATA_MAX = 2000;

/** Error data for the MCP text: never throws (a BigInt or a cycle) and stays short. */
function errorDataText(data: object): string {
  try {
    const text = JSON.stringify(data);
    return text.length > ERROR_DATA_MAX ? `${text.slice(0, ERROR_DATA_MAX - 1)}…` : text;
  } catch {
    return '[error data not serializable]';
  }
}

/**
 * Run a tool handler, converting thrown errors into an isError result instead
 * of a transport-level failure. Convex/Stripe throw ConvexError/StripeError with
 * useful messages that the MCP client should see verbatim.
 *
 * If `audit` is provided, the invocation is logged to mcpAuditLog BEFORE the
 * handler runs, and the write is blocking: when the audit row cannot be
 * persisted (missing deploy key, missing request context, or a failed insert)
 * the operation is aborted, so an audited operation can never execute without
 * a trace (the same guarantee the b2b tools get transactionally inside Convex).
 * A failed handler flips the row to isError best-effort afterwards. Use audit
 * for destructive operations and sensitive reads/exports.
 */
export async function runTool(
  fn: () => Promise<CallToolResult>,
  audit?: { tool: string; args: string },
): Promise<CallToolResult> {
  let auditId: Id<'mcpAuditLog'> | null = null;
  if (audit) {
    const ctx = getRequestContext();
    if (!ctx || !process.env.CONVEX_DEPLOY_KEY) {
      return errorResult('Error: audit context unavailable; audited operation aborted.');
    }
    try {
      auditId = await callInternalMutation(internal.mcpAudit.record, {
        tool: audit.tool,
        role: ctx.role,
        userId: ctx.userId ? (ctx.userId as Id<'users'>) : undefined,
        argsSummary: audit.args.slice(0, 500),
        isError: false,
      });
    } catch {
      return errorResult('Error: audit log write failed; audited operation aborted.');
    }
  }
  let result: CallToolResult;
  try {
    result = await fn();
  } catch (err) {
    // An AI refusal arrives as a bare code; MCP clients get the code and its (English) reason.
    const refusal = aiRefusalCode(err);
    const base = refusal
      ? `${refusal}: ${aiRefusalMessage(refusal, 'en')}`
      : err instanceof Error
        ? err.message
        : safeString(err);
    // A coded ConvexError keeps its data (code, ids, markedAt) apart from the message, which
    // production redacts: show it, unless it is a bare refusal code already in the message.
    // Duck typed: a ConvexError from another copy of the convex package fails `instanceof`.
    const data =
      !refusal && typeof err === 'object' && err !== null && 'data' in err
        ? (err as { data: unknown }).data
        : undefined;
    const message = typeof data === 'object' && data !== null ? `${base} ${errorDataText(data)}` : base;
    result = errorResult(`Error: ${message}`);
  }
  if (auditId && result.isError === true) {
    // Best-effort outcome marker: the pre-written invocation trace already exists.
    await callInternalMutation(internal.mcpAudit.markError, { auditId }).catch(() => {});
  }
  return result;
}

/**
 * Audit an operation without implying that it mutates state. This is used for
 * sensitive reads such as exporting user progress.
 */
export function runAudited(
  toolName: string,
  args: unknown,
  fn: () => Promise<CallToolResult>,
): Promise<CallToolResult> {
  return runTool(fn, { tool: toolName, args: typeof args === 'string' ? args : JSON.stringify(args) });
}

/** The audited path under the name the write tools use. */
export const runDestructive = runAudited;

/**
 * Register a read-only, no-argument tool that proxies a Convex query taking no
 * args, returning its result as JSON. Collapses the identical boilerplate the
 * stats/content tools would otherwise repeat per tool.
 *
 * Set `audit` for reads whose rows carry people's emails, names or contact
 * details; the read then goes through runAudited under the tool's name.
 */
export function registerQueryTool(
  server: McpServer,
  name: string,
  config: { title: string; description: string },
  queryRef: FunctionReference<'query', 'public', Record<string, never>>,
  options: {
    // Which impersonating client to query through. Defaults to the fixed admin
    // client; the user MCP passes a getter for its per-request user client.
    getClient?: () => ConvexHttpClient;
    audit?: boolean;
  } = {},
): void {
  const { getClient = getConvexAdminClient, audit = false } = options;
  const read = async () => jsonResult(await getClient().query(queryRef, {}));
  server.registerTool(name, { ...config, annotations: { readOnlyHint: true } }, () =>
    audit ? runAudited(name, {}, read) : runTool(read),
  );
}
