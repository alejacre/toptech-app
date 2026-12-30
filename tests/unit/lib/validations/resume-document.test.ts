// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { resumeAssistSchema, resumeExtractSchema } from '@/lib/validations/resume-document';

describe('resumeExtractSchema', () => {
  it('accepts exactly one source', () => {
    expect(resumeExtractSchema.safeParse({ roastId: 'r1' }).success).toBe(true);
    expect(resumeExtractSchema.safeParse({ cvText: 'A'.repeat(200), locale: 'it' }).success).toBe(true);
    expect(resumeExtractSchema.safeParse({}).success).toBe(false);
    expect(resumeExtractSchema.safeParse({ roastId: 'r1', cvText: 'both' }).success).toBe(false);
  });

  it('bounds the text and the title', () => {
    expect(resumeExtractSchema.safeParse({ cvText: 'A'.repeat(50001) }).success).toBe(false);
    expect(resumeExtractSchema.safeParse({ roastId: 'r1', title: 'T'.repeat(121) }).success).toBe(false);
  });

  it.each(['es', 'en', 'fr', 'it'] as const)('accepts locale "%s" and defaults to es', (locale) => {
    const result = resumeExtractSchema.safeParse({ roastId: 'r1', locale });
    expect(result.success && result.data.locale).toBe(locale);
    const defaulted = resumeExtractSchema.safeParse({ roastId: 'r1' });
    expect(defaulted.success && defaulted.data.locale).toBe('es');
  });
});

describe('resumeAssistSchema', () => {
  const base = { documentId: 'd1', target: 'summary' };

  it('accepts a whole bullet list as target, and no unknown path', () => {
    expect(resumeAssistSchema.safeParse({ ...base, target: 'experiences.2.bullets' }).success).toBe(true);
    expect(resumeAssistSchema.safeParse({ ...base, target: 'experiences.2.company' }).success).toBe(false);
  });

  it('takes a pasted offer, trimmed and bounded', () => {
    const parsed = resumeAssistSchema.safeParse({ ...base, kind: 'tailor', offerText: '  Data analyst, SQL  ' });
    expect(parsed.success && parsed.data.offerText).toBe('Data analyst, SQL');
    expect(resumeAssistSchema.safeParse({ ...base, offerText: 'x'.repeat(8001) }).success).toBe(false);
    expect(resumeAssistSchema.safeParse({ ...base, offerText: '   ' }).success).toBe(false);
  });

  it('only accepts answers together with the questions job they answer', () => {
    const answers = [{ question: '¿Cuántos?', answer: '12' }];
    expect(resumeAssistSchema.safeParse({ ...base, answers }).success).toBe(false);
    expect(resumeAssistSchema.safeParse({ ...base, answers, questionsJobId: 'job_1' }).success).toBe(true);
  });
});
