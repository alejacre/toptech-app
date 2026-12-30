import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { jsonResult, runAudited, runDestructive } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';

export function registerFeedbackTools(server: McpServer): void {
  server.registerTool(
    'feedback_list',
    {
      title: 'List user feedback',
      description: 'List feedback submissions (newest first, up to 500). Optionally filter by status and feature.',
      inputSchema: {
        status: z.enum(['new', 'reviewed', 'archived']).optional().describe('Filter by status.'),
        feature: z
          .enum(['cvRoast', 'salaryRadar', 'brandBoost', 'resumeBuilder', 'general'])
          .optional()
          .describe('Filter by feature.'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ status, feature }) =>
      runAudited('feedback_list', { status, feature }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.query(api.feedback.list, { status, feature }));
      }),
  );

  server.registerTool(
    'feedback_update_status',
    {
      title: 'Update feedback status',
      description: 'Change the triage status of a feedback entry.',
      inputSchema: {
        feedbackId: z.string().describe('Convex feedback._id.'),
        status: z.enum(['new', 'reviewed', 'archived']).describe('New status.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ feedbackId, status }) =>
      runDestructive('feedback_update_status', { feedbackId, status }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(
          await client.mutation(api.feedback.updateStatus, { feedbackId: feedbackId as Id<'feedback'>, status }),
        );
      }),
  );

  server.registerTool(
    'feedback_delete',
    {
      title: 'Delete feedback',
      description: 'Permanently delete one feedback submission.',
      inputSchema: {
        feedbackId: z.string().describe('Convex feedback._id.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ feedbackId }) =>
      runDestructive('feedback_delete', { feedbackId }, async () => {
        const client = getConvexAdminClient();
        return jsonResult(
          await client.mutation(api.feedback.remove, {
            feedbackId: feedbackId as Id<'feedback'>,
          }),
        );
      }),
  );
}
