/**
 * Provider adapters for the model A/B harness.
 *
 * Both adapters take the SAME `AiJobParams` the production prompt builders
 * emit, so the comparison is over models, not over prompts. Each returns the
 * parsed tool payload plus token usage and latency.
 *
 * Not production code: this lives under scripts/ and is excluded from the
 * tsconfig build. The OpenAI mapping here is the reference for a future
 * provider adapter if the A/B justifies one.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { AiJobParams } from '../../src/lib/ai/client';
import { supportsSamplingParams } from '../../src/lib/constants/ai-models';

export interface CallResult {
  output: Record<string, unknown> | null;
  /** Why no tool payload came back, when output is null. */
  failure?: string;
  /** Hit the output-token ceiling. Production doubles max_tokens and retries. */
  truncated: boolean;
  inputTokens: number;
  outputTokens: number;
  ms: number;
}

type ToolDefinition = {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
};

/**
 * A bench id may carry a reasoning effort as `<model>@<effort>` (for example
 * `gpt-6.1-sol@low`), so two efforts of one model are scored as separate rows.
 * Without the suffix no effort is sent and the model runs its default, which is
 * what production does.
 */
export function splitModelId(id: string): { model: string; effort?: string } {
  const [model, effort] = id.split('@');
  return { model, effort: effort || undefined };
}

function parseTool(params: AiJobParams): ToolDefinition {
  return JSON.parse(params.toolDefinition) as ToolDefinition;
}

type TextBlock = { type: 'text'; text: string };
type ImageBlock = { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };

function parseContent(params: AiJobParams): Array<TextBlock | ImageBlock> {
  return JSON.parse(params.userMessage) as Array<TextBlock | ImageBlock>;
}

/**
 * Anthropic, on plain `fetch`.
 *
 * The SDK is no longer a dependency of this repo: the product runs on OpenAI with
 * no fallback. Claude stays reachable from the bench, because comparing against
 * the model you left is the only way to tell whether leaving was right, and a
 * bench with no baseline is just a number.
 */
export async function callAnthropic(model: string, params: AiJobParams): Promise<CallResult> {
  const tool = parseTool(params);
  const started = Date.now();
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY ?? '',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: params.maxTokens,
        ...(supportsSamplingParams(model) && { temperature: params.temperature }),
        system: params.systemPrompt,
        tools: [tool],
        tool_choice:
          params.toolChoiceType === 'tool' && params.toolChoiceName
            ? { type: 'tool', name: params.toolChoiceName }
            : { type: 'any' },
        messages: [{ role: 'user', content: parseContent(params) }],
      }),
      signal: AbortSignal.timeout(180_000),
    });
    const ms = Date.now() - started;
    const body = (await res.json()) as {
      error?: { message?: string; type?: string };
      stop_reason?: string;
      content?: Array<{ type?: string; input?: Record<string, unknown> }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const inputTokens = body.usage?.input_tokens ?? 0;
    const outputTokens = body.usage?.output_tokens ?? 0;
    const truncated = body.stop_reason === 'max_tokens';
    if (body.error) {
      return {
        output: null,
        failure: `api: ${res.status} ${JSON.stringify(body).slice(0, 400)}`,
        truncated,
        inputTokens,
        outputTokens,
        ms,
      };
    }
    const toolUse = body.content?.find((block) => block.type === 'tool_use');
    if (!toolUse?.input) {
      return {
        output: null,
        failure: `no tool_use (stop=${body.stop_reason ?? 'unknown'})`,
        truncated,
        inputTokens,
        outputTokens,
        ms,
      };
    }
    return { output: toolUse.input, truncated, inputTokens, outputTokens, ms };
  } catch (err) {
    return {
      output: null,
      failure: `transport: ${err instanceof Error ? err.message.slice(0, 400) : String(err)}`,
      truncated: false,
      inputTokens: 0,
      outputTokens: 0,
      ms: Date.now() - started,
    };
  }
}

/**
 * OpenAI **Responses** API with a forced function call.
 *
 * Chat Completions is not an option: `gpt-5.6-luna` rejects function tools there
 * ("Function tools with reasoning_effort are not supported ... use /v1/responses").
 * Differences from the Anthropic path that a real adapter must carry:
 * - tools are FLAT (`{type:'function', name, parameters}`), not nested under `function`
 * - `tool_choice` is `{type:'function', name}`
 * - the system prompt is `instructions`, not a system message
 * - content parts are `input_text` / `input_image`, and images take a data URI
 * - the payload arrives as a JSON STRING on a `function_call` output item
 * - `max_output_tokens` replaces `max_tokens`, and reasoning models reject `temperature`
 */
export async function callOpenAI(benchId: string, params: AiJobParams): Promise<CallResult> {
  const { model, effort } = splitModelId(benchId);
  const tool = parseTool(params);
  const content = parseContent(params).map((block) =>
    block.type === 'text'
      ? { type: 'input_text' as const, text: block.text }
      : {
          type: 'input_image' as const,
          image_url: `data:${block.source.media_type};base64,${block.source.data}`,
          detail: 'auto' as const,
        },
  );

  const started = Date.now();
  try {
    const res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        ...(effort && { reasoning: { effort } }),
        instructions: params.systemPrompt,
        input: [{ role: 'user', content }],
        max_output_tokens: params.maxTokens,
        tools: [
          {
            type: 'function',
            name: tool.name,
            description: tool.description,
            parameters: tool.input_schema,
            strict: false,
          },
        ],
        tool_choice: { type: 'function', name: tool.name },
      }),
      signal: AbortSignal.timeout(300_000),
    });
    const ms = Date.now() - started;
    const body = (await res.json()) as {
      error?: { message?: string; type?: string };
      status?: string;
      incomplete_details?: { reason?: string };
      output?: Array<{ type?: string; name?: string; arguments?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const inputTokens = body.usage?.input_tokens ?? 0;
    const outputTokens = body.usage?.output_tokens ?? 0;
    // The Anthropic analogue of stop_reason === 'max_tokens'.
    const truncated = body.incomplete_details?.reason === 'max_output_tokens';
    if (body.error) {
      return {
        output: null,
        failure: `api: ${body.error.type}: ${String(body.error.message).slice(0, 200)}`,
        truncated,
        inputTokens,
        outputTokens,
        ms,
      };
    }

    const call = body.output?.find((item) => item.type === 'function_call' && item.name === tool.name);
    if (!call?.arguments) {
      const why = body.incomplete_details?.reason ?? body.status ?? 'unknown';
      const kinds = (body.output ?? []).map((item) => item.type).join(',');
      return {
        output: null,
        failure: `no function_call (status=${why}, output=[${kinds}])`,
        truncated,
        inputTokens,
        outputTokens,
        ms,
      };
    }
    try {
      return {
        output: JSON.parse(call.arguments) as Record<string, unknown>,
        truncated,
        inputTokens,
        outputTokens,
        ms,
      };
    } catch {
      return {
        output: null,
        failure: 'function arguments were not valid JSON',
        truncated,
        inputTokens,
        outputTokens,
        ms,
      };
    }
  } catch (err) {
    return {
      output: null,
      failure: `transport: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`,
      truncated: false,
      inputTokens: 0,
      outputTokens: 0,
      ms: Date.now() - started,
    };
  }
}

/**
 * Published prices per million tokens, uncached input, short context. Checked
 * 2026-11-24 on developers.openai.com and platform.claude.com.
 */
export const PRICES: Record<string, { in: number; out: number }> = {
  'claude-haiku-4-5-20251001': { in: 1, out: 5 },
  'claude-sonnet-5': { in: 2, out: 10 },
  // Up to 100K input tokens; above that $0.50 / $2.50.
  'claude-haiku-5-5': { in: 0.1, out: 0.5 },
  'gpt-5.6-luna': { in: 0.2, out: 1.2 },
  'gpt-5.6-terra': { in: 2, out: 12 },
  'gpt-5.6-sol': { in: 4, out: 20 },
  'gpt-6-luna': { in: 0.1, out: 0.5 },
  'gpt-6.1-sol': { in: 2, out: 10 },
  'gpt-6.1-terra': { in: 1, out: 5 },
  'gpt-6.2-sol': { in: 2, out: 10 },
  'gpt-6.2-astra': { in: 8, out: 40 },
  // Cross-family judge for the pairwise bench.
  'claude-opus-5-5': { in: 4, out: 20 },
};

export type ProviderKey = 'ANTHROPIC_API_KEY' | 'OPENAI_API_KEY';

export const keyForModel = (model: string): ProviderKey =>
  model.startsWith('claude') ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY';

/**
 * Load only the provider keys a run needs: from the checkout's `.env.local`, then
 * from its Convex deployment env. `MODEL_AB_CHECKOUT` lets a worktree borrow the
 * keys of the main checkout (its `.env.local` and its configured Convex project)
 * without copying them. Injecting the whole `.env.local` would also export
 * CONVEX_DEPLOYMENT with its trailing comment, which breaks the Convex CLI fallback.
 */
export function loadProviderKeys(requiredKeys: readonly ProviderKey[]): void {
  const checkout = process.env.MODEL_AB_CHECKOUT ?? '.';
  try {
    for (const line of readFileSync(`${checkout}/.env.local`, 'utf8').split('\n')) {
      const match = line.match(/^([A-Z_]+)=(.*)$/);
      if (!match || !(requiredKeys as readonly string[]).includes(match[1]) || process.env[match[1]]) continue;
      process.env[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
    }
  } catch {
    /* optional */
  }
  for (const key of requiredKeys) {
    if (process.env[key]) continue;
    try {
      process.env[key] = execFileSync('bunx', ['convex', 'env', 'get', key], {
        encoding: 'utf8',
        cwd: checkout,
      }).trim();
    } catch {
      /* reported by the caller */
    }
  }
}

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICES[splitModelId(model).model];
  if (!p) return 0;
  return (inputTokens / 1_000_000) * p.in + (outputTokens / 1_000_000) * p.out;
}
