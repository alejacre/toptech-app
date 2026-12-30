import { completeOpenAiText } from '../../../convex/lib/providers/openai';

/**
 * One short, plain-text completion, with no tool call (session titles). The
 * request itself (kill switch, key, `store: false`,
 * the registry's sampling rules, usage) is the shared OpenAI module's
 * (`convex/lib/providers/openai.ts`), the same one the AI jobs call through.
 *
 * Throws on any failure; the caller treats a title as optional.
 */
export async function completeText(options: {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
  /** The tokens the call billed, reported whenever OpenAI answered, even with no usable text. */
  onUsage?: (usage: { model: string; inputTokens: number; outputTokens: number }) => void;
}): Promise<string> {
  const { onUsage, ...request } = options;
  return completeOpenAiText(request, (usage) => onUsage?.({ model: request.model, ...usage }));
}
