/**
 * Calls the live-feedback coach exactly like /api/mock-interview/voice/coach:
 * same builders, model, streaming request and parameters.
 */
import { modelForTier } from '../../src/lib/constants/ai-models';
import {
  buildVoiceCoachInput,
  buildVoiceCoachInstructions,
  type VoiceCoachInput,
} from '../../src/lib/ai/prompts/mock-interview/voice-coach';
import { apiKey } from './openai';

export const COACH_MODEL = modelForTier('haiku');
/** gpt-6-luna, USD per 1M tokens (uncached input priced at the cache-write rate). */
const PRICE = { in: 0.125, cached: 0.01, out: 0.5 };

export interface CoachTip {
  turn: number;
  question: string;
  answer: string;
  text: string;
  /** From the end of the candidate's speech. */
  transcriptReadyMs?: number;
  firstTokenMs?: number;
  totalMs?: number;
  usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };
  usd: number;
  error?: string;
}

interface StreamEvent {
  type?: string;
  delta?: string;
  response?: { usage?: CoachTip['usage'] };
}

export async function streamCoachTip(
  input: VoiceCoachInput,
  t0: number,
): Promise<Pick<CoachTip, 'text' | 'firstTokenMs' | 'totalMs' | 'usage' | 'usd' | 'error'>> {
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: COACH_MODEL,
      stream: true,
      store: false,
      reasoning: { effort: 'low' },
      max_output_tokens: 400,
      instructions: buildVoiceCoachInstructions(input),
      input: buildVoiceCoachInput(input),
    }),
  }).catch((err: unknown) => String(err));
  if (typeof res === 'string' || !res.ok || !res.body) {
    return { text: '', usd: 0, error: typeof res === 'string' ? res : `status ${res.status}` };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let firstTokenMs: number | undefined;
  let usage: CoachTip['usage'];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary: number;
    while ((boundary = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const line = frame.split('\n').find((entry) => entry.startsWith('data: '));
      if (!line) continue;
      let event: StreamEvent;
      try {
        event = JSON.parse(line.slice(6)) as StreamEvent;
      } catch {
        continue;
      }
      if (event.type === 'response.output_text.delta' && event.delta) {
        firstTokenMs ??= Date.now() - t0;
        text += event.delta;
      } else if (event.type === 'response.completed') {
        usage = event.response?.usage;
      }
    }
  }
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0;
  const usd =
    (((usage?.input_tokens ?? 0) - cached) * PRICE.in +
      cached * PRICE.cached +
      (usage?.output_tokens ?? 0) * PRICE.out) /
    1e6;
  return { text: text.trim(), firstTokenMs, totalMs: Date.now() - t0, usage, usd };
}
