/**
 * Shared plumbing for the voice eval: API key, prices, cost ledger and a
 * small Responses API helper. The key comes from OPENAI_API_KEY or .env.local and is never logged.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
export const EVIDENCE_DIR = process.env.VOICE_EVAL_OUT ?? path.resolve(ROOT, '../voice-eval-output');
const LEDGER = path.join(EVIDENCE_DIR, 'ledger.jsonl');

export const BUDGET_STOP_USD = Number(process.env.VOICE_EVAL_BUDGET_STOP ?? 13);

let cachedKey: string | null = null;
export function apiKey(): string {
  if (cachedKey) return cachedKey;
  if (process.env.OPENAI_API_KEY) return (cachedKey = process.env.OPENAI_API_KEY.trim());
  const env = readFileSync(path.join(ROOT, '.env.local'), 'utf8');
  const m = env.match(/^OPENAI_API_KEY=(.*)$/m);
  if (!m) throw new Error('OPENAI_API_KEY missing in .env.local');
  cachedKey = m[1].trim().replace(/^["']|["']$/g, '');
  return cachedKey;
}

export const CANDIDATE_MODEL = process.env.VOICE_EVAL_CANDIDATE_MODEL ?? 'gpt-5.6-terra';
export const JUDGE_MODEL = process.env.VOICE_EVAL_JUDGE_MODEL ?? 'gpt-5.6-terra';
export const TTS_MODEL = 'gpt-4o-mini-tts';

/** USD per 1M tokens (developers.openai.com/api/docs/pricing, checked 2026-10-08). */
export const PRICES = {
  realtime: { audioIn: 32, audioCached: 0.4, textIn: 4, textCached: 0.4, audioOut: 64, textOut: 24 },
  // gpt-realtime-2.1-mini: audio 10 in / 20 out, text 0.60 in / 2.40 out; cached input at the same
  // 1/80 (audio) and 1/10 (text) ratios as the full model.
  realtimeMini: { audioIn: 10, audioCached: 0.125, textIn: 0.6, textCached: 0.06, audioOut: 20, textOut: 2.4 },
  // gpt-4o-transcribe: audio input 6, text input 2.5, output 10.
  transcribe: { audioIn: 6, textIn: 2.5, out: 10 },
  // gpt-5.6-terra: uncached input priced at the cache-write rate (2.5) to stay conservative.
  text: { in: 2.5, cached: 0.2, out: 12 },
  // gpt-4o-mini-tts returns no usage: $0.60/1M text in, ~$0.015 per minute of audio out.
  tts: { textIn: 0.6, perAudioMinute: 0.015 },
};

export interface RealtimeUsage {
  input_tokens?: number;
  output_tokens?: number;
  input_token_details?: {
    text_tokens?: number;
    audio_tokens?: number;
    image_tokens?: number;
    cached_tokens?: number;
    cached_tokens_details?: { text_tokens?: number; audio_tokens?: number; image_tokens?: number };
  };
  output_token_details?: { text_tokens?: number; audio_tokens?: number };
}

export interface RealtimeCost {
  audioIn: number;
  audioCached: number;
  textIn: number;
  textCached: number;
  audioOut: number;
  textOut: number;
}

export function emptyRealtimeCost(): RealtimeCost {
  return { audioIn: 0, audioCached: 0, textIn: 0, textCached: 0, audioOut: 0, textOut: 0 };
}

/** Adds one response.done usage to running token counts (not dollars). */
export function addRealtimeTokens(acc: RealtimeCost, u: RealtimeUsage): void {
  const d = u.input_token_details ?? {};
  const c = d.cached_tokens_details ?? {};
  const cachedAudio = c.audio_tokens ?? 0;
  const cachedText = c.text_tokens ?? (d.cached_tokens ?? 0) - cachedAudio;
  acc.audioIn += (d.audio_tokens ?? 0) - cachedAudio;
  acc.audioCached += cachedAudio;
  acc.textIn += (d.text_tokens ?? 0) - cachedText;
  acc.textCached += cachedText;
  acc.audioOut += u.output_token_details?.audio_tokens ?? 0;
  acc.textOut += u.output_token_details?.text_tokens ?? 0;
}

export function realtimePrices(model: string): typeof PRICES.realtime {
  return model.includes('-mini') ? PRICES.realtimeMini : PRICES.realtime;
}

export function realtimeUsd(t: RealtimeCost, model: string): RealtimeCost {
  const p = realtimePrices(model);
  const f = (n: number, price: number) => (n * price) / 1e6;
  return {
    audioIn: f(t.audioIn, p.audioIn),
    audioCached: f(t.audioCached, p.audioCached),
    textIn: f(t.textIn, p.textIn),
    textCached: f(t.textCached, p.textCached),
    audioOut: f(t.audioOut, p.audioOut),
    textOut: f(t.textOut, p.textOut),
  };
}

export function sum(o: object): number {
  return Object.values(o).reduce((a: number, b) => a + (typeof b === 'number' ? b : 0), 0);
}

export function textUsd(u: {
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: { cached_tokens?: number };
}): number {
  const cached = u.input_tokens_details?.cached_tokens ?? 0;
  const p = PRICES.text;
  return (((u.input_tokens ?? 0) - cached) * p.in + cached * p.cached + (u.output_tokens ?? 0) * p.out) / 1e6;
}

export function ledgerAdd(entry: { round: string; run?: string; category: string; usd: number; note?: string }): void {
  if (!existsSync(EVIDENCE_DIR)) mkdirSync(EVIDENCE_DIR, { recursive: true });
  appendFileSync(LEDGER, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
}

export function ledgerTotal(): number {
  if (!existsSync(LEDGER)) return 0;
  return readFileSync(LEDGER, 'utf8')
    .split('\n')
    .filter(Boolean)
    .reduce((a, l) => a + (JSON.parse(l).usd as number), 0);
}

export interface ResponsesResult {
  output_text?: string;
  output?: { type: string; content?: { type: string; text?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };
}

export async function responsesCall(body: Record<string, unknown>, retries = 3): Promise<ResponsesResult> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ store: false, ...body }),
    });
    if (res.ok) return (await res.json()) as ResponsesResult;
    const text = await res.text();
    if (attempt >= retries || (res.status < 500 && res.status !== 429)) {
      throw new Error(`responses ${res.status}: ${text.slice(0, 400)}`);
    }
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
}

export function outputText(resp: ResponsesResult): string {
  if (typeof resp.output_text === 'string') return resp.output_text;
  return (resp.output ?? [])
    .filter((o) => o.type === 'message')
    .flatMap((o) => o.content ?? [])
    .filter((c) => c.type === 'output_text')
    .map((c) => c.text ?? '')
    .join('');
}
