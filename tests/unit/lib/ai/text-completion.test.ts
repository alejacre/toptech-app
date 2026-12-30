// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { completeText } from '@/lib/ai/text-completion';

const options = {
  model: 'gpt-6-luna',
  systemPrompt: 'system',
  userPrompt: 'Contexto: CV Roast de un perfil backend',
  maxTokens: 600,
  temperature: 0.5,
  timeoutMs: 5_000,
};

describe('completeText', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ output_text: 'Backend con garra' }), { status: 200 }));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('asks OpenAI not to store the request', async () => {
    await expect(completeText(options)).resolves.toBe('Backend con garra');

    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.store).toBe(false);
  });

  it('sends the reasoning effort the registry pins, and none for a model without one', async () => {
    // Two calls: each needs its own response body.
    fetchMock.mockImplementation(
      async () => new Response(JSON.stringify({ output_text: 'Backend con garra' }), { status: 200 }),
    );
    await completeText({ ...options, model: 'gpt-6.2-sol' });
    await completeText(options);

    const [paid, free] = fetchMock.mock.calls.map(
      (call) => JSON.parse((call[1] as RequestInit).body as string) as Record<string, unknown>,
    );
    expect(paid.reasoning).toEqual({ effort: 'low' });
    expect('reasoning' in free).toBe(false);
  });

  it('makes no call when the AI kill switch is on', async () => {
    vi.stubEnv('AI_DISABLED', 'true');

    await expect(completeText(options)).rejects.toThrow('AI_DISABLED');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
