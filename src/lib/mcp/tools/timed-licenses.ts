import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { jsonResult, registerQueryTool, runDestructive } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';

/** Admin parity for /admin/licenses: two-hour licences for talks (convex/timedLicenses.ts). */
export function registerTimedLicenseTools(server: McpServer): void {
  registerQueryTool(
    server,
    'licenses_list',
    {
      title: 'List timed licences',
      description:
        'Two-hour licences for talks, newest start first (up to 100). Each row has _id, name, code (the link is ' +
        '/l/<code>), startsAt, endsAt, seats, redeemed and state (upcoming, active, ended, revoked).',
    },
    api.timedLicenses.list,
  );

  server.registerTool(
    'licenses_create',
    {
      title: 'Create a timed licence',
      description:
        'One link for a talk: whoever activates it gets the talk pass (advanced AI, small per-tool limits) from ' +
        'startsAt for exactly 2 hours. Returns the id and the code; the link is /l/<code>.',
      inputSchema: {
        name: z.string().min(2).max(120),
        startsAt: z.number().int().describe('Start, Unix epoch milliseconds.'),
        seats: z.number().int().min(1).max(500),
      },
      annotations: { destructiveHint: true },
    },
    (args) =>
      runDestructive('licenses_create', { seats: args.seats, startsAt: args.startsAt }, async () => {
        const result = await getConvexAdminClient().mutation(api.timedLicenses.create, args);
        return jsonResult({ success: true, ...result });
      }),
  );

  server.registerTool(
    'licenses_revoke',
    {
      title: 'Cancel a timed licence',
      description: 'Everyone who activated the licence loses the talk pass at once and the link stops working.',
      inputSchema: { licenseId: z.string().describe('Convex timedLicenses._id (from licenses_list).') },
      annotations: { destructiveHint: true },
    },
    ({ licenseId }) =>
      runDestructive('licenses_revoke', { licenseId }, async () => {
        await getConvexAdminClient().mutation(api.timedLicenses.revoke, {
          licenseId: licenseId as Id<'timedLicenses'>,
        });
        return jsonResult({ success: true, licenseId, state: 'revoked' });
      }),
  );
}
