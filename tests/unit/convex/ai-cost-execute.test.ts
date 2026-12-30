// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeAiCall, executeSyncAiCall, type AiCallParams } from '../../../convex/aiJob';
import { createUsageTally } from '../../../convex/lib/aiSpend';
import { AI_JOB_ERRORS } from '../../../src/lib/constants/ai-job-errors';
import { MODELS_BY_TIER } from '../../../src/lib/constants/ai-models';
import { estimateCostUsd } from '../../../src/lib/constants/ai-models';
import { emptyReply, recordingAdapter, reply, truncatedReply } from './_ai-adapter-stub';

/**
 * Every model call reports the tokens it billed, retries
 * included, and the AI kill switch stops a call before any request is sent.
 */

const params: AiCallParams = {
  type: 'extractJob',
  systemPrompt: 'system',
  userMessage: JSON.stringify([{ type: 'text', text: 'user' }]),
  toolDefinition: JSON.stringify({ name: 'submit', description: '', input_schema: { type: 'object' } }),
  toolChoiceType: 'tool',
  toolChoiceName: 'submit',
  model: MODELS_BY_TIER.sonnet,
  maxTokens: 100,
  temperature: 0,
};

function usageReply(inputTokens: number, outputTokens: number) {
  return { ...reply({ ok: true }), usage: { inputTokens, outputTokens } };
}

describe('executeAiCall usage', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reports the tokens and cost of every call it made, the truncated one included', async () => {
    const recorder = recordingAdapter(
      { ...truncatedReply(), usage: { inputTokens: 1_000, outputTokens: 100 } },
      usageReply(1_000, 300),
    );

    const tally = createUsageTally();
    await executeAiCall(params, { adapter: recorder.adapter, onUsage: tally.add });
    const usage = tally.totals;

    expect(recorder.calls()).toBe(2);
    expect(usage.inputTokens).toBe(2_000);
    expect(usage.outputTokens).toBe(400);
    // gpt-6.2-sol (the paid tier, ADR 0014): USD 2 per million input, 10 per million output.
    expect(usage.costUsd).toBeCloseTo(0.008, 10);
  });

  it('reports the usage of a call that fails, through onUsage', async () => {
    const recorder = recordingAdapter({ ...truncatedReply(), usage: { inputTokens: 50, outputTokens: 100 } });
    const seen: Array<{ model: string; inputTokens: number; outputTokens: number }> = [];

    await expect(
      executeSyncAiCall(params, { adapter: recorder.adapter, onUsage: (call) => seen.push(call) }),
    ).rejects.toThrow(AI_JOB_ERRORS.cvTooLong);

    expect(seen).toEqual([{ model: MODELS_BY_TIER.sonnet, inputTokens: 50, outputTokens: 100 }]);
  });
});

describe('executeAiCall correction after a truncation', () => {
  it('re-asks the correction with the doubled ceiling the truncation retry needed', async () => {
    // Resume Builder has two extra calls: one doubles the ceiling, one corrects.
    const recorder = recordingAdapter(truncatedReply(), emptyReply(), emptyReply());

    await expect(executeAiCall({ ...params, type: 'resumeBuilder' }, { adapter: recorder.adapter })).rejects.toThrow(
      AI_JOB_ERRORS.malformedToolOutput,
    );

    expect(recorder.requests.map((request) => request.maxTokens)).toEqual([100, 200, 200]);
  });

  it('asks again after a truncated correction while calls remain', async () => {
    // Resume Builder has two extra calls: the first correction is cut off, so the second still runs.
    const recorder = recordingAdapter(emptyReply(), truncatedReply(), emptyReply());

    await expect(executeAiCall({ ...params, type: 'resumeBuilder' }, { adapter: recorder.adapter })).rejects.toThrow(
      AI_JOB_ERRORS.malformedToolOutput,
    );
    expect(recorder.calls()).toBe(3);
  });

  it('fails a truncated correction as too long, not as malformed output', async () => {
    const recorder = recordingAdapter(emptyReply(), truncatedReply());

    await expect(executeAiCall(params, { adapter: recorder.adapter })).rejects.toThrow(AI_JOB_ERRORS.cvTooLong);
    expect(recorder.calls()).toBe(2);
  });
});

describe('AI kill switch in executeAiCall', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('fails with AI_DISABLED and sends nothing when AI_DISABLED is "true"', async () => {
    vi.stubEnv('AI_DISABLED', 'true');
    const recorder = recordingAdapter(usageReply(1, 1));

    await expect(executeAiCall(params, { adapter: recorder.adapter })).rejects.toThrow(AI_JOB_ERRORS.aiDisabled);
    expect(recorder.calls()).toBe(0);
  });

  it('runs normally for any other value', async () => {
    vi.stubEnv('AI_DISABLED', 'false');
    const recorder = recordingAdapter(usageReply(1, 1));

    await executeAiCall(params, { adapter: recorder.adapter });
    expect(recorder.calls()).toBe(1);
  });
});

describe('estimateCostUsd', () => {
  it('prices a registry model from its own table', () => {
    // gpt-6-luna: USD 0.1 / 0.5 per million.
    expect(estimateCostUsd('gpt-6-luna', 1_000_000, 1_000_000)).toBeCloseTo(0.6, 10);
  });

  it('prices an unknown model at the most expensive registry rate, never at zero', () => {
    // gpt-5.6-sol is the dearest entry: USD 4 / 20 per million.
    expect(estimateCostUsd('some-retired-model', 1_000_000, 1_000_000)).toBeCloseTo(24, 10);
  });
});
