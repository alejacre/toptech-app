// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { transcriptionResultSchema } from '@/lib/validations/mock-interview';
import { testSchemaValidation, expectParseSuccess } from '../../../helpers/validation-test-factory';

describe('transcriptionResultSchema', () => {
  const validBase = {
    transcript: 'This is the transcribed response.',
    segments: [
      { start: 0, end: 1.5, text: 'This is' },
      { start: 1.5, end: 3.2, text: 'the transcribed response.' },
    ],
    latencyMs: 842,
  };

  testSchemaValidation({
    schema: transcriptionResultSchema,
    valid: [
      { name: 'full valid result', data: validBase },
      { name: 'empty transcript + no segments', data: { transcript: '', segments: [], latencyMs: 0 } },
    ],
    invalid: [
      { name: 'empty object', data: {} },
      { name: 'missing segments', data: { transcript: 'hi', latencyMs: 10 } },
      { name: 'negative latency', data: { ...validBase, latencyMs: -1 } },
      {
        name: 'segment missing end',
        data: { ...validBase, segments: [{ start: 0, text: 'hi' }] },
      },
      {
        name: 'segment with non-numeric start',
        data: { ...validBase, segments: [{ start: 'a', end: 1, text: 'hi' }] },
      },
    ],
  });

  it('preserves segment order and timestamps', () => {
    const result = transcriptionResultSchema.safeParse(validBase);
    const data = expectParseSuccess(result);
    expect(data.segments).toHaveLength(2);
    expect(data.segments[0].start).toBe(0);
    expect(data.segments[1].end).toBe(3.2);
  });
});
