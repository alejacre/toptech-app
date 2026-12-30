/**
 * The provider-neutral shape of one model call.
 *
 * Everything above this seam — the truncation re-retry, the
 * correction loop, salary clamping, image rehydration — must not know which
 * vendor is serving the request. Everything below it is one adapter per vendor.
 *
 * Import-free by design so it can be bundled into Convex.
 */

/**
 * A message part. Deliberately not either vendor's wire format: Anthropic takes
 * `{ type: 'image', source: { type: 'base64', ... } }` and OpenAI takes
 * `{ type: 'input_image', image_url: 'data:...' }`, so a neutral part keeps that
 * difference inside the adapters.
 */
export type ContentPart = { type: 'text'; text: string } | { type: 'image'; mediaType: string; base64: string };

/** A single tool, described the way JSON Schema does, with no vendor nesting. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ProviderRequest {
  model: string;
  systemPrompt: string;
  content: ContentPart[];
  tool: ToolSpec;
  /** The tool name to force, or null to let the model pick among the tools given. */
  forceToolName: string | null;
  maxTokens: number;
  /** The job's tuned value; the adapter drops it for a model that rejects sampling parameters. */
  temperature: number;
  timeoutMs: number;
  /** Transport-level retries inside the adapter. Zero when the caller retries itself. */
  maxRetries: number;
}

export interface ProviderUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ProviderResponse {
  /** The parsed tool payload, or null when the model returned no tool call. */
  toolInput: Record<string, unknown> | null;
  /** The model hit the output ceiling. The caller doubles the ceiling and re-asks. */
  truncated: boolean;
  /** Everything this adapter call billed: the attempts its own retries discarded included. */
  usage: ProviderUsage;
}

/**
 * Adapters throw on transport and API errors rather than returning a failure
 * object, because the caller already treats an exception as "try the next model".
 */
export type ProviderAdapter = (request: ProviderRequest) => Promise<ProviderResponse>;

/**
 * What an adapter throws. `retryable` is true only for failures a repeat can
 * fix (rate limit, server error, network or timeout); `usage` is what the
 * failed attempts still billed, so the spend ledger counts them.
 */
export class ProviderCallError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly usage: ProviderUsage = { inputTokens: 0, outputTokens: 0 },
  ) {
    super(message);
    this.name = 'ProviderCallError';
  }
}

/** Tokens a failed provider call billed, when the error carries them. */
export function billedUsageOf(error: unknown): ProviderUsage | undefined {
  if (!(error instanceof ProviderCallError)) return undefined;
  return error.usage.inputTokens + error.usage.outputTokens > 0 ? error.usage : undefined;
}
