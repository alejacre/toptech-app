import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { jsonResult, runAudited, runDestructive } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';

export function registerErrorsTools(server: McpServer): void {
  server.registerTool(
    'errors_list',
    {
      title: 'List error logs',
      description: 'Recent error logs (newest first). Optionally filter by feature or status.',
      inputSchema: {
        feature: z.string().optional().describe('Filter by feature slug.'),
        status: z.enum(['new', 'reviewed', 'resolved']).optional().describe('Filter by status.'),
        limit: z.number().int().positive().max(200).optional().describe('Max results (default 50).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ feature, status, limit }) =>
      runAudited('errors_list', { feature, status, limit }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.query(api.errorLogs.list, { feature, status, limit }));
      }),
  );

  server.registerTool(
    'errors_update_status',
    {
      title: 'Update error log status',
      description: 'Change the triage status of an error log entry.',
      inputSchema: {
        errorId: z.string().describe('Convex errorLogs._id.'),
        status: z.enum(['new', 'reviewed', 'resolved']).describe('New status.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ errorId, status }) =>
      runDestructive('errors_update_status', { errorId, status }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(
          await client.mutation(api.errorLogs.updateStatus, { errorId: errorId as Id<'errorLogs'>, status }),
        );
      }),
  );

  server.registerTool(
    'errors_delete',
    {
      title: 'Delete error log',
      description: 'Permanently delete one error log.',
      inputSchema: {
        errorId: z.string().describe('Convex errorLogs._id.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ errorId }) =>
      runDestructive('errors_delete', { errorId }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(
          await client.mutation(api.errorLogs.remove, {
            errorId: errorId as Id<'errorLogs'>,
          }),
        );
      }),
  );
}
