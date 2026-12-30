import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { ConvexHttpClient } from 'convex/browser';
import { errorResult, jsonResult, runTool } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';

/**
 * "5 offers a day" over the user MCP: review today's offers from Claude and
 * decide them one by one. Approving only saves the offer to the tracker; no
 * tool applies or sends anything. The user applies on the employer's page
 * (`applyUrl`), then marks it applied with update_job_application_status.
 */

export interface DailyOffersToolDeps {
  userClient: () => ConvexHttpClient;
}

const NOT_AVAILABLE = 'Daily offers are not available for this account yet.';

export function registerDailyOffersTools(server: McpServer, deps: DailyOffersToolDeps): void {
  server.registerTool(
    'list_daily_offers',
    {
      title: 'List my daily offers',
      description:
        'Today’s job offers for the user (at most 5), picked from employers’ public job boards to match their target roles, best first, with the matched role, ATS keywords and the employer’s apply link. Each offer has a status: proposed, approved or discarded. Present them one by one and ask the user to approve or discard each (decide_daily_offer). If hasTargetRoles is false, suggest Self Mapping or save_target_role first.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      runTool(async () => {
        const today = await deps.userClient().query(api.dailyOffers.listToday, {});
        if (!today?.enabled) return errorResult(NOT_AVAILABLE);
        return jsonResult(today);
      }),
  );

  server.registerTool(
    'decide_daily_offer',
    {
      title: 'Approve or discard a daily offer',
      description:
        'Record the user’s explicit decision on ONE daily offer (id from list_daily_offers). Only call it after the user said so for that offer; never approve in bulk. approve saves it to the tracker as "saved" (returns jobApplicationId, ready for tailor_resume and cover letter) and sends nothing. discard needs a reason: role, seniority, location, company (that employer is not proposed again) or other, plus an optional note.',
      inputSchema: {
        id: z.string().min(1),
        decision: z.enum(['approve', 'discard']),
        reason: z.enum(['role', 'seniority', 'location', 'company', 'other']).optional(),
        note: z.string().max(500).optional(),
      },
    },
    ({ id, decision, reason, note }) =>
      runTool(async () => {
        const result = await deps.userClient().mutation(api.dailyOffers.decide, {
          pickId: id as Id<'dailyOfferPicks'>,
          decision,
          ...(reason && { reason }),
          ...(note && { note }),
        });
        return jsonResult({ id, decision, ...result });
      }),
  );
}
