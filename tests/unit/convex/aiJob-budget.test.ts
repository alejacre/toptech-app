// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { executeAiCall, type AiCallParams } from '../../../convex/aiJob';
import {
  IMAGE_FETCH_BUDGET_MS,
  STUCK_JOB_TIMEOUT_MS,
  extraCallBudget,
  worstCaseJobRuntimeMs,
} from '../../../convex/lib/aiJobs/budget';
import { AI_JOB_TYPES } from '../../../src/lib/constants/ai-job-types';
import { MODELS_BY_TIER } from '../../../src/lib/constants/ai-models';
import { emptyReply, recordingAdapter } from './_ai-adapter-stub';

const params = (type: string): AiCallParams => ({
  type,
  systemPrompt: 'system',
  userMessage: JSON.stringify([{ type: 'text', text: 'user' }]),
  toolDefinition: JSON.stringify({ name: 'submit', description: '', input_schema: { type: 'object' } }),
  toolChoiceType: 'tool',
  toolChoiceName: 'submit',
  model: MODELS_BY_TIER.haiku,
  maxTokens: 100,
  temperature: 0,
});

describe('AI job runtime budget', () => {
  it.each(AI_JOB_TYPES)('a %s job that uses every call it may make still ends before the watchdog', async (type) => {
    // No tool payload, ever: the job spends its whole extra-call budget and fails.
    const recorder = recordingAdapter(emptyReply());
    await executeAiCall(params(type), { adapter: recorder.adapter }).catch(() => undefined);

    expect(recorder.calls()).toBe(1 + extraCallBudget(type));
    // Each request may time out once per transport attempt it is allowed.
    const callsMs = recorder.requests.reduce((sum, request) => sum + request.timeoutMs * (1 + request.maxRetries), 0);
    expect(IMAGE_FETCH_BUDGET_MS + callsMs).toBeLessThanOrEqual(worstCaseJobRuntimeMs(type));
    expect(worstCaseJobRuntimeMs(type)).toBeLessThan(STUCK_JOB_TIMEOUT_MS);
  });

  it('gives Resume Builder one more extra call than the other types', () => {
    expect(extraCallBudget('resumeBuilder')).toBe(2);
    expect(extraCallBudget('cvRoast')).toBe(1);
  });
});
