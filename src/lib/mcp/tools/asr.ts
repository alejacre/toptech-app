import type { McpServer } from '@modelcontextprotocol/server';
import { getConvexAdminClient } from '../convex-client';
import { jsonResult, registerQueryTool, runDestructive } from '../tool-helpers';
import { api } from '../../../../convex/_generated/api';

export function registerAsrTools(server: McpServer): void {
  registerQueryTool(
    server,
    'asr_eval_results',
    {
      title: 'ASR evaluation results',
      description: 'Read the labeled ASR sample results, aggregate word-error rate, latency, and failures.',
    },
    api.asrEvalQueries.getEvalResults,
  );

  server.registerTool(
    'asr_eval_run',
    {
      title: 'Run ASR evaluation',
      description:
        'Re-transcribe every labeled ASR sample with hosted Whisper, persist per-sample results, and return aggregate WER and latency. This consumes external API capacity.',
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    () =>
      runDestructive('asr_eval_run', {}, async () => {
        const client = getConvexAdminClient();
        return jsonResult(await client.action(api.asrEval.runAsrEval, {}));
      }),
  );
}
