import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { jsonResult, registerQueryTool, runDestructive } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';

/**
 * Runtime settings tools over `convex/lib/settingsRegistry.ts`: Convex refuses
 * unknown keys and values of the wrong type. Audit records contain keys only.
 */
export function registerContentTools(server: McpServer): void {
  registerQueryTool(
    server,
    'settings_get_all',
    {
      title: 'Get all settings',
      description:
        'Get every runtime setting with its effective value (stored or default): the upload and newsletter purge switches.',
    },
    api.settings.getAll,
  );

  server.registerTool(
    'settings_set',
    {
      title: 'Set a setting',
      description:
        'Set a single setting key to a JSON value (upsert). Only registered keys are accepted, with a value of their type.',
      inputSchema: {
        key: z.string().describe('Setting key, e.g. "cleanup.purgeUnreferencedUploads".'),
        value: z.unknown().describe('New value (any JSON type).'),
      },
      annotations: { destructiveHint: true },
    },
    ({ key, value }) =>
      runDestructive('settings_set', { key }, async () => {
        const client = getConvexAdminClient();
        await client.mutation(api.settings.set, { key, value });
        return jsonResult({ success: true, key, value });
      }),
  );

  server.registerTool(
    'settings_set_many',
    {
      title: 'Set multiple settings',
      description:
        'Atomically apply a batch of runtime setting upserts. Only registered keys are accepted, each with a value of its type.',
      inputSchema: {
        settings: z
          .array(
            z.object({
              key: z.string().min(1).max(200).describe('Runtime setting key.'),
              value: z.unknown().describe('New JSON value.'),
            }),
          )
          .min(1)
          .max(100)
          .describe('Settings to upsert in one operation.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ settings }) =>
      runDestructive('settings_set_many', { keys: settings.map(({ key }) => key) }, async () => {
        const keys = settings.map(({ key }) => key);
        if (new Set(keys).size !== keys.length) {
          throw new Error('Setting keys must be unique within one batch');
        }
        const client = getConvexAdminClient();
        await client.mutation(api.settings.setMultiple, { settings });
        return jsonResult({ success: true, updated: settings.length, keys });
      }),
  );

  server.registerTool(
    'settings_reset',
    {
      title: 'Reset a setting',
      description: 'Delete one stored override so the canonical default value becomes effective again.',
      inputSchema: {
        key: z.string().min(1).max(200).describe('Runtime setting key to reset.'),
      },
      annotations: { destructiveHint: true },
    },
    ({ key }) =>
      runDestructive('settings_reset', { key }, async () => {
        const client = getConvexAdminClient();
        await client.mutation(api.settings.reset, { key });
        return jsonResult({ success: true, key, reset: true });
      }),
  );
}
