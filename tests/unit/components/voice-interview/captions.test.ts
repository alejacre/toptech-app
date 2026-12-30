// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  candidateTurnContext,
  captionsReducer,
  hasCandidateSpeech,
  initialCaptions,
  isAnalysableCall,
  toTranscript,
  visibleTurns,
  type CaptionsState,
} from '@/components/voice-interview/lib/captions';
import {
  VOICE_TRANSCRIPT_MAX_TURNS as TRANSCRIPT_MAX_TURNS,
  VOICE_TURN_MAX_CHARS as TRANSCRIPT_MAX_CHARS,
} from '../../../../convex/lib/voiceInterviewValidators';

type Event = Parameters<typeof captionsReducer>[1];

function run(events: Event[], from: CaptionsState = initialCaptions): CaptionsState {
  return events.reduce(captionsReducer, from);
}

const added = (id: string, role: string, previous: string | null, text?: string): Event => ({
  type: 'conversation.item.added',
  previous_item_id: previous,
  item: {
    id,
    type: 'message',
    role,
    content: text ? [{ type: 'input_text', text }] : [],
  },
});

describe('captionsReducer', () => {
  it('streams the interviewer transcript and settles on the final text', () => {
    const state = run([
      added('a1', 'assistant', null),
      { type: 'response.output_audio_transcript.delta', item_id: 'a1', delta: 'Hola, ' },
      { type: 'response.output_audio_transcript.delta', item_id: 'a1', delta: 'soy Marina' },
    ]);
    expect(state.turns).toEqual([{ id: 'a1', speaker: 'interviewer', text: 'Hola, soy Marina', final: false }]);

    const done = captionsReducer(state, {
      type: 'response.output_audio_transcript.done',
      item_id: 'a1',
      transcript: 'Hola, soy Marina.',
    });
    expect(done.turns[0]).toMatchObject({ text: 'Hola, soy Marina.', final: true });
  });

  it('keeps the conversation order when the candidate transcription arrives late', () => {
    const state = run([
      added('a1', 'assistant', null),
      { type: 'response.output_audio_transcript.done', item_id: 'a1', transcript: 'Háblame de ti.' },
      added('u1', 'user', 'a1'),
      added('a2', 'assistant', 'u1'),
      { type: 'response.output_audio_transcript.delta', item_id: 'a2', delta: 'Interesante.' },
      // The candidate's words are transcribed after the interviewer already replied.
      { type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: 'Soy ingeniera.' },
    ]);
    expect(visibleTurns(state).map((turn) => turn.id)).toEqual(['a1', 'u1', 'a2']);
    expect(state.turns[1]).toMatchObject({ speaker: 'candidate', text: 'Soy ingeniera.', final: true });
  });

  it('places a turn whose transcript arrived before its item event', () => {
    const state = run([
      added('a1', 'assistant', null),
      { type: 'conversation.item.input_audio_transcription.delta', item_id: 'u1', delta: 'Vale' },
      added('a2', 'assistant', 'u1'),
      added('u1', 'user', 'a1'),
    ]);
    expect(state.turns.map((turn) => turn.id)).toEqual(['a1', 'u1', 'a2']);
    expect(state.turns[1].text).toBe('Vale');
  });

  it('ignores system items such as time cues and the opening instruction', () => {
    const state = run([added('s1', 'system', null, '[Interview clock] two minutes left')]);
    expect(state.turns).toEqual([]);
  });

  it('shows a typed answer at once and does not duplicate it when the server echoes it', () => {
    const state = run([
      added('a1', 'assistant', null),
      { type: 'local.typed', id: 'typed_1', text: 'Prefiero escribirlo' },
      added('typed_1', 'user', 'a1', 'Prefiero escribirlo'),
    ]);
    expect(state.turns).toHaveLength(2);
    expect(state.turns[1]).toMatchObject({ id: 'typed_1', typed: true, final: true, text: 'Prefiero escribirlo' });
  });

  it('finalizes a candidate turn whose transcription failed without inventing text', () => {
    const state = run([
      added('u1', 'user', null),
      { type: 'conversation.item.input_audio_transcription.failed', item_id: 'u1' },
    ]);
    expect(state.turns[0]).toMatchObject({ final: true, text: '' });
    expect(visibleTurns(state)).toEqual([]);
  });

  it('returns the same state for unrelated events', () => {
    const state = run([added('a1', 'assistant', null)]);
    expect(captionsReducer(state, { type: 'rate_limits.updated' })).toBe(state);
  });
});

describe('toTranscript', () => {
  it('drops empty turns, trims text, marks typed answers and respects the size limits', () => {
    const long = 'x'.repeat(TRANSCRIPT_MAX_CHARS + 50);
    const state = run([
      added('a1', 'assistant', null),
      { type: 'response.output_audio_transcript.done', item_id: 'a1', transcript: '  ¿Empezamos?  ' },
      added('u-empty', 'user', 'a1'),
      { type: 'local.typed', id: 't1', text: long },
    ]);
    const transcript = toTranscript(state);
    expect(transcript).toHaveLength(2);
    expect(transcript[0]).toEqual({ speaker: 'interviewer', text: '¿Empezamos?' });
    expect(transcript[1]).toMatchObject({ speaker: 'candidate', typed: true });
    expect(transcript[1].text).toHaveLength(TRANSCRIPT_MAX_CHARS);
  });

  it(`keeps at most ${TRANSCRIPT_MAX_TURNS} turns`, () => {
    const events: Event[] = Array.from({ length: TRANSCRIPT_MAX_TURNS + 10 }, (_, i) => ({
      type: 'local.typed',
      id: `t${i}`,
      text: `answer ${i}`,
    }));
    expect(toTranscript(run(events))).toHaveLength(TRANSCRIPT_MAX_TURNS);
  });
});

describe('isAnalysableCall', () => {
  const answered = [
    { speaker: 'interviewer' as const, text: 'Háblame de ti.' },
    { speaker: 'candidate' as const, text: 'Soy PM.' },
  ];

  it('follows the server: answers and at least 30 seconds', () => {
    expect(isAnalysableCall({ seconds: 45, transcript: answered })).toBe(true);
    expect(isAnalysableCall({ seconds: 12, transcript: answered })).toBe(false);
    expect(isAnalysableCall({ seconds: 300, transcript: answered.slice(0, 1) })).toBe(false);
  });
});

describe('hasCandidateSpeech', () => {
  it('is true only when the candidate said something', () => {
    expect(hasCandidateSpeech([{ speaker: 'interviewer', text: 'Hola' }])).toBe(false);
    expect(hasCandidateSpeech([{ speaker: 'candidate', text: '   ' }])).toBe(false);
    expect(hasCandidateSpeech([{ speaker: 'candidate', text: 'Hola' }])).toBe(true);
  });
});

describe('candidateTurnContext', () => {
  it('pairs an answer with the interviewer turn before it and its transcript index', () => {
    const state = run([
      added('a1', 'assistant', null),
      { type: 'response.output_audio_transcript.done', item_id: 'a1', transcript: 'Háblame de un reto.' },
      added('u-empty', 'user', 'a1'),
      added('u1', 'user', 'u-empty'),
      { type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: ' Migré pagos. ' },
    ]);
    expect(candidateTurnContext(state, 'u1')).toEqual({
      question: 'Háblame de un reto.',
      answer: 'Migré pagos.',
      turnIndex: 1,
    });
  });

  it('is null for unknown or interviewer turns', () => {
    const state = run([
      added('a1', 'assistant', null),
      { type: 'response.output_audio_transcript.done', item_id: 'a1', transcript: 'Hola' },
    ]);
    expect(candidateTurnContext(state, 'a1')).toBeNull();
    expect(candidateTurnContext(state, 'nope')).toBeNull();
  });
});
