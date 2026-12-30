import { createHash } from 'node:crypto';
import { AI_DISABLED_CODE, isAiDisabled } from '@/lib/ai/kill-switch';
import { VOICE_COACH_MODEL } from '@/lib/constants/ai-models';

/**
 * The voice routes' OpenAI calls: minting the Realtime call and streaming one
 * coach tip. This module owns the API key, the kill switch and
 * `store: false`; the routes never call OpenAI themselves. Convex hangs calls
 * up on its own (`voiceInterviews.hangup`).
 */

const OPENAI_API = 'https://api.openai.com/v1';

/** Why OpenAI cannot be called now: no key configured, or the kill switch is on. */
export type VoiceAiUnavailable = 'NO_KEY' | typeof AI_DISABLED_CODE;

export function voiceAiUnavailable(): VoiceAiUnavailable | null {
  if (!process.env.OPENAI_API_KEY) return 'NO_KEY';
  if (isAiDisabled()) return AI_DISABLED_CODE;
  return null;
}

function apiKey(): string {
  const unavailable = voiceAiUnavailable();
  if (unavailable) throw new Error(`OpenAI unavailable: ${unavailable}`);
  return process.env.OPENAI_API_KEY as string;
}

/** OpenAI's abuse monitoring sees a stable hash per user, never the email itself. */
function safetyIdentifier(email: string): string {
  return createHash('sha256').update(`toptech:${email.toLowerCase()}`).digest('hex').slice(0, 32);
}

/**
 * Creates the WebRTC call for the browser's SDP offer. Returns the call id and
 * the SDP answer, or null when OpenAI refused or could not be reached.
 */
export async function createRealtimeCall(input: {
  sdp: string;
  session: Record<string, unknown>;
  userEmail: string;
}): Promise<{ callId: string; sdp: string } | null> {
  const form = new FormData();
  form.set('sdp', input.sdp);
  form.set('session', JSON.stringify(input.session));
  try {
    const response = await fetch(`${OPENAI_API}/realtime/calls`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey()}`, 'OpenAI-Safety-Identifier': safetyIdentifier(input.userEmail) },
      body: form,
    });
    if (!response.ok) {
      // Status only: the body can echo the prompt, which holds career data.
      console.error('[voice-interview] realtime call creation failed', response.status);
      return null;
    }
    const callId = response.headers.get('location')?.split('/').pop();
    const sdp = await response.text();
    return callId ? { callId, sdp } : null;
  } catch {
    console.error('[voice-interview] realtime call creation failed', 'network');
    return null;
  }
}

export interface CoachUsage {
  input: number;
  output: number;
}

interface StreamEvent {
  type?: string;
  delta?: string;
  response?: { usage?: { input_tokens?: number; output_tokens?: number } };
}

/**
 * Streams one coach tip as plain text. `onDone` runs once when the stream
 * ends for any reason (finished, cut off, broken, or the browser left) with
 * the text produced and the tokens OpenAI billed. Null when the request
 * itself failed: nothing was generated or billed.
 */
export async function streamCoachTip(input: {
  instructions: string;
  input: string;
  onDone: (text: string, usage: CoachUsage) => Promise<void>;
}): Promise<ReadableStream<Uint8Array> | null> {
  const upstream = await fetch(`${OPENAI_API}/responses`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: VOICE_COACH_MODEL,
      stream: true,
      store: false,
      reasoning: { effort: 'low' },
      max_output_tokens: 400,
      instructions: input.instructions,
      input: input.input,
    }),
  }).catch(() => null);
  if (!upstream?.ok || !upstream.body) {
    console.warn('[voice-coach] upstream failed', upstream?.status ?? 'network');
    return null;
  }

  const reader = upstream.body.getReader();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = '';
      let text = '';
      let usage: CoachUsage = { input: 0, output: 0 };
      try {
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
              text += event.delta;
              controller.enqueue(encoder.encode(event.delta));
            } else if (
              event.type === 'response.completed' ||
              event.type === 'response.incomplete' ||
              event.type === 'response.failed'
            ) {
              // A cut-off or failed response is billed too, and carries its usage.
              usage = {
                input: event.response?.usage?.input_tokens ?? 0,
                output: event.response?.usage?.output_tokens ?? 0,
              };
            }
          }
        }
      } catch {
        // A broken stream still keeps what it produced and what it billed.
      } finally {
        await input.onDone(text, usage);
        controller.close();
      }
    },
    cancel() {
      void reader.cancel();
    },
  });
}
