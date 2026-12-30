import { z } from 'zod';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import type { ConvexHttpClient } from 'convex/browser';
import type { FunctionReturnType } from 'convex/server';
import { errorResult, jsonResult, runAudited, runDestructive, runTool } from '../tool-helpers';
import { getRequestContext } from '../request-context';
import { checkUserRouteBudget } from '@/lib/api/with-rate-limit';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';
import { FEEDBACK_LIMITS } from '@/lib/constants/validation';
import { ORGANIZATION_PROGRESS_SCOPES } from '@/lib/constants/organization-progress';

/**
 * Progress, feedback and privacy over the user MCP: the Profile pages
 * (progress, privacy, account), the dashboard milestones, the
 * resources catalogue and the feedback widget, each through the Convex
 * function the web calls, so plan, ownership and consent rules apply
 * unchanged. Nothing here is a staff action.
 *
 * Out of scope by design, web only (`get_account_links` returns the pages):
 * account deletion (cancels Stripe first, typed confirmation), checkout and
 * the billing portal (Stripe redirects), the email-gated resource download
 * and the newsletter (double opt-in by email; unsubscribe by the email link).
 */

export interface CoachingPrivacyToolDeps {
  userClient: () => ConvexHttpClient;
}

const locale = z.enum(['es', 'en', 'fr', 'it']).default('es');
const appBase = () => (process.env.NEXT_PUBLIC_APP_URL ?? 'https://toptech.es').replace(/\/$/, '');
const appUrl = (lang: string, path: string) => `${appBase()}/${lang}${path}`;

/** Build-time flag of the Profile grant controls; the Convex kill switch still decides. */
const grantsEnabled = () => process.env.NEXT_PUBLIC_ORGANIZATION_PROGRESS_ENABLED === 'true';

/** Same bound as /api/account/export. */
const EXPORT_MAX_PAGES = 2000;
const PRIVACY_MAX_PAGES = 100;
const PRIVACY_PAGE_SIZE = 100;

/**
 * The web route's hourly budget for the same action. Signed-in web requests to
 * the route count in this same per-user bucket (checkUserRouteBudget), so web
 * and MCP together get the budget once, as with the onboarding and extraction tools.
 */
async function overRouteBudget(route: '/api/feedback' | '/api/account/export'): Promise<boolean> {
  const userId = getRequestContext()?.userId;
  if (!userId) throw new Error('No authenticated user in request context');
  return (await checkUserRouteBudget(userId, route)) !== null;
}
const OVER_BUDGET = 'Too many requests in the last hour. Try again later.';

const PERSONAL_MILESTONE_KEYS = ['cv_updated', 'linkedin_updated'] as const;

type ExportPage = FunctionReturnType<typeof api.accountData.exportPage>;
type Page<T> = { page: T[]; isDone: boolean; continueCursor: string };

async function collectPages<T>(load: (cursor: string | null) => Promise<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | null = null;
  for (let index = 0; index < PRIVACY_MAX_PAGES; index += 1) {
    const page = await load(cursor);
    rows.push(...page.page);
    if (page.isDone) return rows;
    cursor = page.continueCursor;
  }
  throw new Error('Privacy record is too long to export here; use the Profile privacy page.');
}

function jsonFile(uri: string, summary: unknown, data: unknown): CallToolResult {
  return {
    content: [
      { type: 'text', text: JSON.stringify(summary, null, 2) },
      {
        type: 'resource',
        resource: {
          uri,
          mimeType: 'application/json',
          blob: Buffer.from(JSON.stringify(data, null, 2), 'utf8').toString('base64'),
        },
      },
    ],
  };
}

/** `template:<id>` or `personal:<key>`, the ids get_my_milestones returns. */
function milestoneTarget(
  id: string,
): { templateId: Id<'milestoneTemplates'> } | { key: 'cv_updated' | 'linkedin_updated' } | null {
  const [kind, value] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
  if (kind === 'template' && value) return { templateId: value as Id<'milestoneTemplates'> };
  if (kind === 'personal') {
    const key = PERSONAL_MILESTONE_KEYS.find((candidate) => candidate === value);
    if (key) return { key };
  }
  return null;
}

export function registerCoachingPrivacyTools(server: McpServer, deps: CoachingPrivacyToolDeps): void {
  registerCoachingTools(server, deps);
  registerFeedbackTool(server, deps);
  registerPrivacyTools(server, deps);
}

function registerCoachingTools(server: McpServer, { userClient }: CoachingPrivacyToolDeps): void {
  server.registerTool(
    'list_my_badges',
    {
      title: 'My badges',
      description: 'Free. The badges the user has unlocked (badgeId and when), newest first, as on Profile > Progress.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      runTool(async () => {
        const rows = await userClient().query(api.achievements.getUserBadges, {});
        return jsonResult({ badges: rows.map(({ badgeId, unlockedAt }) => ({ badgeId, unlockedAt })) });
      }),
  );

  server.registerTool(
    'get_my_milestones',
    {
      title: 'My milestones',
      description:
        "Free. The user's career milestones: the personal ones (CV, LinkedIn) and those set by their program, each with id, status (locked, available, in_progress, completed, waived), whether it is required and its due date, plus totals. Update one with update_my_milestone.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => runTool(async () => jsonResult(await userClient().query(api.milestones.getMyProgress, {}))),
  );

  server.registerTool(
    'update_my_milestone',
    {
      title: 'Start or complete a milestone',
      description:
        'Free. Marks one of the user’s milestones (id from get_my_milestones) as in_progress or completed, as the dashboard buttons do. Only after the user said so. Locked or waived program milestones stay under the program’s control and are refused.',
      inputSchema: {
        id: z.string().min(1).max(100),
        status: z.enum(['in_progress', 'completed']),
      },
    },
    ({ id, status }) =>
      runTool(async () => {
        const target = milestoneTarget(id);
        if (!target) return errorResult('Unknown milestone id: use an id from get_my_milestones.');
        const instanceId = await userClient().mutation(api.milestones.updateMine, { ...target, status });
        return jsonResult({ id, status, instanceId });
      }),
  );

  server.registerTool(
    'list_resources',
    {
      title: 'Career resources',
      description:
        'Free. The public TOPTECH resources (guides, templates) with title, description and category. Each url opens its page in the app, where the user gets the file by email.',
      inputSchema: { locale },
      annotations: { readOnlyHint: true },
    },
    (input) =>
      runTool(async () => {
        const resources = await userClient().query(api.resourceFiles.list, {});
        return jsonResult({
          resources: resources.map((resource) => ({
            ...resource,
            url: appUrl(input.locale, `/resources/${encodeURIComponent(resource.slug)}`),
          })),
        });
      }),
  );
}

function registerFeedbackTool(server: McpServer, { userClient }: CoachingPrivacyToolDeps): void {
  server.registerTool(
    'submit_feedback',
    {
      title: 'Send feedback to TOPTECH',
      description:
        'Free. Sends the user’s own feedback about TOPTECH (10 to 2000 characters, in their words) to the team, like the feedback box in the app. Optional feature it is about and an email if they want a reply. Only send what the user asked to send.',
      inputSchema: {
        message: z.string().trim().min(10).max(FEEDBACK_LIMITS.message),
        feature: z.enum(['cvRoast', 'salaryRadar', 'brandBoost', 'resumeBuilder', 'general']).optional(),
        email: z.string().trim().email().max(254).optional(),
      },
    },
    ({ message, feature, email }) =>
      runTool(async () => {
        if (await overRouteBudget('/api/feedback')) return errorResult(OVER_BUDGET);
        // The web widget's path: /api/feedback calls this bridge-gated mutation server-side.
        const result = await userClient().mutation(api.feedback.submit, {
          bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
          message: message.trim(),
          ...(feature && { feature }),
          pageUrl: 'mcp',
          ...(email && { email }),
        });
        return jsonResult(result);
      }),
  );
}

function registerPrivacyTools(server: McpServer, { userClient }: CoachingPrivacyToolDeps): void {
  server.registerTool(
    'export_my_data',
    {
      title: 'Export my data',
      description:
        'Free. The user’s data export (GDPR access and portability): every row tied to their account, by table, as a JSON file, plus the list of stored files. The files themselves (CVs, recordings) come only in the ZIP of the app’s Profile > Account page (zipUrl). Audited.',
      inputSchema: { locale },
      // Not read-only on purpose: it hands the person a file, so the assistant
      // offers it as a button instead of running it on its own.
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    (input) =>
      runAudited('export_my_data', {}, async () => {
        if (await overRouteBudget('/api/account/export')) return errorResult(OVER_BUDGET);
        const client = userClient();
        const tables: Record<string, unknown[]> = {};
        const files: Array<{ table: string; storageId: string; contentType?: string }> = [];
        let position: ExportPage['next'] = null;
        for (let page = 0; page < EXPORT_MAX_PAGES; page += 1) {
          const result: ExportPage = await client.query(api.accountData.exportPage, position ? { position } : {});
          if (result.table) (tables[result.table] ??= []).push(...result.rows);
          // Storage links are capability URLs: they stay out of the export.
          files.push(...result.files.map(({ table, storageId, contentType }) => ({ table, storageId, contentType })));
          position = result.next;
          if (!position) break;
        }
        if (position) return errorResult('ACCOUNT_EXPORT_TOO_LARGE: download the export from the Profile page.');

        const generatedAt = new Date().toISOString();
        const zipUrl = appUrl(input.locale, '/profile/account');
        const rows = Object.fromEntries(Object.entries(tables).map(([table, list]) => [table, list.length]));
        return jsonFile(
          `toptech://account-export/toptech-data-${generatedAt.slice(0, 10)}.json`,
          { generatedAt, rows, files: files.length, zipUrl },
          { generatedAt, tables, files },
        );
      }),
  );

  server.registerTool(
    'get_my_organization_sharing',
    {
      title: 'My progress sharing with organizations',
      description:
        "Free. The organizations (schools, programs) the user belongs to and what aggregated progress they share with each: consent status, scopes, policy version, whether they can grant, and if a new policy needs fresh consent. Nothing is shared unless the user granted it. includeHistory adds the full privacy record: consents, consent events and every institutional read of the user's progress.",
      inputSchema: { includeHistory: z.boolean().default(false) },
      annotations: { readOnlyHint: true },
    },
    ({ includeHistory }) =>
      runTool(async () => {
        const client = userClient();
        const [organizations, metadata] = await Promise.all([
          client.query(api.organizationProgress.listMine, {}),
          client.query(api.organizationProgress.getMyPrivacyExportMetadata, {}),
        ]);
        const base = {
          ...metadata,
          grantsEnabled: grantsEnabled(),
          scopes: ORGANIZATION_PROGRESS_SCOPES,
          organizations,
        };
        if (!includeHistory) return jsonResult(base);
        const paginationOpts = (cursor: string | null) => ({ paginationOpts: { cursor, numItems: PRIVACY_PAGE_SIZE } });
        const [consents, consentEvents, institutionalReadAudit] = await Promise.all([
          collectPages((cursor) => client.query(api.organizationProgress.listMyConsentsPage, paginationOpts(cursor))),
          collectPages((cursor) =>
            client.query(api.organizationProgress.listMyConsentEventsPage, paginationOpts(cursor)),
          ),
          collectPages((cursor) => client.query(api.organizationProgress.listMyReadAuditPage, paginationOpts(cursor))),
        ]);
        return jsonResult({ ...base, consents, consentEvents, institutionalReadAudit });
      }),
  );

  server.registerTool(
    'grant_organization_progress_sharing',
    {
      title: 'Share my progress with an organization',
      description:
        'Free. Lets ONE organization the user studies with see the chosen aggregated progress scopes (journey_progress, tool_activity, application_progress, milestone_progress; never CV text, salaries, notes or scores). Replaces the scopes shared before. It is the user’s consent: explain what each scope shares, and only call it with userConfirmed after they said yes to this organization and these scopes. Revoke any time with revoke_organization_progress_sharing.',
      inputSchema: {
        organizationId: z.string().min(1).max(64),
        scopes: z.array(z.enum(ORGANIZATION_PROGRESS_SCOPES)).min(1).max(ORGANIZATION_PROGRESS_SCOPES.length),
        userConfirmed: z.literal(true),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    ({ organizationId, scopes }) =>
      runDestructive('grant_organization_progress_sharing', { organizationId, scopes }, async () => {
        if (!grantsEnabled()) return errorResult('Sharing progress with organizations is not available yet.');
        const result = await userClient().mutation(api.organizationProgress.grant, {
          organizationId: organizationId as Id<'organizations'>,
          scopes,
        });
        return jsonResult({ organizationId, ...result });
      }),
  );

  server.registerTool(
    'revoke_organization_progress_sharing',
    {
      title: 'Stop sharing my progress',
      description:
        'Free. Stops sharing the user’s progress with one organization (organizationId) or with every organization (allOrganizations: true); give exactly one. Takes effect at once and is recorded in their privacy history. Only call it with userConfirmed after the user said so.',
      inputSchema: {
        organizationId: z.string().min(1).max(64).optional(),
        allOrganizations: z.boolean().optional(),
        userConfirmed: z.literal(true),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    ({ organizationId, allOrganizations }) =>
      runDestructive('revoke_organization_progress_sharing', { organizationId, allOrganizations }, async () => {
        if (Boolean(organizationId) === Boolean(allOrganizations)) {
          return errorResult('Give either organizationId or allOrganizations: true.');
        }
        const client = userClient();
        const result = organizationId
          ? await client.mutation(api.organizationProgress.revoke, {
              organizationId: organizationId as Id<'organizations'>,
            })
          : await client.mutation(api.organizationProgress.revokeAll, {});
        return jsonResult({ organizationId: organizationId ?? null, allOrganizations: !organizationId, ...result });
      }),
  );

  server.registerTool(
    'get_account_links',
    {
      title: 'Account, plan and billing pages',
      description:
        'Free. Links to the app pages for what only the web does: delete the account, buy or change a plan (checkout), manage billing and invoices (billing portal), download the full data ZIP and privacy. Changes nothing; give the user the link.',
      inputSchema: { locale },
      annotations: { readOnlyHint: true },
    },
    (input) =>
      runTool(async () =>
        jsonResult({
          deleteAccount: appUrl(input.locale, '/profile/account'),
          dataExportZip: appUrl(input.locale, '/profile/account'),
          checkout: appUrl(input.locale, '/pricing'),
          billingPortal: appUrl(input.locale, '/profile/plan'),
          privacy: appUrl(input.locale, '/profile/privacy'),
        }),
      ),
  );
}
