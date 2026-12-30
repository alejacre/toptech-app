// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callOpenAI } from '../../../convex/lib/providers/openai';
import { isAiDisabledError } from '../../../src/lib/ai/kill-switch';

const request = {
  model: 'gpt-6-luna',
  systemPrompt: 'system',
  content: [{ type: 'text' as const, text: 'CV' }],
  tool: { name: 'submit', description: '', parameters: { type: 'object' } },
  forceToolName: 'submit',
  maxTokens: 100,
  temperature: 0,
  timeoutMs: 5_000,
  maxRetries: 2,
};

describe('callOpenAI', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('stops with the kill switch refusal, not a provider failure, when it is turned on between attempts', async () => {
    fetchMock.mockImplementation(async () => {
      vi.stubEnv('AI_DISABLED', 'true');
      return new Response(JSON.stringify({ error: { type: 'server_error', message: 'busy' } }), { status: 503 });
    });

    const error = await callOpenAI(request).catch((caught: unknown) => caught);

    expect(isAiDisabledError(error)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
