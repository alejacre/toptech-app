/**
 * Hosted ASR via OpenAI's transcription endpoint.
 *
 * Shared by the public transcribeAudio action (#1) and the offline ASR eval
 * action (#3). Pure transport: takes an audio Blob, returns the transcript and
 * the measured latency. Throws on misconfig/failure so callers decide how to
 * degrade. Only imported from 'use node' Convex actions (relies on global
 * fetch / FormData / Blob).
 *
 * The model is `gpt-transcribe`: `whisper-1` shuts down on 2027-02-26, and it
 * was the last OpenAI model with segment timestamps (`gpt-transcribe` rejects
 * `verbose_json`). So `segments` is always empty now; the fluency metrics (#2)
 * take their timing from the speech intervals the browser measures while
 * recording (`src/lib/ai/utils/speech-intervals.ts`). The module keeps its name
 * so stored rows and imports stay stable.
 *
 * Uses the same OPENAI_API_KEY as the TTS feature (#4).
 */

import { assertAiEnabled } from '../../src/lib/ai/kill-switch';

const OPENAI_TRANSCRIBE_URL = 'https://api.openai.com/v1/audio/transcriptions';
const TRANSCRIPTION_MODEL = 'gpt-transcribe';
// OpenAI's hard limit is 25 MB; ~10 min of opus is well under.
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
// The language hint is ISO-639-1; our app locales already match.
const SUPPORTED_LANGUAGES = new Set(['es', 'en', 'fr', 'it']);

/**
 * Map a recorded blob's MIME type to a filename extension. OpenAI's
 * transcription endpoint infers the audio format from the upload filename, so
 * a Safari recording (audio/mp4) must NOT be sent as ".webm" or it is
 * rejected/mis-decoded.
 */
function filenameForMimeType(mimeType: string): string {
  const base = mimeType.split(';')[0].trim().toLowerCase();
  const ext =
    {
      'audio/webm': 'webm',
      'audio/ogg': 'ogg',
      'audio/mp4': 'mp4',
      'audio/mpeg': 'mp3',
      'audio/mpga': 'mp3',
      'audio/wav': 'wav',
      'audio/x-wav': 'wav',
      'audio/m4a': 'm4a',
      'audio/x-m4a': 'm4a',
    }[base] ?? 'webm';
  return `audio.${ext}`;
}

export interface WhisperSegment {
  start: number;
  end: number;
  text: string;
}

export interface WhisperTranscription {
  transcript: string;
  /** Always empty since `gpt-transcribe`; kept so callers and stored rows keep their shape. */
  segments: WhisperSegment[];
  latencyMs: number;
  /** Audio length OpenAI billed, in seconds (`usage.seconds`), when reported. */
  durationSeconds?: number;
}

interface TranscriptionResponse {
  text?: string;
  usage?: { type?: string; seconds?: number };
}

/**
 * Transcribe an audio blob with `gpt-transcribe`.
 *
 * @param audioBlob - Audio captured from MediaRecorder (webm/opus or similar).
 * @param locale - App locale; forwarded as the language hint when supported.
 * @throws if OPENAI_API_KEY is unset, the blob is empty/oversized, or the API fails.
 */
export async function transcribeAudioBlob(audioBlob: Blob, locale: string): Promise<WhisperTranscription> {
  // Kill switch. Callers already degrade on a throw: onboarding
  // keeps the browser's Web Speech transcript.
  assertAiEnabled();
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY not configured in Convex');

  if (audioBlob.size === 0) throw new Error('Audio blob is empty');
  if (audioBlob.size > MAX_AUDIO_BYTES) {
    throw new Error(`Audio too large: ${audioBlob.size} bytes (max ${MAX_AUDIO_BYTES})`);
  }

  const form = new FormData();
  // Filename extension must match the blob's real format (Safari = mp4, not webm)
  // so OpenAI infers the codec correctly.
  form.append('file', audioBlob, filenameForMimeType(audioBlob.type));
  form.append('model', TRANSCRIPTION_MODEL);
  // `gpt-transcribe` accepts only json or text: no segment timestamps.
  form.append('response_format', 'json');
  if (SUPPORTED_LANGUAGES.has(locale)) {
    form.append('language', locale);
  }

  const startedAt = Date.now();
  const res = await fetch(OPENAI_TRANSCRIBE_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  const latencyMs = Date.now() - startedAt;

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Transcription failed (${res.status}): ${detail.slice(0, 200)}`);
  }

  const data = (await res.json()) as TranscriptionResponse;
  const billedSeconds = data.usage?.type === 'duration' ? data.usage.seconds : undefined;

  return {
    transcript: (data.text ?? '').trim(),
    segments: [],
    latencyMs,
    ...(typeof billedSeconds === 'number' && Number.isFinite(billedSeconds) ? { durationSeconds: billedSeconds } : {}),
  };
}
