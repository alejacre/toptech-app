// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routing } from '@/i18n/routing';
import { transcribeAudioBlob } from '../../../convex/lib/whisper';

describe('transcribeAudioBlob', () => {
  let sentForm: FormData | undefined;

  beforeEach(() => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        sentForm = init.body as FormData;
        return new Response(JSON.stringify({ text: 'ok', segments: [] }), { status: 200 });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    sentForm = undefined;
  });

  // Without the hint the model auto-detects the language, and short answers in
  // one Romance language can come back transcribed as another.
  it.each(routing.locales)('sends %s as the language hint', async (locale) => {
    await transcribeAudioBlob(new Blob(['audio'], { type: 'audio/webm' }), locale);
    expect(sentForm?.get('language')).toBe(locale);
  });

  // whisper-1 shuts down on 2027-02-26; gpt-transcribe rejects verbose_json and
  // timestamps, so the request asks for plain json and the segments are empty.
  it('asks gpt-transcribe for json and reports the billed seconds with no segments', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        sentForm = init.body as FormData;
        return new Response(
          JSON.stringify({ text: ' Hola. ', languages: [{ code: 'es' }], usage: { type: 'duration', seconds: 7 } }),
          { status: 200 },
        );
      }),
    );

    const result = await transcribeAudioBlob(new Blob(['audio'], { type: 'audio/mp4' }), 'es');

    expect(sentForm?.get('model')).toBe('gpt-transcribe');
    expect(sentForm?.get('response_format')).toBe('json');
    expect(sentForm?.has('timestamp_granularities[]')).toBe(false);
    expect((sentForm?.get('file') as File).name).toBe('audio.mp4');
    expect(result).toMatchObject({ transcript: 'Hola.', segments: [], durationSeconds: 7 });
  });

  it('sends nothing to OpenAI when the AI kill switch is on', async () => {
    vi.stubEnv('AI_DISABLED', 'true');

    await expect(transcribeAudioBlob(new Blob(['audio'], { type: 'audio/webm' }), 'es')).rejects.toThrow('AI_DISABLED');
    expect(sentForm).toBeUndefined();
  });
});
