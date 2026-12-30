import { apiKey, PRICES, TTS_MODEL } from './openai';

export const SAMPLE_RATE = 24000;
export const BYTES_PER_SECOND = SAMPLE_RATE * 2;

const VOICE_INSTRUCTIONS: Record<string, string> = {
  es: 'Speak natural Spanish from Spain, like a job candidate answering an interviewer: calm, conversational, with natural pauses.',
  en: 'Speak natural English, like a job candidate answering an interviewer: calm, conversational, with natural pauses.',
  fr: 'Speak natural French from France, like a job candidate answering an interviewer: calm, conversational.',
  it: 'Speak natural Italian, like a job candidate answering an interviewer: calm, conversational.',
};

/** PCM16 mono 24 kHz little-endian, plus the estimated $ cost. */
export async function synthesize(
  text: string,
  voice: string,
  accentLanguage: string,
): Promise<{ pcm: Buffer; seconds: number; usd: number }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: TTS_MODEL,
        voice,
        input: text,
        instructions: VOICE_INSTRUCTIONS[accentLanguage] ?? VOICE_INSTRUCTIONS.en,
        response_format: 'pcm',
      }),
    });
    if (res.ok) {
      const pcm = Buffer.from(await res.arrayBuffer());
      const seconds = pcm.length / BYTES_PER_SECOND;
      const usd = (text.length / 4) * (PRICES.tts.textIn / 1e6) + (seconds / 60) * PRICES.tts.perAudioMinute;
      return { pcm, seconds, usd };
    }
    const body = await res.text();
    if (attempt >= 3 || (res.status < 500 && res.status !== 429))
      throw new Error(`tts ${res.status}: ${body.slice(0, 300)}`);
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
}
