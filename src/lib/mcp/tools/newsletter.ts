import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { jsonResult, registerQueryTool, runDestructive, runTool } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';
import { audience, parseInstant, withConvexAudience } from '../campaign-inputs';
import { getRequestContext } from '../request-context';

const tipOfTheWeek = z.object({
  title: z.string().min(1),
  content: z.string().min(1),
});

const featuredResource = z.object({
  title: z.string().min(1),
  description: z.string().min(1),
  url: z.string().min(1).describe('HTTP(S) or application-relative URL.'),
  type: z.enum(['template', 'guide', 'tool']),
});

const motivationalQuote = z.object({
  quote: z.string().min(1),
  author: z.string().min(1),
});

const communityHighlight = z.object({ content: z.string().min(1) });
const ctaSection = z.object({
  title: z.string().min(1),
  buttonText: z.string().min(1),
  url: z.string().min(1).describe('HTTP(S) or application-relative URL.'),
});

const editionContent = {
  title: z.string().min(1).max(200),
  previewText: z.string().min(1).max(150),
  tipOfTheWeek,
  featuredResource,
  motivationalQuote,
  communityHighlight: communityHighlight.optional(),
  ctaSection: ctaSection.optional(),
  audience: audience.optional(),
};

/**
 * Campaign editions (plain, or with an A/B split) are scheduled and sent by
 * an admin only: a staff role allowed `newsletter_schedule` /
 * `newsletter_send_now` keeps Career Drop template editions. Checked against
 * the live request role, since every Convex call goes through the admin client.
 */
export async function requireAdminForCampaign(id: Id<'newsletterEditions'>): Promise<void> {
  if (getRequestContext()?.role === 'admin') return;
  const edition = await getConvexAdminClient().query(api.newsletterEditions.getById, { id });
  if (edition?.kind === 'plain' || edition?.audience?.split) {
    throw new Error('Only an admin can schedule or send a campaign edition (plain or A/B)');
  }
}

export function registerNewsletterTools(server: McpServer): void {
  // Audited PII read: rows carry subscriber emails.
  registerQueryTool(
    server,
    'newsletter_list_subscribers',
    {
      title: 'List newsletter subscribers',
      description: 'All newsletter subscribers (newest first) with email and status.',
    },
    api.newsletter.listSubscribers,
    { audit: true },
  );

  server.registerTool(
    'newsletter_update_subscribers',
    {
      title: 'Subscribe or unsubscribe emails',
      description:
        'Apply one newsletter membership action to one or more emails. Invalid subscribe addresses are skipped by the canonical Convex validation.',
      inputSchema: {
        emails: z.array(z.string().min(1).max(320)).min(1).max(500).describe('Subscriber emails to update.'),
        action: z.enum(['subscribe', 'unsubscribe']),
      },
      annotations: { destructiveHint: true },
    },
    ({ emails, action }) => {
      const uniqueEmails = [...new Set(emails.map((email) => email.trim().toLowerCase()))];
      return runDestructive('newsletter_update_subscribers', { action, count: uniqueEmails.length }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.mutation(api.newsletter.bulkSubscribe, { emails: uniqueEmails, action }));
      });
    },
  );

  server.registerTool(
    'newsletter_list_editions',
    {
      title: 'List newsletter editions',
      description: 'List newsletter editions (newest first), optionally filtered by status.',
      inputSchema: {
        status: z
          .enum(['draft', 'scheduled', 'sending', 'sent', 'failed'])
          .optional()
          .describe('Filter by edition status.'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ status }) =>
      runTool(async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.query(api.newsletterEditions.list, status ? { status } : {}));
      }),
  );

  server.registerTool(
    'newsletter_get_edition',
    {
      title: 'Get a newsletter edition',
      description: 'Retrieve the full content of one newsletter edition by id.',
      inputSchema: { id: z.string().describe('Convex newsletterEditions._id.') },
      annotations: { readOnlyHint: true },
    },
    ({ id }) =>
      runTool(async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.query(api.newsletterEditions.getById, { id: id as Id<'newsletterEditions'> }));
      }),
  );

  registerQueryTool(
    server,
    'newsletter_get_next_edition_number',
    {
      title: 'Get next newsletter edition number',
      description: 'Return the edition number that will be assigned to the next draft.',
    },
    api.newsletterEditions.getNextEditionNumber,
  );

  server.registerTool(
    'newsletter_create_edition',
    {
      title: 'Create newsletter edition',
      description: 'Create a sanitized newsletter draft using the same content contract as the admin editor.',
      inputSchema: editionContent,
      annotations: { destructiveHint: true },
    },
    (args) =>
      runDestructive(
        'newsletter_create_edition',
        {
          titleLength: args.title.length,
          hasCommunityHighlight: args.communityHighlight !== undefined,
          hasCtaSection: args.ctaSection !== undefined,
        },
        async () => {
          const client = getConvexAdminClient();
          return jsonResult(await client.mutation(api.newsletterEditions.create, withConvexAudience(args)));
        },
      ),
  );

  server.registerTool(
    'newsletter_preview_audience',
    {
      title: 'Preview newsletter audience',
      description:
        'How many subscribers with valid marketing consent an audience reaches, and the consented subscribers ' +
        'per diagnostic segment (none = no diagnostic). Omit segments for everyone.',
      inputSchema: { segments: audience.shape.segments.optional() },
      annotations: { readOnlyHint: true },
    },
    ({ segments }) =>
      runTool(async () =>
        jsonResult(await getConvexAdminClient().query(api.newsletterEditions.previewAudience, { segments })),
      ),
  );

  server.registerTool(
    'newsletter_update_edition',
    {
      title: 'Update newsletter edition',
      description: 'Update a draft or scheduled edition. Sent editions remain immutable.',
      inputSchema: {
        id: z.string().describe('Convex newsletterEditions._id.'),
        title: editionContent.title.optional(),
        previewText: editionContent.previewText.optional(),
        tipOfTheWeek: tipOfTheWeek.optional(),
        featuredResource: featuredResource.optional(),
        motivationalQuote: motivationalQuote.optional(),
        communityHighlight: communityHighlight.optional(),
        ctaSection: ctaSection.optional(),
        audience: audience.optional(),
      },
      annotations: { destructiveHint: true },
    },
    ({ id, ...updates }) =>
      runDestructive(
        'newsletter_update_edition',
        {
          id,
          fields: Object.entries(updates)
            .filter(([, value]) => value !== undefined)
            .map(([key]) => key),
        },
        async () => {
          if (Object.values(updates).every((value) => value === undefined)) {
            throw new Error('Provide at least one edition field to update');
          }
          const client = getConvexAdminClient();
          return jsonResult(
            await client.mutation(api.newsletterEditions.update, {
              id: id as Id<'newsletterEditions'>,
              ...withConvexAudience(updates),
            }),
          );
        },
      ),
  );

  server.registerTool(
    'newsletter_delete_edition',
    {
      title: 'Delete newsletter edition',
      description: 'Permanently delete one newsletter edition.',
      inputSchema: { id: z.string().describe('Convex newsletterEditions._id.') },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      runDestructive('newsletter_delete_edition', { id }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(
          await client.mutation(api.newsletterEditions.deleteEdition, { id: id as Id<'newsletterEditions'> }),
        );
      }),
  );

  server.registerTool(
    'newsletter_schedule',
    {
      title: 'Schedule a newsletter edition',
      description:
        'Schedule a draft edition for future sending at an absolute instant: scheduledFor (Unix ms) or ' +
        'scheduledAt (ISO-8601 with offset, e.g. 2026-11-29T09:00:00+01:00 for 9:00 Madrid in winter).',
      inputSchema: {
        id: z.string().describe('Convex newsletterEditions._id.'),
        scheduledFor: z.number().int().positive().optional().describe('Unix ms when to send.'),
        scheduledAt: z
          .string()
          .optional()
          .describe('ISO-8601 instant with explicit offset; alternative to scheduledFor.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ id, scheduledFor, scheduledAt }) =>
      runDestructive('newsletter_schedule', { id, scheduledFor, scheduledAt }, async () => {
        const when = scheduledAt !== undefined ? parseInstant(scheduledAt) : scheduledFor;
        if (when === undefined) throw new Error('Provide scheduledFor or scheduledAt');
        await requireAdminForCampaign(id as Id<'newsletterEditions'>);
        const client = getConvexAdminClient();
        return jsonResult(
          await client.mutation(api.newsletterEditions.schedule, {
            id: id as Id<'newsletterEditions'>,
            scheduledFor: when,
          }),
        );
      }),
  );

  server.registerTool(
    'newsletter_send_now',
    {
      title: 'Send newsletter now',
      description:
        'Immediately trigger sending a newsletter edition to every subscriber with valid marketing consent in its audience.',
      inputSchema: { id: z.string().describe('Convex newsletterEditions._id.') },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      runDestructive('newsletter_send_now', { id }, async () => {
        await requireAdminForCampaign(id as Id<'newsletterEditions'>);
        const client = getConvexAdminClient();
        return jsonResult(
          await client.mutation(api.newsletterEditions.sendNow, { id: id as Id<'newsletterEditions'> }),
        );
      }),
  );

  server.registerTool(
    'newsletter_send_test',
    {
      title: 'Send edition to admins',
      description: 'Trigger a test send of a newsletter edition to admin users only.',
      inputSchema: {
        editionId: z.string().describe('Convex newsletterEditions._id.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ editionId }) =>
      runDestructive('newsletter_send_test', { editionId }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(
          await client.mutation(api.newsletterEditions.sendToAdmins, {
            id: editionId as Id<'newsletterEditions'>,
          }),
        );
      }),
  );

  server.registerTool(
    'newsletter_duplicate_draft',
    {
      title: 'Duplicate edition as draft',
      description: 'Clone an existing edition into a new draft.',
      inputSchema: { id: z.string().describe('Convex newsletterEditions._id to duplicate.') },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      runDestructive('newsletter_duplicate_draft', { id }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(
          await client.mutation(api.newsletterEditions.duplicateAsDraft, { id: id as Id<'newsletterEditions'> }),
        );
      }),
  );
}
