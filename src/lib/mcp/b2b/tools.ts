import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';
import { b2bPrincipal, type McpPrincipalContext } from '../principal';
import { jsonResult, runTool } from '../tool-helpers';

export function registerB2bTools(server: McpServer, principal: McpPrincipalContext = b2bPrincipal): void {
  const b2bClient = () => principal.userClient();

  server.registerTool(
    'list_visible_cohorts',
    {
      title: 'List visible cohorts',
      description: 'List cohorts in active organizations where you are an active coordinator or organization admin.',
      inputSchema: {
        limit: z.number().int().min(1).max(100).default(50),
        cursor: z.string().max(2048).optional().describe('Cursor returned by the previous page.'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ limit, cursor }) =>
      runTool(async () => jsonResult(await b2bClient().query(api.b2bMcp.listVisibleCohorts, { limit, cursor }))),
  );

  server.registerTool(
    'list_cohort_students',
    {
      title: 'List cohort students',
      description:
        'List the bounded student roster for one authorized cohort. Returns enrollment identity and status only.',
      inputSchema: {
        cohortId: z.string().min(1),
        limit: z.number().int().min(1).max(100).default(50),
        cursor: z.string().max(2048).optional().describe('Cursor returned by the previous page.'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ cohortId, limit, cursor }) =>
      runTool(async () =>
        jsonResult(
          await b2bClient().mutation(api.b2bMcp.listStudentsForCohort, {
            cohortId: cohortId as Id<'cohorts'>,
            limit,
            cursor,
          }),
        ),
      ),
  );

  server.registerTool(
    'get_student_progress',
    {
      title: 'Get student progress',
      description:
        'Return the authorized enrollment lifecycle summary. Product and professional progress remain unavailable until explicit student consent exists.',
      inputSchema: { enrollmentId: z.string().min(1) },
      annotations: { readOnlyHint: true },
    },
    ({ enrollmentId }) =>
      runTool(async () =>
        jsonResult(
          await b2bClient().mutation(api.b2bMcp.getStudentProgress, {
            enrollmentId: enrollmentId as Id<'cohortEnrollments'>,
          }),
        ),
      ),
  );
}
