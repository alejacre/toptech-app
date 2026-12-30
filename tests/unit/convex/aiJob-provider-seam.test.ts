// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeAiCall, type AiCallParams } from '../../../convex/aiJob';
import { AI_JOB_ERRORS } from '../../../src/lib/constants/ai-job-errors';
import { MODELS_BY_TIER } from '../../../src/lib/constants/ai-models';

/**
 * The provider seam: the vendor's wire format and sampling rules live in the
 * adapter, and everything above it (retry budget, truncation re-ask,
 * correction loop) stays vendor-neutral. These tests pin the translation from
 * the stored Anthropic-shaped job row, because those rows outlive a provider
 * change and no adapter is allowed to know that history.
 */

const OPENAI_MODEL = MODELS_BY_TIER.sonnet;

const TOOL = {
  name: 'submit_analysis',
  description: 'Submit it',
  input_schema: { type: 'object', properties: { score: { type: 'number' } } },
  strict: true,
};

const TOOL_JSON = JSON.stringify(TOOL);

function params(model: string, overrides: Partial<AiCallParams> = {}): AiCallParams {
  return {
    // A type with no persisted AI shape, so these tests exercise dispatch and
    // translation only. The save-shape check has its own suite.
    type: 'extractJob',
    systemPrompt: 'system prompt',
    userMessage: JSON.stringify([
      { type: 'text', text: 'analiza esto' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAB' } },
    ]),
    toolDefinition: JSON.stringify(TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: TOOL.name,
    model,
    maxTokens: 1024,
    temperature: 0.4,
    ...overrides,
  };
}

interface Reply {
  ok: boolean;
  status: number;
  json: () => Promise<Record<string, unknown>>;
}

function openAiReply(body: Record<string, unknown>, status = 200): Reply {
  return { ok: status < 400, status, json: async () => body };
}

/** Recorded OpenAI requests, so assertions read a typed body instead of a tuple. */
const sentRequests: Array<{ url: string; body: Record<string, unknown> }> = [];

/**
 * Serve the given replies in order, repeating the last one. A thrown value
 * simulates a transport failure.
 */
function stubOpenAI(...replies: Array<Reply | Error>): void {
  let next = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: { body: string }) => {
      sentRequests.push({ url: String(url), body: JSON.parse(init.body) as Record<string, unknown> });
      const reply = replies[Math.min(next, replies.length - 1)];
      next += 1;
      if (reply instanceof Error) throw reply;
      return reply;
    }),
  );
}

function functionCall(args: Record<string, unknown>) {
  return {
    output: [{ type: 'function_call', name: TOOL.name, arguments: JSON.stringify(args) }],
    usage: { input_tokens: 11, output_tokens: 7 },
  };
}

describe('executeAiCall provider dispatch', () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'openai-test-key';
    sentRequests.length = 0;
  });

  afterEach(() => {
    delete process.env.OPENAI_API_KEY;
    vi.unstubAllGlobals();
  });

  it('sends the request to the Responses API', async () => {
    stubOpenAI(openAiReply(functionCall({ score: 42 })));

    const { result, modelUsed } = await executeAiCall(params(OPENAI_MODEL));

    expect(result).toEqual({ score: 42 });
    expect(modelUsed).toBe(OPENAI_MODEL);
    expect(sentRequests[0].url).toBe('https://api.openai.com/v1/responses');
  });

  it('translates the stored Anthropic-shaped row into the OpenAI request', async () => {
    stubOpenAI(openAiReply(functionCall({ score: 1 })));

    await executeAiCall(params(OPENAI_MODEL));

    const sent = sentRequests[0].body as {
      instructions: string;
      max_output_tokens: number;
      tool_choice: unknown;
      tools: Array<{ type: string; name: string; strict: boolean; parameters: unknown }>;
      input: Array<{ content: Array<Record<string, unknown>> }>;
    };
    // The system prompt is `instructions`, not a system message.
    expect(sent.instructions).toBe('system prompt');
    expect(sent.max_output_tokens).toBe(1024);
    expect(sent.tool_choice).toEqual({ type: 'function', name: TOOL.name });
    // Tools are flat, and `strict` is never forwarded: OpenAI's strict mode needs
    // every property required, which CV Roast cannot satisfy.
    expect(sent.tools[0]).toMatchObject({ type: 'function', name: TOOL.name, strict: false });
    expect(sent.tools[0].parameters).toEqual(TOOL.input_schema);
    // Content parts are input_text / input_image, and an image becomes a data URI.
    expect(sent.input[0].content[0]).toEqual({ type: 'input_text', text: 'analiza esto' });
    expect(sent.input[0].content[1]).toMatchObject({
      type: 'input_image',
      image_url: 'data:image/png;base64,AAAB',
    });
    // A reasoning model rejects temperature with a 400, so it must be absent.
    expect('temperature' in sent).toBe(false);
  });

  it('sends the reasoning effort the registry pins, and none for a model without one', async () => {
    stubOpenAI(openAiReply(functionCall({ score: 1 })));

    await executeAiCall(params(MODELS_BY_TIER.sonnet));
    await executeAiCall(params(MODELS_BY_TIER.haiku));

    expect(sentRequests[0].body.reasoning).toEqual({ effort: 'low' });
    expect('reasoning' in sentRequests[1].body).toBe(false);
  });

  it('asks OpenAI not to store the request, which carries CVs and career data', async () => {
    stubOpenAI(openAiReply(functionCall({ score: 1 })));

    await executeAiCall(params(OPENAI_MODEL));

    expect(sentRequests[0].body.store).toBe(false);
  });

  it('never forwards the tool strict flag, whatever the definition asked for', async () => {
    // OpenAI's strict mode requires every property to be required, which CV Roast's
    // four optional properties cannot satisfy, and every measurement behind the
    // migration was taken with it off. The flag survives on the stored definition
    // because rows outlive a provider change.
    stubOpenAI(openAiReply(functionCall({ score: 1 })));

    await executeAiCall(params(OPENAI_MODEL));

    const sent = sentRequests[0].body as { tools: Array<{ strict: boolean }> };
    expect(JSON.parse(TOOL_JSON).strict).toBe(true);
    expect(sent.tools[0].strict).toBe(false);
  });

  it('reads OpenAI truncation from incomplete_details and doubles the ceiling once', async () => {
    // The Anthropic analogue is stop_reason === 'max_tokens'. Mapping this wrong
    // costs CV Roast its only defence against a long CV.
    stubOpenAI(
      openAiReply({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }),
      openAiReply(functionCall({ score: 9 })),
    );

    const { result } = await executeAiCall(params(OPENAI_MODEL));

    expect(result).toEqual({ score: 9 });
    expect(sentRequests[0].body.max_output_tokens).toBe(1024);
    expect(sentRequests[1].body.max_output_tokens).toBe(2048);
  });

  it('fails with the too-long error when the doubled ceiling truncates again', async () => {
    const truncated = openAiReply({
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      output: [],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => truncated),
    );

    await expect(executeAiCall(params(OPENAI_MODEL))).rejects.toThrow(AI_JOB_ERRORS.cvTooLong);
  });

  it('treats unparseable function arguments as a missing payload and rerolls', async () => {
    stubOpenAI(
      openAiReply({
        output: [{ type: 'function_call', name: TOOL.name, arguments: '{"score": ' }],
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
      openAiReply(functionCall({ score: 5 })),
    );

    const { result } = await executeAiCall(params(OPENAI_MODEL));

    expect(result).toEqual({ score: 5 });
    expect(sentRequests).toHaveLength(2);
  });

  it('surfaces an OpenAI API error instead of returning an empty result', async () => {
    stubOpenAI(openAiReply({ error: { type: 'invalid_request_error', message: 'bad tool' } }, 400));

    await expect(executeAiCall(params(OPENAI_MODEL), { allowExtraRetries: false })).rejects.toThrow(/bad tool/);
  });

  it('does not retry a 4xx request error, which would fail the same way again', async () => {
    stubOpenAI(
      openAiReply({ error: { type: 'invalid_request_error', message: 'bad tool' } }, 400),
      openAiReply(functionCall({ score: 1 })),
    );

    await expect(executeAiCall(params(OPENAI_MODEL))).rejects.toThrow(/bad tool/);
    expect(sentRequests).toHaveLength(1);
  });

  it.each([
    ['a rate limit', openAiReply({ error: { type: 'rate_limit_exceeded', message: 'slow down' } }, 429)],
    ['a server error', openAiReply({ error: { type: 'server_error', message: 'oops' } }, 500)],
    ['a network failure', new TypeError('fetch failed')],
    ['a timeout', Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })],
  ])('retries %s once', async (_label, failure) => {
    stubOpenAI(failure, openAiReply(functionCall({ score: 9 })));

    const { result } = await executeAiCall(params(OPENAI_MODEL));

    expect(result).toEqual({ score: 9 });
    expect(sentRequests).toHaveLength(2);
  });

  it('does not retry a reply without the function call, and still reports what it billed', async () => {
    stubOpenAI(
      openAiReply({
        status: 'completed',
        output: [{ type: 'message' }],
        usage: { input_tokens: 40, output_tokens: 9 },
      }),
      openAiReply(functionCall({ score: 1 })),
    );
    const seen: Array<{ model: string; inputTokens: number; outputTokens: number }> = [];

    await expect(executeAiCall(params(OPENAI_MODEL), { onUsage: (call) => seen.push(call) })).rejects.toThrow(
      /no function_call/,
    );

    expect(sentRequests).toHaveLength(1);
    expect(seen).toEqual([{ model: OPENAI_MODEL, inputTokens: 40, outputTokens: 9 }]);
  });

  it('adds the usage of an attempt the adapter retried to the call that succeeded', async () => {
    stubOpenAI(
      openAiReply(
        { error: { type: 'server_error', message: 'oops' }, usage: { input_tokens: 5, output_tokens: 2 } },
        500,
      ),
      openAiReply(functionCall({ score: 3 })),
    );
    const seen: Array<{ model: string; inputTokens: number; outputTokens: number }> = [];

    await executeAiCall(params(OPENAI_MODEL), { onUsage: (call) => seen.push(call) });

    expect(seen).toEqual([{ model: OPENAI_MODEL, inputTokens: 16, outputTokens: 9 }]);
  });
});
