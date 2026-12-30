// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { goodbyeEvents } from '@/lib/voice-interview/realtime';
import { deriveSetupDefaults } from '@/components/voice-interview/lib/setup-defaults';
import { VOICE_INTERVIEW_LANGUAGES } from '../../../../convex/lib/voiceInterviewValidators';

function goodbyeCue(language: (typeof VOICE_INTERVIEW_LANGUAGES)[number]): string {
  const item = goodbyeEvents('call_1', language)[1] as { item: { content: { text: string }[] } };
  return item.item.content[0].text;
}

describe('voice interview language', () => {
  it('asks for the spoken goodbye in the interview language, Castilian for Spanish', () => {
    expect(goodbyeCue('es')).toContain('in Spanish (Spain):');
    expect(goodbyeCue('en')).toContain('in English:');
    expect(goodbyeCue('fr')).toContain('in French:');
    expect(goodbyeCue('it')).toContain('in Italian:');
  });

  it('starts the setup in the app locale when Convex accepts it, else in Spanish', () => {
    for (const language of VOICE_INTERVIEW_LANGUAGES) {
      expect(deriveSetupDefaults({ locale: language }).language).toBe(language);
    }
    expect(deriveSetupDefaults({ locale: 'pt' }).language).toBe('es');
  });
});
