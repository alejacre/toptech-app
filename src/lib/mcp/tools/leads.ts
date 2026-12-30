import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { jsonResult, registerQueryTool, runAudited, runDestructive, runTool } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';
import { SEGMENTS } from '../../career-diagnostic/engine';
import { CAREER_DIAGNOSTIC_LIMITS } from '../../career-diagnostic/fields';

export function registerLeadsTools(server: McpServer): void {
  // Audited PII read: rows carry enterprise contact names and emails.
  registerQueryTool(
    server,
    'leads_list',
    {
      title: 'List enterprise leads',
      description: 'All enterprise leads (B2B contact-us submissions), newest first.',
    },
    api.enterpriseLeads.list,
    { audit: true },
  );

  server.registerTool(
    'leads_update_status',
    {
      title: 'Update lead status',
      description: 'Change the status of an enterprise lead.',
      inputSchema: {
        id: z.string().describe('Convex enterpriseLeads._id.'),
        status: z.enum(['new', 'contacted', 'closed']).describe('New status.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ id, status }) =>
      runDestructive('leads_update_status', { id, status }, async () => {
        const client = getConvexAdminClient();
        await client.mutation(api.enterpriseLeads.updateStatus, { id: id as Id<'enterpriseLeads'>, status });
        return jsonResult({ success: true, id, status });
      }),
  );

  server.registerTool(
    'leads_delete',
    {
      title: 'Delete a lead',
      description: 'Permanently delete an enterprise lead.',
      inputSchema: { id: z.string().describe('Convex enterpriseLeads._id.') },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      runDestructive('leads_delete', { id }, async () => {
        const client = getConvexAdminClient();
        await client.mutation(api.enterpriseLeads.deleteLead, { id: id as Id<'enterpriseLeads'> });
        return jsonResult({ success: true, deleted: id });
      }),
  );

  server.registerTool(
    'diagnostic_funnel',
    {
      title: 'Career diagnostic funnel',
      description:
        'Career diagnostic funnel by traffic source (UTM source, else referral, else direct): started and completed ' +
        '(anonymous counters), leads (distinct emails that submitted) and paid (leads whose email has an active paid ' +
        'plan now), for the last `days` days.',
      inputSchema: { days: z.number().int().min(1).max(90).optional().describe('Window in days (default 30).') },
      annotations: { readOnlyHint: true },
    },
    ({ days }) =>
      runTool(async () => jsonResult(await getConvexAdminClient().query(api.diagnosticFunnel.get, { days }))),
  );

  // Marketing sends must only reach subscribers with valid consent (newsletterEditions.previewAudience).
  server.registerTool(
    'diagnostic_leads_list',
    {
      title: 'List career diagnostic leads',
      description:
        'Career diagnostic (B2C lead magnet) leads: latest submission per email, newest first, with submission count, ' +
        'form version (short-v1/v2 or long-v1/v2; v2 is the same form with new wording), score/classification, origin, marketingOptIn (true only when the lead ticked ' +
        'the optional marketing box) and whether the email has an active paid plan. ' +
        'Long-form rows also carry secondBrake (money/english), salaryGap (euros a year) and freeText (P12). ' +
        'Only leads with marketingOptIn: true may receive marketing emails.',
      inputSchema: {
        segment: z
          .enum(SEGMENTS)
          .optional()
          .describe(
            'A Invisible, B Puerta equivocada, C Sin dirección, D Se cae al final, E Cómodo pero estancado, ' +
              'M Dinero sobre la mesa (short form only).',
          ),
        classification: z.enum(['hot', 'warm', 'cold']).optional().describe('Filter by lead temperature.'),
        source: z
          .string()
          .max(100)
          .optional()
          .describe(
            'Filter by funnel source, case-insensitive: the utm_source, a referring network (linkedin.com, its label "(referral: linkedin.com)" or any of its hosts) or "(direct)".',
          ),
        formVersion: z
          .enum(['short-v1', 'short-v2', 'long-v1', 'long-v2'])
          .optional()
          .describe('Filter by exact form version.'),
        form: z.enum(['short', 'long']).optional().describe('Filter by form, every version.'),
        marketingOptIn: z
          .boolean()
          .optional()
          .describe('true: only leads who opted in to marketing emails; false: only those who did not.'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ segment, classification, source, formVersion, form, marketingOptIn }) =>
      runAudited(
        'diagnostic_leads_list',
        { segment, classification, source, formVersion, form, marketingOptIn },
        async () => {
          const client = getConvexAdminClient();
          const { leads } = await client.query(api.careerDiagnosticLeads.list, {
            segment,
            classification,
            source,
            formVersion,
            form,
            marketingOptIn,
          });
          return jsonResult(leads);
        },
      ),
  );

  server.registerTool(
    'diagnostic_leads_update',
    {
      title: 'Update a career diagnostic lead',
      description:
        'Change the sales status and/or admin notes of one career diagnostic submission (the _id from ' +
        'diagnostic_leads_list). An empty adminNotes string clears the notes.',
      inputSchema: {
        id: z.string().describe('Convex careerDiagnosticLeads._id.'),
        status: z.enum(['new', 'contacted', 'won', 'lost']).optional().describe('New sales status.'),
        adminNotes: z
          .string()
          .max(CAREER_DIAGNOSTIC_LIMITS.adminNotes)
          .optional()
          .describe('Free-text admin notes (replaces the current notes).'),
      },
      annotations: { destructiveHint: true },
    },
    ({ id, status, adminNotes }) => {
      const fields = [...(status ? ['status'] : []), ...(adminNotes !== undefined ? ['adminNotes'] : [])];
      return runDestructive('diagnostic_leads_update', { id, fields }, async () => {
        if (fields.length === 0) throw new Error('Provide status or adminNotes to update');
        const client = getConvexAdminClient();
        await client.mutation(api.careerDiagnosticLeads.update, {
          id: id as Id<'careerDiagnosticLeads'>,
          status,
          adminNotes,
        });
        return jsonResult({ success: true, id, fields });
      });
    },
  );

  server.registerTool(
    'diagnostic_leads_delete',
    {
      title: 'Erase a career diagnostic lead',
      description:
        'GDPR erasure: permanently delete every career diagnostic submission for an email (normalized). ' +
        'Returns how many rows were deleted. Cannot be undone.',
      inputSchema: { email: z.string().min(1).max(CAREER_DIAGNOSTIC_LIMITS.email).describe('Lead email address.') },
      annotations: { destructiveHint: true },
    },
    // The audit row must not keep the address that is being erased.
    ({ email }) =>
      runDestructive('diagnostic_leads_delete', { action: 'erase_by_email' }, async () => {
        const client = getConvexAdminClient();
        const deleted = await client.mutation(api.careerDiagnosticLeads.deleteByEmail, { email });
        return jsonResult({ success: true, deleted });
      }),
  );
}
