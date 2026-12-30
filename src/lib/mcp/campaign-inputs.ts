import { z } from 'zod';
import type { EditionAudience } from '../../../convex/lib/campaignAudience';
import { SEGMENTS } from '../career-diagnostic/engine';

/** Inputs shared by the newsletter and campaign MCP tools. */

/**
 * Who an edition reaches: diagnostic segments (empty = every subscriber with
 * marketing consent) plus optional campaign filters, each only narrowing it
 * (convex/lib/campaignAudience.ts).
 */
export const audience = z.object({
  segments: z.array(z.enum([...SEGMENTS, 'none'])).max(SEGMENTS.length + 1),
  split: z
    .object({
      key: z
        .string()
        .regex(/^[a-z0-9_-]{1,40}$/)
        .describe('Seed shared by the arms of one test, e.g. "e01".'),
      arm: z.enum(['a', 'b', 'rest']).describe('a = 25 %, b = 25 %, rest = the other 50 % (and later signups).'),
    })
    .optional()
    .describe('Subject A/B test; an arm freezes when scheduled.'),
  receivedEditionIds: z
    .array(z.string())
    .max(20)
    .optional()
    .describe('Only subscribers delivered at least one of these editions.'),
  excludeReceivedEditionIds: z
    .array(z.string())
    .max(20)
    .optional()
    .describe('Leave out whoever these editions reached or may have reached.'),
  withoutDiagnostic: z.boolean().optional().describe('Only subscribers who never completed the career diagnostic.'),
  excludeProBuyers: z
    .boolean()
    .optional()
    .describe(
      'Leave out active paid plans and anyone who ever bought a plan with the Pro tools: ' +
        'pro_monthly_4900, pro_3m_150, premium_3m_oneoff, elite_3m_500, elite_6m_1500.',
    ),
  excludeCampaignInactive: z
    .boolean()
    .optional()
    .describe('Leave out subscribers marked by newsletter_mark_campaign_inactive (no open or click).'),
});

type McpAudience = z.infer<typeof audience>;

/**
 * The MCP audience typed as Convex expects it: edition ids arrive as plain
 * strings, and Convex's `v.id` validator rejects any that is not one.
 */
export function withConvexAudience<T extends { audience?: McpAudience }>(
  args: T,
): Omit<T, 'audience'> & { audience?: EditionAudience } {
  return args as Omit<T, 'audience'> & { audience?: EditionAudience };
}

/**
 * An absolute instant from ISO-8601 with an explicit `Z` or `±hh:mm` offset.
 * A local time without offset is refused: "09:00" means nothing without its zone.
 */
export function parseInstant(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new Error('Use an ISO-8601 instant with offset, e.g. 2026-11-29T09:00:00+01:00');
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error('Invalid instant');
  return ms;
}
