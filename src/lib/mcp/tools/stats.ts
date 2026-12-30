import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { getStripeClient } from '../stripe-client';
import { errorResult, jsonResult, registerQueryTool, runTool } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';
import { buildCampaignLink, campaignLinkProblem, inferCampaignMedium } from '@/lib/admin/campaign-link';
import { enabledCampaignLinkPaths } from '@/lib/admin/campaign-link-paths';

const CAMPAIGN_LINK_ERRORS = {
  path: 'Error: that page is not a live campaign landing page here (the offer and the diagnostic need their launch flags).',
  blank: "Error: source, medium and campaign must not be blank or start with '('.",
  email: 'Error: an email address cannot be a label; the site strips it from links, so signups would arrive untagged.',
} as const;

/**
 * Read-only analytics/stats tools. Each proxies an admin Convex query through
 * the impersonated admin client (requireAdmin enforced server-side). The
 * no-argument queries use registerQueryTool; stats_funnel takes an arg so it is
 * registered directly.
 */
export function registerStatsTools(server: McpServer): void {
  registerQueryTool(
    server,
    'stats_dashboard',
    {
      title: 'Dashboard stats',
      description:
        'Overall dashboard stats: total users, tool usage counts, whitelisted/newsletter counts, last 7/30 day activity, and recent activity feed.',
    },
    api.admin.getDetailedStats,
  );

  registerQueryTool(
    server,
    'stats_pending_work',
    {
      title: 'Pending admin work',
      description:
        'What waits on the team, as the admin menu badges count it, per section: e.g. leads (new diagnostic and ' +
        'enterprise leads), users (received withdrawal requests), reports (new feedback) and, while coaching ' +
        'exists, coaching (requested sessions plus new Laura check-ins). Counts are capped like the badges.',
    },
    api.admin.navBadges,
  );

  registerQueryTool(
    server,
    'stats_analytics',
    {
      title: 'Analytics breakdown',
      description:
        'Daily breakdown (last 14 days) of CVs, salary analyses, LinkedIn reviews, downloads, and signups, plus week-over-week deltas and tool distribution.',
    },
    api.admin.getAnalytics,
  );

  server.registerTool(
    'stats_funnel',
    {
      title: 'Feature funnel stats',
      description:
        'Per-feature funnel (started/completed/error counts + conversion rate) and the anonymous, consent-free conversion funnel (signup, pricing view, checkout started, paid purchase, plus 100% voucher purchases counted apart as purchase_free: daily counts and step rates) over the given lookback window.',
      inputSchema: {
        days: z.number().int().positive().optional().describe('Lookback window in days (default 30).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ days }) =>
      runTool(async () => {
        const client = getConvexAdminClient();
        const args = days ? { days } : {};
        const [features, conversion] = await Promise.all([
          client.query(api.featureEvents.getFunnelStats, args),
          client.query(api.funnelCounts.getConversionFunnel, args),
        ]);
        return jsonResult({ features, conversion });
      }),
  );

  server.registerTool(
    'stats_acquisition',
    {
      title: 'Campaign acquisition stats',
      description:
        'New-user signups in a rolling window grouped by first-touch campaign (utm_source / utm_medium / utm_campaign, ad click type or referring site), with how many finished onboarding and how many paid money. totals.tagged counts signups from a campaign link (utm_source, utm_medium or utm_campaign); totals.attributed counts every signup with a known origin (a campaign link, an ad click or a referring site). Only visitors who accepted analytics cookies are recorded, so (unattributed) is the unknown origin: no cookie consent, a direct visit or an untagged link. Reads at most 500 signups, newest first; past that the result has truncated: true and the counts are partial. Aggregates only, no PII. Defaults to 30 days.',
      inputSchema: {
        days: z.number().int().positive().max(90).optional().describe('Rolling lookback window in days (default 30).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ days }) =>
      runTool(async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.query(api.acquisition.getStats, days ? { days } : {}));
      }),
  );

  const paths = enabledCampaignLinkPaths();
  server.registerTool(
    'create_campaign_link',
    {
      title: 'Create a campaign link',
      description:
        'Build a tagged link (utm_source / utm_medium / utm_campaign) to a public TOPTECH page, the same one the admin dashboard link builder makes. The medium may be left out for linkedin or instagram (social), newsletter (email) and whatsapp (dm); any other source needs it, and an explicit medium (e.g. paid for an ad) wins. Labels are trimmed, lowercased and spaces turned into dashes, so signups from it group under these exact labels in stats_acquisition; labels over 100 characters are rejected, and so are labels holding an email address. Only the landing pages live in this deployment are accepted (/oferta and /diagnostico follow their launch flags). Pure computation: nothing is stored or sent.',
      inputSchema: {
        source: z
          .string()
          .min(1)
          .max(100)
          .describe('Where the link is posted, e.g. linkedin, instagram, newsletter, whatsapp.'),
        medium: z
          .string()
          .min(1)
          .max(100)
          .optional()
          .describe(
            'Kind of placement: social (post), dm (message), paid (ad) or email. Optional for linkedin, instagram, newsletter and whatsapp, where it is inferred.',
          ),
        campaign: z.string().min(1).max(100).describe('Campaign name, e.g. post1 or black-friday.'),
        path: z.enum(paths).optional().describe('Landing page (default "/").'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ source, medium, campaign, path }) =>
      runTool(async () => {
        const resolvedMedium = medium ?? inferCampaignMedium(source);
        if (!resolvedMedium) {
          return errorResult(
            `Error: medium is required for source "${source}"; it is inferred only for linkedin, instagram, newsletter and whatsapp.`,
          );
        }
        const input = { source, medium: resolvedMedium, campaign, path, paths };
        const url = buildCampaignLink(input);
        if (url) return jsonResult({ url });
        return errorResult(CAMPAIGN_LINK_ERRORS[campaignLinkProblem(input) ?? 'blank']);
      }),
  );

  server.registerTool(
    'stats_coupon_acquisition',
    {
      title: 'Coupon acquisition stats',
      description:
        'New-user counts and aggregate product usage for a rolling window, split into users with and without a discounted Stripe checkout. Defaults to 7 days and returns daily totals, activation, feature usage, and per-code redemptions without PII. Reads at most 500 signups and 500 checkout events, newest first; past either bound the result has truncated: true: signup counts then cover only the newest signups, and coupon counts are a lower bound while the without-coupon split and its usage are an upper bound (a new user whose older coupon checkout was missed counts as without coupon).',
      inputSchema: {
        days: z.number().int().positive().max(90).optional().describe('Rolling lookback window in days (default 7).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ days }) =>
      runTool(async () => {
        const client = getConvexAdminClient();
        const stats = await client.query(api.admin.getCouponAcquisitionStats, { days });
        const promotionCodeIds = new Set(
          stats.coupons.map((coupon) => coupon.promotionCodeId).filter((id): id is string => typeof id === 'string'),
        );

        if (promotionCodeIds.size === 0) {
          return jsonResult({ ...stats, stripeLookupFailures: 0 });
        }

        let stripe;
        try {
          stripe = getStripeClient();
        } catch {
          return jsonResult({
            ...stats,
            stripeLookupFailures: promotionCodeIds.size,
          });
        }

        let stripeLookupFailures = 0;
        const promotionCodes = new Map<
          string,
          {
            code: string;
            active: boolean;
            coupon: {
              id: string;
              name: string | null;
              percentOff: number | null;
              amountOff: number | null;
              currency: string | null;
            } | null;
          }
        >();

        await Promise.all(
          [...promotionCodeIds].map(async (id) => {
            try {
              // Since API version 2026-08-26.dahlia the coupon lives under
              // `promotion` and is a bare id unless expanded.
              const promotion = await stripe.promotionCodes.retrieve(id, { expand: ['promotion.coupon'] });
              const coupon = typeof promotion.promotion.coupon === 'object' ? promotion.promotion.coupon : null;
              promotionCodes.set(id, {
                code: promotion.code,
                active: promotion.active,
                coupon: coupon
                  ? {
                      id: coupon.id,
                      name: coupon.name,
                      percentOff: coupon.percent_off,
                      amountOff: coupon.amount_off,
                      currency: coupon.currency,
                    }
                  : null,
              });
            } catch {
              stripeLookupFailures += 1;
            }
          }),
        );

        return jsonResult({
          ...stats,
          coupons: stats.coupons.map((coupon) => ({
            ...coupon,
            promotionCode: coupon.promotionCodeId ? (promotionCodes.get(coupon.promotionCodeId) ?? null) : null,
          })),
          stripeLookupFailures,
        });
      }),
  );

  registerQueryTool(
    server,
    'stats_asr',
    {
      title: 'ASR (voice) stats',
      description:
        'Mock-interview voice pipeline stats: Whisper vs Web Speech session counts, fallback rate, and Whisper latency percentiles (p50/p99).',
    },
    api.admin.getAsrStats,
  );

  registerQueryTool(
    server,
    'stats_errors',
    {
      title: 'Error log stats',
      description: 'Error log stats over the last 7 days, grouped by status, feature, and pipeline phase.',
    },
    api.errorLogs.getStats,
  );

  registerQueryTool(
    server,
    'stats_feedback',
    {
      title: 'Feedback stats',
      description: 'Feedback totals, recent volume, and breakdowns by triage status and feature.',
    },
    api.feedback.getStats,
  );

  registerQueryTool(
    server,
    'stats_newsletter',
    {
      title: 'Newsletter subscriber stats',
      description: 'Newsletter subscriber counts: total, active, and unsubscribed.',
    },
    api.newsletter.getStats,
  );

  registerQueryTool(
    server,
    'stats_newsletter_editions',
    {
      title: 'Newsletter edition stats',
      description: 'Newsletter edition totals by draft, scheduled, and sent status plus aggregate recipients.',
    },
    api.newsletterEditions.getStats,
  );
}
