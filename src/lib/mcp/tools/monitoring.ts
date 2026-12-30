import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { fetchClarity, type ClarityDimension } from '../clarity-client';
import { jsonResult, runTool } from '../tool-helpers';

const DIMENSIONS: [ClarityDimension, ...ClarityDimension[]] = [
  'Browser',
  'Device',
  'Country/Region',
  'OS',
  'Source',
  'Medium',
  'Campaign',
  'Channel',
  'URL',
];

const dimension = z.enum(DIMENSIONS);

/**
 * Microsoft Clarity traffic + UX-signal tool. Clarity caps lookback at 3 days
 * and accepts up to three grouping dimensions.
 */
export function registerMonitoringTools(server: McpServer): void {
  server.registerTool(
    'clarity_traffic',
    {
      title: 'Clarity traffic & UX signals',
      description:
        'Fetch Microsoft Clarity live insights (traffic, engagement time, scroll depth, dead/rage clicks, script errors) grouped by up to three dimensions over the last 1-3 days.',
      inputSchema: {
        days: z.number().int().optional().describe('Lookback window, 1-3 days (default 3); clamped to that range.'),
        dimension1: dimension.optional().describe('Primary grouping dimension (default URL).'),
        dimension2: dimension.optional().describe('Second grouping dimension.'),
        dimension3: dimension.optional().describe('Third grouping dimension.'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ days, dimension1, dimension2, dimension3 }) =>
      runTool(async () => {
        const data = await fetchClarity({ days, dimension1, dimension2, dimension3 });
        return jsonResult(data);
      }),
  );
}
