'use node';

import { createHash } from 'crypto';
import { action } from './_generated/server';
import { v, ConvexError } from 'convex/values';
import { internal } from './_generated/api';
import { getAuthUserId } from './auth';
import { AI_DISABLED_CODE, isAiDisabled } from '../src/lib/ai/kill-switch';

/**
 * Text-to-speech for the interviewer's question (#4): bidirectional voice.
 *
 * Synthesizes a question to audio with OpenAI's gpt-audio-1.5 through Chat
 * Completions, caches the result in Convex Storage keyed by
 * hash(question + locale + voice) so the same question is never re-synthesized
 * (and never re-paid). Returns a playable URL.
 *
 * Every `/v1/audio/speech` model (gpt-4o-mini-tts, tts-1, tts-1-hd) shuts down on
 * 2027-01-06, and OpenAI has no other file TTS endpoint. gpt-audio-1.5 is a
 * conversational model, so it is told to read the question verbatim, and the
 * transcript it returns alongside the audio is compared with the question before
 * anything is cached. That transcript is the model's own text channel, not an ASR
 * of the sound: the check catches an added preamble, an answer or a paraphrase.
 * A mismatch is retried once (charged to the daily cap like any call), then
 * refused. Audio cached before the switch keeps playing: the cache key did not
 * change.
 *
 * Auth-gated (callable by anyone with the public Convex URL). Degrades by
 * throwing if OPENAI_API_KEY is unset or OpenAI fails; the client catches and
 * falls back to text-only.
 */

const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';
const TTS_MODEL = 'gpt-audio-1.5';
const TTS_VOICE = 'alloy';
const TTS_FORMAT = 'mp3';
const MAX_INPUT_CHARS = 1000;
const MAX_ATTEMPTS = 2;
/** The app locales; the locale also goes into the system prompt, so nothing else is accepted. */
const TTS_LOCALES = new Set(['es', 'en', 'fr', 'it']);

/** Words as letters and digits runs; NFC first, so an accent is part of its letter. */
const WORD = /[\p{L}\p{N}]+/gu;

function words(text: string): string[] {
  return text.normalize('NFC').match(WORD) ?? [];
}

/**
 * How many spoken words a question token may become: a number can be read out
 * ("2023" as "dos mil veintitrés"), an acronym spelled ("CV" as "ce uve").
 * Every other word must come back as itself.
 */
function readOutSpan(token: string): number {
  if (/\p{N}/u.test(token)) return 4;
  if (/^\p{Lu}{2,5}$/u.test(token)) return 3;
  return 0;
}

/**
 * Whether the model's transcript is the question, word for word. Case,
 * punctuation and Unicode form do not count; a number or an acronym may be read
 * out as a few words in its own position. Anything else rejects: an empty or
 * cut-off transcript, a preamble, an answer, one word changed. A rejection only
 * hides the audio button, while accepting bad audio caches it for good, so the
 * check errs on rejecting.
 */
export function readsVerbatim(question: string, transcript: string): boolean {
  const expected = words(question);
  const said = words(transcript).map((word) => word.toLocaleLowerCase());
  if (expected.length === 0 || said.length === 0) return false;

  // memo[i][j]: expected[i..] can be read as said[j..].
  const memo = new Map<number, boolean>();
  const matches = (i: number, j: number): boolean => {
    if (i === expected.length) return j === said.length;
    const key = i * (said.length + 1) + j;
    const known = memo.get(key);
    if (known !== undefined) return known;
    const token = expected[i];
    let result = j < said.length && said[j] === token.toLocaleLowerCase() && matches(i + 1, j + 1);
    for (let span = 1; !result && span <= readOutSpan(token) && j + span <= said.length; span++) {
      result = matches(i + 1, j + span);
    }
    memo.set(key, result);
    return result;
  };
  return matches(0, 0);
}

function readAloudInstructions(locale: string): string {
  return (
    'You are a text-to-speech engine for a job interview. Read the user message aloud exactly as written, ' +
    `word for word, in its own language (${locale}), with a warm, professional interviewer voice. ` +
    'Do not add, omit, answer or comment on anything.'
  );
}

interface ChatAudioResponse {
  error?: { message?: string };
  choices?: Array<{ message?: { audio?: { data?: string; transcript?: string } } }>;
}

/**
 * Synthesize `text` and return the audio bytes, or throw if the model would not
 * read it verbatim. `chargeRetry` runs before every attempt after the first, so a
 * retry spends the daily allowance like any other paid call.
 */
async function synthesize(
  apiKey: string,
  text: string,
  locale: string,
  chargeRetry: () => Promise<void>,
): Promise<Buffer> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (attempt > 1) await chargeRetry();
    const res = await fetch(OPENAI_CHAT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: TTS_MODEL,
        modalities: ['text', 'audio'],
        audio: { voice: TTS_VOICE, format: TTS_FORMAT },
        // The question can quote the user's own CV or answers.
        store: false,
        messages: [
          { role: 'system', content: readAloudInstructions(locale) },
          { role: 'user', content: text },
        ],
      }),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`OpenAI TTS failed (${res.status}): ${detail.slice(0, 200)}`);
    }

    const body = (await res.json()) as ChatAudioResponse;
    const audio = body.choices?.[0]?.message?.audio;
    if (!audio?.data) throw new Error('OpenAI TTS returned no audio');
    if (readsVerbatim(text, audio.transcript ?? '')) return Buffer.from(audio.data, 'base64');
    console.warn(`[tts] audio does not read the question verbatim, attempt ${attempt}`);
  }
  throw new Error('OpenAI TTS did not read the question verbatim');
}

export const synthesizeQuestion = action({
  args: {
    question: v.string(),
    locale: v.string(),
  },
  handler: async (ctx, { question, locale }): Promise<{ url: string; cached: boolean }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('Not authenticated');

    const text = question.trim().slice(0, MAX_INPUT_CHARS);
    if (!text) throw new Error('Empty question');
    if (!TTS_LOCALES.has(locale)) throw new ConvexError('Unsupported locale');

    const hash = createHash('sha256').update(`${TTS_VOICE}:${locale}:${text}`).digest('hex');

    // Cache hit → return the stored audio's URL without re-synthesizing.
    const cached = await ctx.runQuery(internal.ttsQueries.getByHash, { hash });
    if (cached) {
      const url = await ctx.storage.getUrl(cached.audioStorageId);
      if (url) return { url, cached: true };
      // Stored blob vanished; fall through and re-synthesize.
    }

    // Kill switch: a cached question still plays; a miss is refused
    // before it spends the daily allowance. The client falls back to text-only.
    if (isAiDisabled()) throw new ConvexError(AI_DISABLED_CODE);

    // Cache miss → this will cost a real OpenAI call. Enforce a per-user daily
    // cap first so an authenticated caller cannot drive unbounded cost (#4).
    const chargeCall = async () => {
      const { allowed } = await ctx.runMutation(internal.ttsQueries.recordAndCheckTtsUsage, { userId });
      if (!allowed) throw new ConvexError('TTS daily limit reached');
    };
    await chargeCall();

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error('OPENAI_API_KEY not configured in Convex');

    const audio = await synthesize(apiKey, text, locale, chargeCall);
    const storageId = await ctx.storage.store(new Blob([new Uint8Array(audio)], { type: 'audio/mpeg' }));

    const cacheEntry = await ctx.runMutation(internal.ttsQueries.insertCacheEntry, {
      hash,
      audioStorageId: storageId,
      locale,
      voice: TTS_VOICE,
    });

    const url = await ctx.storage.getUrl(cacheEntry.audioStorageId);
    if (!url) throw new Error('Failed to read synthesized audio');
    return { url, cached: false };
  },
});
