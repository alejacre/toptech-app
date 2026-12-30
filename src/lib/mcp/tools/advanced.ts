import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { getStripeClient } from '../stripe-client';
import { jsonResult, runAudited, runTool, runDestructive } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';

/**
 * Level-2 tools: unified user search, Stripe disputes + failed charges, AI job
 * inspection, MCP audit log, and PostHog trends (env-gated).
 */
export function registerAdvancedTools(server: McpServer): void {
  // --- users_find (unified lookup) ---
  server.registerTool(
    'users_find',
    {
      title: 'Find a user',
      description:
        'Unified search: find users by email (substring), name, or Stripe customer id (cus_...). Returns up to 10 matches with basic profile + flags.',
      inputSchema: {
        query: z.string().describe('Email (partial), name, or Stripe customer id.'),
        limit: z.number().int().positive().max(50).optional().describe('Max results (default 10).'),
      },
      annotations: { readOnlyHint: true },
    },
    // Audited PII read; the row never keeps the searched email, name or customer id.
    ({ query, limit }) =>
      runAudited('users_find', { hasQuery: true, limit }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.query(api.mcpAdmin.findUser, { query, limit }));
      }),
  );

  // --- users_set_mcp_role ---
  server.registerTool(
    'users_set_mcp_role',
    {
      title: 'Set user MCP role',
      description:
        'Grant or revoke a non-admin MCP role (marketing/support/finance) for a user by email. Pass null to remove access. Admins already have full access via isAdmin.',
      inputSchema: {
        email: z.string().describe('User email.'),
        role: z
          .union([z.enum(['marketing', 'support', 'finance']), z.null()])
          .describe('Role to set, or null to revoke.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ email, role }) =>
      runDestructive('users_set_mcp_role', { email, role }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.mutation(api.users.setMcpRole, { email, role }));
      }),
  );

  // --- Stripe: disputes ---
  server.registerTool(
    'stripe_list_disputes',
    {
      title: 'List Stripe disputes',
      description: 'Recent payment disputes (chargebacks). Shows status, reason, amount.',
      inputSchema: {
        limit: z.number().int().positive().max(100).optional().describe('Max results (default 10).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ limit }) =>
      runTool(async () => {
        const stripe = getStripeClient();
        const res = await stripe.disputes.list({ limit: limit ?? 10 });
        return jsonResult(res.data);
      }),
  );

  // --- Stripe: failed charges ---
  server.registerTool(
    'stripe_list_failed_charges',
    {
      title: 'List failed charges',
      description: 'Recent charges that failed (status != succeeded). Shows customer, amount, failure message.',
      inputSchema: {
        limit: z.number().int().positive().max(100).optional().describe('Max results (default 10).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ limit }) =>
      runTool(async () => {
        const stripe = getStripeClient();
        // Stripe doesn't have a status filter on list; fetch recent and filter.
        const res = await stripe.charges.list({ limit: Math.min((limit ?? 10) * 3, 100) });
        const failed = res.data.filter((c) => c.status !== 'succeeded').slice(0, limit ?? 10);
        return jsonResult(failed);
      }),
  );

  // --- AI Jobs (stuck/failed inspection) ---
  server.registerTool(
    'jobs_list',
    {
      title: 'List AI jobs',
      description: 'List recent AI background jobs. Filter by status to find stuck (processing) or failed jobs.',
      inputSchema: {
        status: z.enum(['pending', 'processing', 'completed', 'failed']).optional().describe('Filter by job status.'),
        limit: z.number().int().positive().max(100).optional().describe('Max results (default 20).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ status, limit }) =>
      runTool(async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.query(api.mcpAdmin.listAiJobs, { status, limit }));
      }),
  );

  // --- MCP audit log ---
  server.registerTool(
    'audit_list',
    {
      title: 'MCP audit log',
      description: 'View recent destructive MCP tool invocations: who ran what, when, with what args. Admin only.',
      inputSchema: {
        tool: z.string().optional().describe('Filter by tool name.'),
        limit: z.number().int().positive().max(200).optional().describe('Max results (default 50).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ tool, limit }) =>
      runTool(async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.query(api.mcpAudit.list, { tool, limit }));
      }),
  );

  // --- PostHog trends (env-gated) ---
  server.registerTool(
    'posthog_trends',
    {
      title: 'PostHog event trends',
      description:
        'Query PostHog for event counts over recent days. Requires POSTHOG_PERSONAL_API_KEY in env. Returns daily breakdown for the given event.',
      inputSchema: {
        event: z.string().describe('PostHog event name (e.g. $pageview, cv_roast_completed).'),
        days: z.number().int().positive().max(90).optional().describe('Lookback days (default 7).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ event, days }) =>
      runTool(async () => {
        const apiKey = process.env.POSTHOG_PERSONAL_API_KEY;
        const projectId = process.env.POSTHOG_PROJECT_ID;
        const host = process.env.NEXT_PUBLIC_POSTHOG_HOST ?? 'https://us.i.posthog.com';
        if (!apiKey || !projectId) {
          return jsonResult({
            error: 'PostHog not configured (POSTHOG_PERSONAL_API_KEY / POSTHOG_PROJECT_ID not set)',
          });
        }
        const lookback = days ?? 7;
        const dateFrom = new Date(Date.now() - lookback * 86400000).toISOString().slice(0, 10);
        const res = await fetch(
          `${host}/api/projects/${projectId}/insights/trend/?events=[{"id":"${encodeURIComponent(event)}"}]&date_from=${dateFrom}`,
          {
            headers: { Authorization: `Bearer ${apiKey}` },
          },
        );
        if (!res.ok) {
          return jsonResult({ error: `PostHog API ${res.status}: ${(await res.text()).slice(0, 200)}` });
        }
        return jsonResult(await res.json());
      }),
  );
}
