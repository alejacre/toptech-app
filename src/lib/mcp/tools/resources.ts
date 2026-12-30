import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { jsonResult, registerQueryTool, runAudited, runDestructive } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';

export function registerResourcesTools(server: McpServer): void {
  registerQueryTool(
    server,
    'resources_list',
    {
      title: 'List downloadable resources',
      description: 'All resource files with slug, metadata, download count, visibility, and current file URL.',
    },
    api.resourceFiles.listAdmin,
  );

  server.registerTool(
    'resources_get_upload_url',
    {
      title: 'Issue a resource upload URL',
      description:
        'Return a short-lived Convex upload URL. POST the file bytes to that URL, then pass the returned storageId to resources_create or resources_replace_file.',
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    () =>
      runAudited('resources_get_upload_url', {}, async () => {
        const client = getConvexAdminClient();
        return jsonResult({ uploadUrl: await client.mutation(api.resourceFiles.generateUploadUrl, {}) });
      }),
  );

  server.registerTool(
    'resources_create',
    {
      title: 'Create downloadable resource',
      description: 'Create resource metadata after uploading its file with resources_get_upload_url.',
      inputSchema: {
        slug: z.string().min(1).max(200),
        title: z.string().min(1).max(300),
        description: z.string().min(1).max(1000),
        longDescription: z.string().max(10000).optional(),
        category: z.enum(['cv', 'cover', 'guide', 'tool']),
        storageId: z.string().describe('storageId returned by the Convex file upload endpoint.'),
        fileName: z.string().min(1).max(500),
        features: z.array(z.string().min(1).max(300)).max(50).optional(),
      },
      annotations: { destructiveHint: true },
    },
    ({ storageId, ...args }) =>
      runDestructive(
        'resources_create',
        { slug: args.slug, category: args.category, featureCount: args.features?.length ?? 0 },
        async () => {
          const client = getConvexAdminClient();
          const id = await client.mutation(api.resourceFiles.createResource, {
            ...args,
            fileId: storageId as Id<'_storage'>,
          });
          return jsonResult({ success: true, id, slug: args.slug });
        },
      ),
  );

  server.registerTool(
    'resources_replace_file',
    {
      title: 'Replace a resource file',
      description:
        'Replace a resource file with an already uploaded storageId. The prior storage object is permanently deleted.',
      inputSchema: {
        slug: z.string().min(1).max(200),
        storageId: z.string().describe('storageId returned by the Convex file upload endpoint.'),
        fileName: z.string().min(1).max(500),
      },
      annotations: { destructiveHint: true },
    },
    ({ slug, storageId, fileName }) =>
      runDestructive('resources_replace_file', { slug }, async () => {
        const client = getConvexAdminClient();
        await client.mutation(api.resourceFiles.updateFile, {
          slug,
          fileId: storageId as Id<'_storage'>,
          fileName,
        });
        return jsonResult({ success: true, slug, replaced: true });
      }),
  );

  server.registerTool(
    'resources_delete',
    {
      title: 'Delete downloadable resource',
      description: 'Permanently delete a resource record and its stored file.',
      inputSchema: { slug: z.string().min(1).max(200) },
      annotations: { destructiveHint: true },
    },
    ({ slug }) =>
      runDestructive('resources_delete', { slug }, async () => {
        const client = getConvexAdminClient();
        await client.mutation(api.resourceFiles.deleteResource, { slug });
        return jsonResult({ success: true, deleted: slug });
      }),
  );

  server.registerTool(
    'resources_set_downloads',
    {
      title: 'Set resource download count',
      description: 'Set the visible download counter for a resource to an exact non-negative value.',
      inputSchema: {
        slug: z.string().min(1).max(200),
        downloads: z.number().int().nonnegative(),
      },
      annotations: { destructiveHint: true },
    },
    ({ slug, downloads }) =>
      runDestructive('resources_set_downloads', { slug, downloads }, async () => {
        const client = getConvexAdminClient();
        await client.mutation(api.resourceFiles.updateDownloads, { slug, downloads });
        return jsonResult({ success: true, slug, downloads });
      }),
  );

  server.registerTool(
    'resources_toggle_visibility',
    {
      title: 'Toggle resource visibility',
      description: 'Show or hide a resource by slug. Hidden resources do not appear on the public page.',
      inputSchema: { slug: z.string().min(1).max(200) },
      annotations: { destructiveHint: true },
    },
    ({ slug }) =>
      runDestructive('resources_toggle_visibility', { slug }, async () => {
        const client = getConvexAdminClient();
        await client.mutation(api.resourceFiles.toggleVisibility, { slug });
        return jsonResult({ success: true, slug, toggled: true });
      }),
  );
}
