import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { getStripeClient } from '@/lib/billing/stripe';
import { cancelSubscriptionWithRefund } from '@/lib/billing/cancel-with-refund';
import { madridEndOfDay } from '../../../../convex/lib/withdrawal';
import { jsonResult, runAudited, runDestructive } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';
import { buildStudentProgressCsv } from '@/lib/admin/student-progress-csv';
import { PAID_PLAN_CODES } from '@/lib/constants/plans';
import { FEATURE_LIMIT_FIELDS, type FeatureLimitField } from '@/lib/constants/plan-limits';

const optionalLimit = z
  .union([z.number().int().nonnegative(), z.null()])
  .optional()
  .describe('Set a numeric per-feature limit, null to reset to the plan default, or omit to leave unchanged.');
const limitFields = Object.fromEntries(
  Object.values(FEATURE_LIMIT_FIELDS).map((field) => [field, optionalLimit]),
) as Record<FeatureLimitField, typeof optionalLimit>;

/** Users one admin page query returns (the server's ADMIN_USERS_PAGE_MAX). */
const USERS_LIST_PAGE = 50;
// Each page is one sequential Convex query and the MCP route has 60 s in all
// (src/app/api/[transport]/route.ts), so one call reads at most 20 pages, or
// 10 when it reads every row for a search (users_search covers prefixes at once).
/** Most users one `users_list` call lists without a search. */
const USERS_LIST_MAX_SCAN = 1000;
/** Most users one `users_list` call scans for a search. */
const USERS_LIST_SEARCH_MAX_SCAN = 500;

function listUsersPage(client: ReturnType<typeof getConvexAdminClient>, cursor: string | null, numItems: number) {
  return client.query(api.admin.getUsersWithCredits, { paginationOpts: { numItems, cursor } });
}

/**
 * `notice_at` as an instant. A bare date means "some time that day" in Madrid:
 * its end, so a same-day purchase is not after it (Convex clamps a future
 * instant to its own clock). NaN when it cannot be read.
 */
function parseNoticeAt(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return Date.parse(value);
  try {
    return madridEndOfDay(value);
  } catch {
    return Number.NaN;
  }
}

/**
 * User management + billing-provisioning tools. All proxy admin Convex functions
 * (requireAdmin enforced server-side). The write tools carry destructiveHint so
 * MCP clients can prompt before invoking.
 */
export function registerUserTools(server: McpServer): void {
  server.registerTool(
    'users_list',
    {
      title: 'List users with credits',
      description:
        'List users (newest first) with plan, per-feature credit usage/limits, block status, whitelist/admin/tester flags, and newsletter status. The admin query pages through users 50 at a time from `cursor` (the start when omitted). Without `search` one call lists up to `limit` users (at most 1000). With `search` (email substring, matched here) one call checks at most 500 users, so to find an account by the start of its email use users_search, which covers every user at once. `nextCursor` continues after the scanned users (null once every user was scanned); `totalMatched` counts matches among the scanned users only.',
      inputSchema: {
        search: z.string().optional().describe('Case-insensitive substring to match against email.'),
        limit: z
          .number()
          .int()
          .positive()
          .max(USERS_LIST_MAX_SCAN)
          .optional()
          .describe('Max users to return after filtering (default 50 to keep the payload small).'),
        cursor: z.string().optional().describe('`nextCursor` from a previous call, to continue with older users.'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ search, limit, cursor }) =>
      runAudited(
        'users_list',
        { hasSearch: Boolean(search), limit: limit ?? 50, hasCursor: Boolean(cursor) },
        async () => {
          const client = getConvexAdminClient();
          const cap = limit ?? 50;
          const needle = search?.toLowerCase();
          const budget = needle ? USERS_LIST_SEARCH_MAX_SCAN : USERS_LIST_MAX_SCAN;
          const matched: Awaited<ReturnType<typeof listUsersPage>>['page'] = [];
          let next: string | null = cursor ?? null;
          let scanned = 0;
          let isDone = false;
          for (let pages = 0; scanned < budget && pages < budget / USERS_LIST_PAGE; pages++) {
            // Without a search every row is listed, so ask only for what fills the cap and the cursor loses none.
            const numItems = needle ? USERS_LIST_PAGE : Math.min(USERS_LIST_PAGE, cap - matched.length);
            const result = await listUsersPage(client, next, numItems);
            scanned += result.page.length;
            matched.push(...(needle ? result.page.filter((u) => u.email.toLowerCase().includes(needle)) : result.page));
            next = result.continueCursor;
            if (result.isDone) {
              isDone = true;
              break;
            }
            if (!needle && matched.length >= cap) break;
          }
          const page = matched.slice(0, cap);
          return jsonResult({
            count: page.length,
            totalMatched: matched.length,
            truncated: matched.length > cap || !isDone,
            scannedUsers: scanned,
            nextCursor: isDone ? null : next,
            users: page,
          });
        },
      ),
  );

  server.registerTool(
    'users_search',
    {
      title: 'Search users by email',
      description:
        'Find users across the whole user base whose email starts with `search` (case-insensitive), as the admin users search does: up to 50 rows in email order, in the users_list row shape. `hasMore` is true when more users match; type more of the address to narrow it. For a match anywhere in the email, use users_list with search.',
      inputSchema: {
        search: z.string().trim().min(1).max(254).describe('Start of the email, e.g. "ana." or "ana@example".'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ search }) =>
      runAudited('users_search', {}, async () => {
        const client = getConvexAdminClient();
        const { users, hasMore } = await client.query(api.admin.searchUsersWithCredits, { search });
        return jsonResult({ count: users.length, hasMore, users });
      }),
  );

  server.registerTool(
    'users_list_admins',
    {
      title: 'List admin users',
      description: 'List current admin recipients with only operational identity and MCP-role fields.',
      annotations: { readOnlyHint: true },
    },
    () =>
      runAudited('users_list_admins', {}, async () => {
        const client = getConvexAdminClient();
        const admins = await client.query(api.users.getAdmins, {});
        return jsonResult(
          admins.map((user) => ({
            id: user._id,
            email: user.email ?? null,
            name: user.name ?? null,
            createdAt: user.createdAt ?? null,
            mcpRole: user.mcpRole ?? null,
          })),
        );
      }),
  );

  server.registerTool(
    'users_progress_report',
    {
      title: 'Export student progress',
      description:
        'Build the bounded progress report used by the admin UI for 1-25 selected users. Returns structured JSON, CSV, or both without exposing source CV or application content.',
      inputSchema: {
        userIds: z.array(z.string()).min(1).max(25).describe('Convex users._id values.'),
        format: z.enum(['json', 'csv', 'both']).optional().describe('Output format (default both).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ userIds, format }) =>
      runAudited('users_progress_report', { userCount: userIds.length, format: format ?? 'both' }, async () => {
        const client = getConvexAdminClient();
        const report = await client.action(api.admin.getStudentProgressReport, {
          userIds: userIds as Id<'users'>[],
        });
        const outputFormat = format ?? 'both';
        const csv = outputFormat === 'json' ? undefined : buildStudentProgressCsv(report.rows);

        if (outputFormat === 'csv') {
          return jsonResult({
            requestedCount: report.requestedCount,
            foundCount: report.foundCount,
            missingCount: report.missingCount,
            csv,
          });
        }
        if (outputFormat === 'json') return jsonResult(report);
        return jsonResult({ report, csv });
      }),
  );

  server.registerTool(
    'users_billing_diagnostics',
    {
      title: 'User billing diagnostics',
      description:
        'Full billing state for one user (by email or userId): user row, Stripe customers, subscriptions, admin limit overrides, and recent matching billing events.',
      inputSchema: {
        email: z.string().optional().describe('User email (provide this or userId).'),
        userId: z.string().optional().describe('Convex users._id (provide this or email).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ email, userId }) =>
      runAudited('users_billing_diagnostics', { lookup: userId ? 'userId' : 'email' }, async () => {
        if (!email && !userId) throw new Error('Provide email or userId');
        const client = getConvexAdminClient();
        const args = userId ? { userId: userId as Id<'users'> } : { email };
        return jsonResult(await client.query(api.admin.getUserBillingDiagnostics, args));
      }),
  );

  server.registerTool(
    'users_set_blocked',
    {
      title: 'Block or unblock a user',
      description: 'Set a user block flag. When blocking, an optional reason is stored.',
      inputSchema: {
        userId: z.string().describe('Convex users._id.'),
        isBlocked: z.boolean().describe('true to block, false to unblock.'),
        reason: z.string().optional().describe('Reason stored when blocking.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ userId, isBlocked, reason }) =>
      runDestructive('users_set_blocked', { userId, isBlocked, reason }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(
          await client.mutation(api.admin.setUserBlocked, {
            userId: userId as Id<'users'>,
            isBlocked,
            reason,
          }),
        );
      }),
  );

  server.registerTool(
    'users_update_limits',
    {
      title: 'Update per-feature limits',
      description:
        "Override a user's per-feature limits, one field per feature. Pass a number to set, null to reset to plan default, omit to leave unchanged. Admin, active tester and allowlisted accounts have no limit, so their overrides do not apply.",
      inputSchema: {
        userId: z.string().describe('Convex users._id.'),
        ...limitFields,
      },
      annotations: { destructiveHint: true },
    },
    (args) =>
      runDestructive('users_update_limits', args, async () => {
        const { userId, ...limits } = args;
        const client = getConvexAdminClient();
        return jsonResult(
          await client.mutation(api.admin.updateUserLimits, {
            userId: userId as Id<'users'>,
            ...limits,
          }),
        );
      }),
  );

  server.registerTool(
    'users_set_admin',
    {
      title: 'Set admin flag',
      description: 'Grant or revoke admin (full elite entitlements) for a user by email. Creates the user if absent.',
      inputSchema: {
        email: z.string().describe('User email.'),
        isAdmin: z.boolean().describe('true to grant admin, false to revoke.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ email, isAdmin }) =>
      runDestructive('users_set_admin', { email, isAdmin }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.mutation(api.users.setAdmin, { email, isAdmin }));
      }),
  );

  server.registerTool(
    'users_set_tester',
    {
      title: 'Set tester flag',
      description:
        'Grant or revoke tester status (30-day premium entitlements, no admin powers) for a user by email. Creates the user if absent.',
      inputSchema: {
        email: z.string().describe('User email.'),
        isTester: z.boolean().describe('true to grant tester, false to revoke.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ email, isTester }) =>
      runDestructive('users_set_tester', { email, isTester }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.mutation(api.users.setTester, { email, isTester }));
      }),
  );

  server.registerTool(
    'users_whitelist_email',
    {
      title: 'Whitelist an email',
      description:
        'Add an email to the whitelist (bypasses rate limits and grants elite-equivalent limits). Idempotent.',
      inputSchema: {
        email: z.string().describe('Email to whitelist.'),
        note: z.string().optional().describe('Optional note stored with the entry.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ email, note }) =>
      runDestructive('users_whitelist_email', { email, note }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.mutation(api.whitelist.add, { email, note }));
      }),
  );

  server.registerTool(
    'billing_provision_subscription',
    {
      title: 'Provision a subscription',
      description:
        'Manually provision an active subscription for a user (e.g. after an off-Stripe payment). Upserts the Stripe customer link and inserts an active billingSubscriptions row.',
      inputSchema: {
        userId: z.string().describe('Convex users._id.'),
        stripeCustomerId: z.string().describe('Stripe customer id (cus_...).'),
        planCode: z.enum(PAID_PLAN_CODES).describe('Paid plan code to grant.'),
        stripeSubscriptionId: z.string().optional().describe('Stripe subscription id (sub_...), if any.'),
        stripeCheckoutSessionId: z.string().optional().describe('Stripe checkout session id (cs_...), if any.'),
        currentPeriodStart: z.number().optional().describe('Unix ms period start.'),
        currentPeriodEnd: z.number().optional().describe('Unix ms period end.'),
      },
      annotations: { destructiveHint: true },
    },
    (args) =>
      runDestructive('billing_provision_subscription', args, async () => {
        const { userId, ...rest } = args;
        const client = getConvexAdminClient();
        return jsonResult(
          await client.mutation(api.admin.adminProvisionSubscription, {
            userId: userId as Id<'users'>,
            ...rest,
          }),
        );
      }),
  );

  server.registerTool(
    'billing_cancel_with_refund',
    {
      title: 'Refund a withdrawal (desistimiento)',
      description:
        'Withdrawal refund (TRLGDCU arts. 102-108): refund the payment in Stripe (in full, or amount_cents: the price minus 120 € per session held), cancel the Stripe subscription so it never renews, revoke the plan in Convex (also after a partial refund) and mark the withdrawal request refunded. The notice must fall inside the 14 days from purchase (not before it) and the refund within 14 days of the notice: the in-app request date, else notice_at for a withdrawal sent by email (else now). A purchase is refunded once. Fails otherwise.',
      inputSchema: {
        subscriptionId: z.string().describe('Convex billingSubscriptions._id.'),
        amount_cents: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Refund only this much, in cents (0 refunds nothing). Omit for a full refund.'),
        notice_at: z
          .string()
          .optional()
          .describe('When an email withdrawal arrived, as an ISO date or date-time. Ignored if the app has a request.'),
        note: z.string().max(500).optional().describe('Note stored on the withdrawal request.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ subscriptionId, amount_cents, notice_at, note }) =>
      runDestructive('billing_cancel_with_refund', { subscriptionId, amount_cents, notice_at }, async () => {
        const noticeAt = notice_at === undefined ? undefined : parseNoticeAt(notice_at);
        if (noticeAt !== undefined && Number.isNaN(noticeAt)) {
          throw new Error('notice_at must be an ISO date (YYYY-MM-DD) or date-time.');
        }
        return jsonResult(
          await cancelSubscriptionWithRefund(
            getConvexAdminClient(),
            getStripeClient(),
            subscriptionId as Id<'billingSubscriptions'>,
            {
              ...(amount_cents !== undefined && { amountCents: amount_cents }),
              ...(noticeAt !== undefined && { noticeAt }),
              ...(note && { note }),
            },
          ),
        );
      }),
  );

  server.registerTool(
    'withdrawals_list_for_user',
    {
      title: "List a user's withdrawals (desistimientos)",
      description:
        "The account's withdrawal requests (newest first: status received | refunded | rejected, source, note, " +
        'refund amount, acknowledgement email status, renewalStopFailed) and, per live Pro, Elite or Follow-up ' +
        'purchase, the suggested refund (price minus 120 € per session held, counted at the notice or now), the ' +
        'held session dates, the withdrawal deadline, refundBy and whether a refund is still allowed. Refund with ' +
        'billing_cancel_with_refund (subscriptionId from quotes); turn a request down with withdrawals_reject.',
      inputSchema: { userId: z.string().describe('Convex users._id (from users_find or users_list).') },
      annotations: { readOnlyHint: true },
    },
    ({ userId }) =>
      runAudited('withdrawals_list_for_user', { userId }, async () =>
        jsonResult(
          await getConvexAdminClient().query(api.withdrawals.adminListForUser, { userId: userId as Id<'users'> }),
        ),
      ),
  );

  server.registerTool(
    'withdrawals_reject',
    {
      title: 'Reject a withdrawal request',
      description:
        'Turn down a pending (received) withdrawal request, e.g. a duplicate or a notice for another purchase, with ' +
        'an optional note. Nothing is refunded and the plan is not revoked. A renewing plan (Follow-up) had its Stripe ' +
        'renewal stopped when the request came in (unless renewalStopFailed); rejecting does not turn it back on, ' +
        'so check it with stripe_get_subscription and restore it in Stripe if needed. Fails when the request is no ' +
        'longer received.',
      inputSchema: {
        requestId: z.string().describe('Convex withdrawalRequests._id (from withdrawals_list_for_user).'),
        note: z.string().max(500).optional().describe('Why it was turned down; stored on the request.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ requestId, note }) =>
      // The note is free text about a customer: the audit row records only that one was given.
      runDestructive('withdrawals_reject', { requestId, hasNote: Boolean(note?.trim()) }, async () => {
        await getConvexAdminClient().mutation(api.withdrawals.adminReject, {
          requestId: requestId as Id<'withdrawalRequests'>,
          ...(note?.trim() && { note }),
        });
        return jsonResult({ success: true, requestId, status: 'rejected' });
      }),
  );
}
