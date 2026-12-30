import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { api } from '../../../../convex/_generated/api';
import { getConvexAdminClient } from '../convex-client';
import { jsonResult, runDestructive, runTool } from '../tool-helpers';

export function registerOrganizationTools(server: McpServer): void {
  server.registerTool(
    'organizations_list',
    {
      title: 'List B2B organizations',
      description:
        'List TOPTECH B2B organizations with owner, status, active-member count, cohort count, and creation metadata.',
      inputSchema: {
        search: z
          .string()
          .optional()
          .describe('Case-insensitive substring to match against organization name, slug, or owner email.'),
        limit: z.number().int().positive().max(100).optional().describe('Maximum rows to return (default 50).'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ search, limit }) =>
      runTool(async () => {
        const client = getConvexAdminClient();
        const requestedLimit = limit ?? 50;
        const organizations = await client.query(api.admin.listOrganizations, {
          limit: search ? 100 : requestedLimit,
        });
        const needle = search?.trim().toLowerCase();
        const filtered = needle
          ? organizations.filter(
              (organization) =>
                organization.name.toLowerCase().includes(needle) ||
                organization.slug.toLowerCase().includes(needle) ||
                organization.owner.email?.toLowerCase().includes(needle),
            )
          : organizations;
        const page = filtered.slice(0, requestedLimit);
        return jsonResult({
          count: page.length,
          totalMatched: filtered.length,
          truncated: filtered.length > page.length,
          organizations: page,
        });
      }),
  );

  server.registerTool(
    'organizations_create',
    {
      title: 'Create a B2B organization',
      description:
        'Create an active B2B organization for an existing TOPTECH account. The account becomes the owner and receives an active org_admin membership.',
      inputSchema: {
        name: z.string().min(2).max(120).describe('Organization display name.'),
        slug: z
          .string()
          .min(3)
          .max(63)
          .regex(/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/)
          .describe('Unique lowercase slug using letters, numbers, and hyphens.'),
        ownerEmail: z.string().email().describe('Email of an existing TOPTECH account that will own the organization.'),
      },
      annotations: { destructiveHint: true },
    },
    (args) =>
      runDestructive('organizations_create', args, async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.mutation(api.admin.createOrganization, args));
      }),
  );
}
