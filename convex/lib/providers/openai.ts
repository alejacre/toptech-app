import { reasoningEffortForModel, supportsSamplingParams } from '../../../src/lib/constants/ai-models';
import { assertAiEnabled, isAiDisabledError } from '../../../src/lib/ai/kill-switch';
import {
  ProviderCallError,
  type ContentPart,
  type ProviderRequest,
  type ProviderResponse,
  type ProviderUsage,
} from './types';

/**
 * Every OpenAI model call the product makes from its own key: the tool-shaped
 * adapter behind `executeAiCall` (`callOpenAI`) and the plain-text completion
 * of session titles and the assistant (`completeOpenAiText`). Both go through
 * one request core, which owns what every call must do the same way:
 *
 * - the kill switch, checked before anything is sent;
 * - `OPENAI_API_KEY`;
 * - `store: false`: every request carries CVs, LinkedIn text, salaries, cover
 *   letters or a summary of a user's session, so none may be kept as a stored
 *   response at OpenAI. Nothing here reads one back;
 * - the registry's sampling rules: reasoning models reject a non-default
 *   `temperature` with a 400, and `reasoning.effort` is the measured setting
 *   (ADR 0014) or absent;
 * - the billed `usage`.
 *
 * On the **Responses** API: Chat Completions is not an option, `gpt-5.6-luna`
 * rejects function tools there ("Function tools with reasoning_effort are not
 * supported ... use /v1/responses"). Hand-rolled `fetch` rather than the
 * `openai` package; the only thing an SDK would add is automatic retries, and
 * the callers set those themselves.
 *
 * Tool calls differ from Anthropic's wire shape, all of it in this file: tools
 * are flat (`{ type: 'function', name, parameters }`), `tool_choice` is
 * `{ type: 'function', name }`, the system prompt is `instructions`, content
 * parts are `input_text` / `input_image` with a data URI, the payload arrives
 * as a JSON string on a `function_call` output item, and
 * `incomplete_details.reason` replaces `stop_reason`. `strict` is always false:
 * OpenAI's strict mode requires every property to be required, and CV Roast
 * has four optional ones. Every measurement behind the migration was taken this
 * way, so the save-shape check in the caller is what replaces the guarantee.
 */

interface ResponsesBody {
  error?: { message?: string; type?: string };
  status?: string;
  incomplete_details?: { reason?: string };
  output_text?: string;
  output?: Array<{
    type?: string;
    name?: string;
    arguments?: string;
    content?: Array<{ type?: string; text?: string }>;
  }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

interface ResponsesCall {
  model: string;
  systemPrompt: string;
  content: ContentPart[];
  maxTokens: number;
  /** The caller's tuned value; sent only to a model the registry says accepts it. */
  temperature: number;
  timeoutMs: number;
}

function requestBody(call: ResponsesCall): Record<string, unknown> {
  const effort = reasoningEffortForModel(call.model);
  return {
    model: call.model,
    instructions: call.systemPrompt,
    input: [
      {
        role: 'user',
        content: call.content.map((part) =>
          part.type === 'text'
            ? { type: 'input_text' as const, text: part.text }
            : {
                type: 'input_image' as const,
                image_url: `data:${part.mediaType};base64,${part.base64}`,
                detail: 'auto' as const,
              },
        ),
      },
    ],
    max_output_tokens: call.maxTokens,
    store: false,
    ...(supportsSamplingParams(call.model) && { temperature: call.temperature }),
    ...(effort && { reasoning: { effort } }),
  };
}

/** A rate limit or a server-side failure: the same request can succeed later. */
function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/** A network failure or a timeout (AbortSignal.timeout raises TimeoutError). */
function transportFailure(error: unknown): ProviderCallError {
  const message = error instanceof Error ? error.message : String(error);
  return new ProviderCallError(`OpenAI request failed: ${message}`, true);
}

function usageOf(parsed: ResponsesBody): ProviderUsage {
  return { inputTokens: parsed.usage?.input_tokens ?? 0, outputTokens: parsed.usage?.output_tokens ?? 0 };
}

/**
 * One POST to the Responses API. Throws a `ProviderCallError` for a transport
 * failure, an API error or a non-OK status, carrying what the reply billed.
 */
async function postResponses(body: Record<string, unknown>, timeoutMs: number): Promise<ResponsesBody> {
  assertAiEnabled();
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY not configured in Convex');

  let res: Response;
  try {
    res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw transportFailure(error);
  }

  let parsed: ResponsesBody;
  try {
    parsed = (await res.json()) as ResponsesBody;
  } catch (error) {
    // A gateway error page is not JSON; a body cut by the timeout is a transport failure.
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    if (timedOut) throw transportFailure(error);
    throw new ProviderCallError(`OpenAI HTTP ${res.status}`, isRetryableStatus(res.status));
  }
  if (parsed.error) {
    throw new ProviderCallError(
      `OpenAI ${res.status} ${parsed.error.type ?? ''}: ${parsed.error.message ?? 'unknown error'}`,
      isRetryableStatus(res.status),
      usageOf(parsed),
    );
  }
  if (!res.ok) {
    throw new ProviderCallError(`OpenAI HTTP ${res.status}`, isRetryableStatus(res.status), usageOf(parsed));
  }
  return parsed;
}

/**
 * The tool-call adapter. Only a rate limit, a server error, or a network
 * failure or timeout is retried (`request.maxRetries` times); a 4xx or a reply
 * without the function call would fail the same way again.
 */
export async function callOpenAI(request: ProviderRequest): Promise<ProviderResponse> {
  const body = {
    ...requestBody(request),
    tools: [
      {
        type: 'function',
        name: request.tool.name,
        description: request.tool.description,
        parameters: request.tool.parameters,
        strict: false,
      },
    ],
    ...(request.forceToolName
      ? { tool_choice: { type: 'function', name: request.forceToolName } }
      : { tool_choice: 'required' }),
  };

  // What the discarded attempts billed travels with the outcome, success or not.
  const billed: ProviderUsage = { inputTokens: 0, outputTokens: 0 };
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = toolResponse(await postResponses(body, request.timeoutMs), request.tool.name);
      return {
        ...response,
        usage: {
          inputTokens: billed.inputTokens + response.usage.inputTokens,
          outputTokens: billed.outputTokens + response.usage.outputTokens,
        },
      };
    } catch (error) {
      // The kill switch, flipped between attempts, is a refusal and not a provider failure.
      if (isAiDisabledError(error)) throw error;
      const failure =
        error instanceof ProviderCallError
          ? error
          : new ProviderCallError(error instanceof Error ? error.message : String(error), false);
      billed.inputTokens += failure.usage.inputTokens;
      billed.outputTokens += failure.usage.outputTokens;
      if (!failure.retryable || attempt >= request.maxRetries) {
        throw new ProviderCallError(failure.message, failure.retryable, { ...billed });
      }
    }
  }
}

function toolResponse(parsed: ResponsesBody, toolName: string): ProviderResponse {
  const usage = usageOf(parsed);
  const truncated = parsed.incomplete_details?.reason === 'max_output_tokens';
  const call = parsed.output?.find((item) => item.type === 'function_call' && item.name === toolName);
  if (!call?.arguments) {
    // A truncated response legitimately has no function call: the caller doubles
    // the ceiling and re-asks, so this must not be reported as a hard failure.
    if (truncated) return { toolInput: null, truncated, usage };
    const stopReason = parsed.incomplete_details?.reason ?? parsed.status ?? 'unknown';
    const kinds = (parsed.output ?? []).map((item) => item.type ?? '?').join(',');
    // Billed, and a repeat of the same request is no more likely to call the tool.
    throw new ProviderCallError(
      `OpenAI returned no function_call (status=${stopReason}, output=[${kinds}])`,
      false,
      usage,
    );
  }

  try {
    return { toolInput: JSON.parse(call.arguments) as Record<string, unknown>, truncated, usage };
  } catch {
    // Not a transport problem: the model produced something. Report it as an
    // absent payload so the caller runs its correction retry.
    return { toolInput: null, truncated, usage };
  }
}

/**
 * One short plain-text completion, with no tool and no retry. `onUsage` hears
 * what the call billed whenever OpenAI answered, even with no usable text.
 */
export async function completeOpenAiText(
  request: {
    model: string;
    systemPrompt: string;
    userPrompt: string;
    maxTokens: number;
    temperature: number;
    timeoutMs: number;
  },
  onUsage?: (usage: ProviderUsage) => void,
): Promise<string> {
  let parsed: ResponsesBody;
  try {
    parsed = await postResponses(
      requestBody({ ...request, content: [{ type: 'text', text: request.userPrompt }] }),
      request.timeoutMs,
    );
  } catch (error) {
    if (error instanceof ProviderCallError && error.usage.inputTokens + error.usage.outputTokens > 0) {
      onUsage?.(error.usage);
    }
    throw error;
  }
  if (parsed.usage) onUsage?.(usageOf(parsed));
  // `output_text` is the convenience field; fall back to walking the parts.
  const text =
    parsed.output_text ??
    parsed.output?.flatMap((item) => item.content ?? []).find((part) => part.type === 'output_text')?.text;
  if (!text) throw new Error('OpenAI returned no text');
  return text;
}
