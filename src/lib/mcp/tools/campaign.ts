import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { jsonResult, runAudited, runDestructive, runTool } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';
import { CAMPAIGN_SENDER_ADDRESSES, IMAGE_ORIGIN, PLAIN_LIMITS } from '../../../../convex/lib/plainEmail';
import { SEGMENTS } from '../../career-diagnostic/engine';
import { audience, parseInstant, withConvexAudience } from '../campaign-inputs';

/**
 * Campaign tools (convex/newsletterCampaign.ts): plain editions, the audience
 * preview per filter, the single-address test send, engagement stats and the
 * diagnostic follow-up automation. Admin-only: no staff role allowlists them.
 * Audit rows carry ids, field names and flags, never bodies or addresses.
 */

const editionId = z.string().describe('Convex newsletterEditions._id.');

const sender = z.object({
  fromName: z.string().min(1).max(PLAIN_LIMITS.fromName).describe('Display name, e.g. "Laura · TŌPTĒCH".'),
  fromAddress: z.enum(CAMPAIGN_SENDER_ADDRESSES),
  replyTo: z.enum(CAMPAIGN_SENDER_ADDRESSES),
});

const segment = z.enum(SEGMENTS);
const secondBrake = z.enum(['money', 'english']);

const extraLine = z
  .object({
    text: z.string().min(1).max(PLAIN_LIMITS.extraLine).describe('One paragraph, no links; may contain {nombre}.'),
    segments: z.array(segment).max(SEGMENTS.length).describe('Diagnostic segments that see it.'),
    secondBrakes: z
      .array(secondBrake)
      .max(2)
      .optional()
      .describe('Second brakes (from the confirmed diagnostic) that see it too.'),
  })
  .describe(
    'Paragraph shown right after the greeting only to those profiles; fixed per recipient when the send mints its token.',
  );

const image = z
  .object({
    src: z
      .string()
      .url()
      .max(PLAIN_LIMITS.imageUrl)
      .describe(`https, hosted under ${IMAGE_ORIGIN} (e.g. /email/bf26/v2-d.png).`),
    href: z
      .string()
      .url()
      .max(PLAIN_LIMITS.imageUrl)
      .describe('https; must equal a link in the body (one link per email).'),
    alt: z.string().min(1).max(PLAIN_LIMITS.imageAlt).describe('Alt text; also the text part line.'),
    width: z
      .number()
      .int()
      .min(100)
      .max(PLAIN_LIMITS.imageWidth)
      .optional()
      .describe('Pixels, 100-520 (the email column); default 520.'),
  })
  .describe('The email’s one image (a video thumbnail), linked to href, placed before the paragraph with that link.');

const plainFields = {
  title: z.string().min(1).max(200).describe('Internal label shown in the admin list; never sent.'),
  subject: z.string().min(1).max(PLAIN_LIMITS.subject).describe('May contain {nombre}.'),
  preheader: z.string().max(PLAIN_LIMITS.preheader).optional().describe('Inbox preview line; may contain {nombre}.'),
  body: z
    .string()
    .min(1)
    .max(PLAIN_LIMITS.body)
    .describe(
      'Plain text. Blank lines separate paragraphs. Links as [label](https://…) or a bare https URL; ' +
        'app paths (/diagnostico) get the site origin. {nombre} = first name; "Hola, {nombre}:" becomes "Hola:" without one.',
    ),
  sender: sender.optional().describe('Default: Laura · TŌPTĒCH <laura@toptech.es>, Reply-To laura@toptech.es.'),
  extraLine: extraLine.optional(),
  image: image.optional(),
  audience: audience.optional(),
};

const fieldsOf = (args: Record<string, unknown>) =>
  Object.entries(args)
    .filter(([key, value]) => key !== 'id' && value !== undefined)
    .map(([key]) => key);

export function registerCampaignTools(server: McpServer): void {
  server.registerTool(
    'newsletter_create_plain_edition',
    {
      title: 'Create a plain campaign edition',
      description:
        'Create a draft plain edition: a personal-looking email (no template) with its own subject, preheader, ' +
        'sender and audience filters. Schedule it with newsletter_schedule.',
      inputSchema: plainFields,
      annotations: { destructiveHint: true },
    },
    (args) =>
      runDestructive('newsletter_create_plain_edition', { fields: fieldsOf(args) }, async () =>
        jsonResult(await getConvexAdminClient().mutation(api.newsletterCampaign.createPlain, withConvexAudience(args))),
      ),
  );

  server.registerTool(
    'newsletter_update_plain_edition',
    {
      title: 'Update a plain campaign edition',
      description:
        'Update a draft or scheduled plain edition. Omitted fields are kept; preheader, sender, extraLine or image ' +
        'null clears them. ' +
        'A new audience unfreezes its A/B arm until it is scheduled again.',
      inputSchema: {
        id: editionId,
        title: plainFields.title.optional(),
        subject: plainFields.subject.optional(),
        preheader: z.string().max(PLAIN_LIMITS.preheader).nullable().optional(),
        body: plainFields.body.optional(),
        sender: sender.nullable().optional(),
        extraLine: extraLine.nullable().optional(),
        image: image.nullable().optional(),
        audience: audience.optional(),
      },
      annotations: { destructiveHint: true },
    },
    ({ id, ...updates }) =>
      runDestructive('newsletter_update_plain_edition', { id, fields: fieldsOf(updates) }, async () => {
        if (fieldsOf(updates).length === 0) throw new Error('Provide at least one edition field to update');
        return jsonResult(
          await getConvexAdminClient().mutation(api.newsletterCampaign.updatePlain, {
            id: id as Id<'newsletterEditions'>,
            ...withConvexAudience(updates),
          }),
        );
      }),
  );

  server.registerTool(
    'newsletter_preview_edition',
    {
      title: 'Preview a plain edition',
      description:
        'The exact email a recipient gets: from, Reply-To, subject, HTML and text. With email, that address’s stored ' +
        'first name fills {nombre}; with sampleName, that name; with neither, the no-name fallback. The extra ' +
        'line shows for email’s diagnostic profile, or for the segment / secondBrake given (showExtraLine says which).',
      inputSchema: {
        id: editionId,
        email: z.string().max(320).optional(),
        sampleName: z.string().max(80).optional(),
        segment: segment.optional(),
        secondBrake: secondBrake.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    ({ id, email, sampleName, segment: chosenSegment, secondBrake: chosenBrake }) =>
      runAudited('newsletter_preview_edition', { id, byEmail: email !== undefined }, async () => {
        // The SDK validates inputSchema; checked again so a direct call cannot pass another value.
        if (chosenSegment !== undefined) segment.parse(chosenSegment);
        if (chosenBrake !== undefined) secondBrake.parse(chosenBrake);
        return jsonResult(
          await getConvexAdminClient().query(api.newsletterCampaign.previewEdition, {
            id: id as Id<'newsletterEditions'>,
            ...(email !== undefined ? { email } : {}),
            ...(sampleName !== undefined ? { sampleName } : {}),
            ...(chosenSegment !== undefined ? { segment: chosenSegment } : {}),
            ...(chosenBrake !== undefined ? { secondBrake: chosenBrake } : {}),
          }),
        );
      }),
  );

  server.registerTool(
    'newsletter_preview_campaign_audience',
    {
      title: 'Preview a campaign audience',
      description:
        'How many active subscribers an edition (editionId, with its frozen A/B arm) or a draft audience reaches, ' +
        'and how many each filter leaves out (consent, suppressed, segments, split, receivedEdition, ' +
        'withoutDiagnostic, excludeProBuyers).',
      inputSchema: { editionId: editionId.optional(), audience: audience.optional() },
      annotations: { readOnlyHint: true },
    },
    ({ editionId: id, audience: draft }) =>
      runTool(async () => {
        if (!id && !draft) throw new Error('Provide editionId or audience');
        return jsonResult(
          await getConvexAdminClient().action(api.newsletterCampaign.previewCampaignAudience, {
            editionId: id as Id<'newsletterEditions'> | undefined,
            ...withConvexAudience({ audience: draft }),
          }),
        );
      }),
  );

  server.registerTool(
    'newsletter_send_test_to',
    {
      title: 'Send an edition to one test address',
      description:
        'Send exactly what recipients get (no [TEST] prefix, that address’s first name) to ONE address. The ' +
        'unsubscribe link works but changes no subscription, and it does not count as a delivery.',
      inputSchema: { id: editionId, email: z.string().min(3).max(320) },
      annotations: { destructiveHint: true },
    },
    ({ id, email }) =>
      runDestructive('newsletter_send_test_to', { id }, async () =>
        jsonResult(
          await getConvexAdminClient().mutation(api.newsletterCampaign.sendTestTo, {
            id: id as Id<'newsletterEditions'>,
            email,
          }),
        ),
      ),
  );

  server.registerTool(
    'newsletter_edition_stats',
    {
      title: 'Newsletter edition engagement',
      description:
        'Per edition: delivered, unique opens and clicks (with rates over delivered), bounces and complaints, from ' +
        'the Resend webhook. Pass the A/B arms together to compare them.',
      inputSchema: { ids: z.array(editionId).min(1).max(20) },
      annotations: { readOnlyHint: true },
    },
    ({ ids }) =>
      runTool(async () =>
        jsonResult(
          await getConvexAdminClient().query(api.newsletterCampaign.getEditionStats, {
            ids: ids as Id<'newsletterEditions'>[],
          }),
        ),
      ),
  );

  server.registerTool(
    'newsletter_abandon_arm',
    {
      title: 'Abandon an A/B arm',
      description:
        'Give up on an A/B arm (a or b) that is a draft, scheduled or failed: it never sends, and the rest of its ' +
        'key may go and takes its bucket (except whoever the arm already reached).',
      inputSchema: { id: editionId },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      runDestructive('newsletter_abandon_arm', { id }, async () =>
        jsonResult(
          await getConvexAdminClient().mutation(api.newsletterCampaign.abandonArm, {
            id: id as Id<'newsletterEditions'>,
          }),
        ),
      ),
  );

  server.registerTool(
    'newsletter_lift_suppression',
    {
      title: 'Lift a delivery suppression',
      description:
        'Let an address receive editions and job-search reminders again after the Resend webhook suppressed it ' +
        '(hard bounce, complaint or Resend suppression): clears it on the subscriber row and on the reminders of ' +
        'the accounts whose failing or current address it is. Consent is not changed: an unsubscribed or pending address ' +
        'still receives nothing, and reminders stay off until the user turns them on.',
      inputSchema: { email: z.string().min(3).max(320) },
      annotations: { destructiveHint: true },
    },
    ({ email }) =>
      runDestructive('newsletter_lift_suppression', {}, async () =>
        jsonResult(await getConvexAdminClient().mutation(api.newsletterCampaign.liftSuppression, { email })),
      ),
  );

  server.registerTool(
    'newsletter_get_diagnostic_follow_up',
    {
      title: 'Read the diagnostic follow-up automation',
      description: 'Whether the 24 h post-diagnostic email is on, its plain edition and its sendBefore deadline (ms).',
      annotations: { readOnlyHint: true },
    },
    () =>
      runTool(async () =>
        jsonResult(await getConvexAdminClient().query(api.newsletterCampaign.getDiagnosticFollowUp, {})),
      ),
  );

  server.registerTool(
    'newsletter_set_diagnostic_follow_up',
    {
      title: 'Switch the diagnostic follow-up automation',
      description:
        'Turn the 24 h post-diagnostic email on or off. On needs a plain draft edition (it then cannot be scheduled ' +
        'or broadcast) and a future sendBefore. sendBeforeAt takes an ISO-8601 instant with offset, e.g. ' +
        '2026-12-06T23:59:00+01:00. startsAt/startsAtAt (optional): diagnostics before it get none, so it can be ' +
        'switched on ahead of time; startsAt null clears it. It goes only to active consented subscribers without Pro, once each.',
      inputSchema: {
        enabled: z.boolean(),
        editionId: editionId.optional(),
        sendBefore: z.number().int().positive().optional().describe('Unix ms.'),
        sendBeforeAt: z.string().optional().describe('ISO-8601 with explicit offset; alternative to sendBefore.'),
        startsAt: z.number().int().positive().nullable().optional().describe('Unix ms; null clears it.'),
        startsAtAt: z.string().optional().describe('ISO-8601 with explicit offset; alternative to startsAt.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ enabled, editionId: id, sendBefore, sendBeforeAt, startsAt, startsAtAt }) =>
      runDestructive(
        'newsletter_set_diagnostic_follow_up',
        {
          enabled,
          editionId: id,
          hasDeadline: sendBefore !== undefined || sendBeforeAt !== undefined,
          hasStart: startsAt !== undefined || startsAtAt !== undefined,
        },
        async () => {
          if (startsAt !== undefined && startsAtAt !== undefined)
            throw new Error('Pass startsAt or startsAtAt, not both');
          return jsonResult(
            await getConvexAdminClient().mutation(api.newsletterCampaign.setDiagnosticFollowUp, {
              enabled,
              editionId: id as Id<'newsletterEditions'> | undefined,
              sendBefore: sendBeforeAt !== undefined ? parseInstant(sendBeforeAt) : sendBefore,
              startsAt: startsAtAt !== undefined ? parseInstant(startsAtAt) : startsAt,
            }),
          );
        },
      ),
  );

  server.registerTool(
    'newsletter_mark_campaign_inactive',
    {
      title: 'Mark campaign-inactive subscribers',
      description:
        'List hygiene: subscribers with valid consent who were delivered at least one of editionIds (all sent) and ' +
        'neither opened nor clicked any get campaignInactiveAt; later editions leave them out with ' +
        'audience.excludeCampaignInactive. Engaged = opened or clicked any of them, did a career diagnostic since ' +
        'the campaign started, or bought Pro. Editions: sent, abandoned A/B arms, or the E03 automation edition. ' +
        'Never unsubscribes anyone or changes consent; idempotent. dryRun (default true) only counts, with ' +
        'delivered/opened/clicked per edition. A real run refuses when any edition with deliveries has no open and ' +
        'no click (tracking off), or any flagged opensMaybeOff not listed in openTrackingCheckedEditionIds; the dry run says so in wouldRefuse. A real run returns markedAt, the id to undo it with newsletter_unmark_campaign_inactive.',
      inputSchema: {
        editionIds: z.array(editionId).min(1).max(20),
        dryRun: z.boolean().optional().describe('Default true: count only.'),
        openTrackingCheckedEditionIds: z
          .array(editionId)
          .max(20)
          .optional()
          .describe(
            'Editions flagged opensMaybeOff whose open tracking you checked was on in Resend. Only these are ' +
              'waived; a real run refuses any other flagged edition (OPEN_TRACKING_UNCHECKED, with its ids).',
          ),
      },
      annotations: { destructiveHint: true },
    },
    ({ editionIds, dryRun, openTrackingCheckedEditionIds }) =>
      runDestructive(
        'newsletter_mark_campaign_inactive',
        {
          editions: editionIds.length,
          dryRun: dryRun ?? true,
          openTrackingCheckedEditions: openTrackingCheckedEditionIds?.length ?? 0,
        },
        async () =>
          jsonResult(
            await getConvexAdminClient().action(api.newsletterCampaign.markCampaignInactive, {
              editionIds: editionIds as Id<'newsletterEditions'>[],
              dryRun: dryRun ?? true,
              ...(openTrackingCheckedEditionIds !== undefined
                ? { openTrackingCheckedEditionIds: openTrackingCheckedEditionIds as Id<'newsletterEditions'>[] }
                : {}),
            }),
          ),
      ),
  );

  server.registerTool(
    'newsletter_unmark_campaign_inactive',
    {
      title: 'Undo campaign-inactive marks',
      description:
        'Clear campaignInactiveAt set by newsletter_mark_campaign_inactive: pass the markedAt a run returned, or ' +
        'subscriberIds, or emails (exactly one; e.g. people who replied to laura@). dryRun (default true) only ' +
        'counts. Returns matched, cleared and more (true: at most 500 rows a call, call again); with emails also ' +
        'notFound (addresses with no subscriber row) and incomplete (true: a scan hit its limit, for legacy-casing ' +
        'rows or for one address with more than 10,000 rows, so a marked row may have been missed; undo it by id).',
      inputSchema: {
        markedAt: z.number().int().positive().optional().describe('The run id (ms) markCampaignInactive returned.'),
        subscriberIds: z.array(z.string()).min(1).max(500).optional().describe('newsletterSubscribers._id values.'),
        emails: z.array(z.string().max(320)).min(1).max(500).optional().describe('Addresses; normalized.'),
        dryRun: z.boolean().optional().describe('Default true: count only.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ markedAt, subscriberIds, emails, dryRun }) =>
      runDestructive(
        'newsletter_unmark_campaign_inactive',
        {
          byRun: markedAt !== undefined,
          subscribers: subscriberIds?.length ?? 0,
          emails: emails?.length ?? 0,
          dryRun: dryRun ?? true,
        },
        async () => {
          if ([markedAt, subscriberIds, emails].filter((selector) => selector !== undefined).length !== 1) {
            throw new Error('Provide exactly one of markedAt, subscriberIds or emails');
          }
          return jsonResult(
            await getConvexAdminClient().mutation(api.newsletterCampaign.unmarkCampaignInactive, {
              ...(markedAt !== undefined ? { markedAt } : {}),
              ...(subscriberIds !== undefined ? { subscriberIds: subscriberIds as Id<'newsletterSubscribers'>[] } : {}),
              ...(emails !== undefined ? { emails } : {}),
              dryRun: dryRun ?? true,
            }),
          );
        },
      ),
  );
}
