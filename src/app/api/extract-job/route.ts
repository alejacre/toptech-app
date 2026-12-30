import { NextResponse } from 'next/server';
import { withRateLimit, withUserRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { extractJobInputSchema, loadJobPostingContent } from '@/lib/server/job-posting-content';
import { prepareExtractJob, SUB_STEP_ROUTES, SUB_STEP_TIER } from '@/lib/api/sub-step-ai-jobs';

export const maxDuration = 10;

const MISSING_INPUT = 'Provide url or text';

const handler = createAiJobRoute({
  jobType: 'extractJob',
  schema: extractJobInputSchema,
  tier: SUB_STEP_TIER,
  // The client reads these codes, not copy.
  invalidRequest: (message) =>
    NextResponse.json(
      { success: false, error: message === MISSING_INPUT ? MISSING_INPUT : 'Invalid request body' },
      { status: 400 },
    ),
  jobErrorMessage: 'extraction_failed',
  loadContext: async (_auth, data) => {
    const loaded = await loadJobPostingContent(data);
    if (!('error' in loaded)) return { content: loaded.content };
    return loaded.error === 'unsafe_url'
      ? NextResponse.json({ success: false, error: 'URL no permitida' }, { status: 400 })
      : NextResponse.json({ success: false, error: 'fetch_failed' }, { status: 422 });
  },
  buildJobParams: (_data, context) => prepareExtractJob(context.content).params,
});

// Per IP, then per user: the user bucket is shared with the user MCP tool for this route.
export const POST = withRateLimit(withAuth(withUserRateLimit(handler, undefined, SUB_STEP_ROUTES.extractJob)));
