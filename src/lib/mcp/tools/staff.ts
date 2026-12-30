import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { jsonResult, registerQueryTool, runDestructive } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';

const optionalText = z.string().min(1).max(500).optional();

export function registerStaffTools(server: McpServer): void {
  registerQueryTool(
    server,
    'staff_list',
    {
      title: 'List testimonials',
      description: 'List landing-page testimonials in display order, including inactive entries.',
    },
    api.staff.list,
  );

  server.registerTool(
    'staff_create',
    {
      title: 'Create testimonial',
      description: 'Create a new testimonial at the end of the display order.',
      inputSchema: {
        quote: z.string().min(1).max(5000),
        name: z.string().min(1).max(300),
        role: z.string().min(1).max(300),
        company: optionalText,
        image: z.string().min(1).max(2000).optional(),
        isActive: z.boolean(),
      },
      annotations: { destructiveHint: true },
    },
    (args) =>
      runDestructive(
        'staff_create',
        { isActive: args.isActive, hasCompany: args.company !== undefined, hasImage: args.image !== undefined },
        async () => {
          const client = getConvexAdminClient();
          const id = await client.mutation(api.staff.create, args);
          return jsonResult({ success: true, id });
        },
      ),
  );

  server.registerTool(
    'staff_update',
    {
      title: 'Update testimonial',
      description: 'Update testimonial copy, attribution, image, or active visibility.',
      inputSchema: {
        id: z.string().describe('Convex staff._id.'),
        quote: z.string().min(1).max(5000).optional(),
        name: z.string().min(1).max(300).optional(),
        role: z.string().min(1).max(300).optional(),
        company: optionalText,
        image: z.string().min(1).max(2000).optional(),
        isActive: z.boolean().optional(),
      },
      annotations: { destructiveHint: true },
    },
    ({ id, ...updates }) =>
      runDestructive(
        'staff_update',
        {
          id,
          fields: Object.entries(updates)
            .filter(([, value]) => value !== undefined)
            .map(([key]) => key),
        },
        async () => {
          if (Object.values(updates).every((value) => value === undefined)) {
            throw new Error('Provide at least one testimonial field to update');
          }
          const client = getConvexAdminClient();
          await client.mutation(api.staff.update, { id: id as Id<'staff'>, ...updates });
          return jsonResult({ success: true, id });
        },
      ),
  );

  server.registerTool(
    'staff_delete',
    {
      title: 'Delete testimonial',
      description: 'Permanently delete one testimonial.',
      inputSchema: { id: z.string().describe('Convex staff._id.') },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      runDestructive('staff_delete', { id }, async () => {
        const client = getConvexAdminClient();
        await client.mutation(api.staff.remove, { id: id as Id<'staff'> });
        return jsonResult({ success: true, deleted: id });
      }),
  );

  server.registerTool(
    'staff_reorder',
    {
      title: 'Reorder testimonials',
      description: 'Replace testimonial display order with the exact ordered id list.',
      inputSchema: {
        ids: z.array(z.string()).min(1).max(200).describe('All staff ids in the desired order.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ ids }) =>
      runDestructive('staff_reorder', { count: ids.length }, async () => {
        const client = getConvexAdminClient();
        await client.mutation(api.staff.reorder, { ids: ids as Id<'staff'>[] });
        return jsonResult({ success: true, reordered: ids.length });
      }),
  );
}
