// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SHORT_FORM, scoreDiagnostic, type DiagnosticAnswer } from '@/lib/career-diagnostic/engine';

function answers(breakpoint: string, timeline: string, experience: string): DiagnosticAnswer[] {
  return [
    { questionId: 'breakpoint', optionId: breakpoint },
    { questionId: 'timeline', optionId: timeline },
    { questionId: 'experience', optionId: experience },
  ];
}

describe('scoreDiagnostic (short form)', () => {
  it('maps where the search breaks to the segment', () => {
    expect(scoreDiagnostic(SHORT_FORM, answers('notCalled', 'noDate', 'y0to2'))?.segment).toBe('A');
    expect(scoreDiagnostic(SHORT_FORM, answers('failInterviews', 'noDate', 'y0to2'))?.segment).toBe('D');
    expect(scoreDiagnostic(SHORT_FORM, answers('underpaid', 'noDate', 'y0to2'))?.segment).toBe('M');
    expect(scoreDiagnostic(SHORT_FORM, answers('noDirection', 'noDate', 'y0to2'))?.segment).toBe('C');
  });

  it('adds urgency, seniority and segment points out of 9', () => {
    // C (3) + under 3 months (3) + 10+ years (3)
    expect(scoreDiagnostic(SHORT_FORM, answers('noDirection', 'lt3m', 'y10plus'))).toMatchObject({
      score: 9,
      maxScore: 9,
      classification: 'hot',
    });
    // A (1) + 3-6 months (2) + 3-5 years (2)
    expect(scoreDiagnostic(SHORT_FORM, answers('notCalled', 'm3to6', 'y3to5'))).toMatchObject({
      score: 5,
      classification: 'warm',
    });
    // A (1) + no date (0) + 0-2 years (1)
    expect(scoreDiagnostic(SHORT_FORM, answers('notCalled', 'noDate', 'y0to2'))).toMatchObject({
      score: 2,
      classification: 'cold',
    });
  });

  it('classifies on the 7 and 4 boundaries', () => {
    // D (2) + 6-12 months (1) + 6-9 years (3) = 6 -> warm; D + 3-6 (2) + 6-9 (3) = 7 -> hot
    expect(scoreDiagnostic(SHORT_FORM, answers('failInterviews', 'm6to12', 'y6to9'))?.classification).toBe('warm');
    expect(scoreDiagnostic(SHORT_FORM, answers('failInterviews', 'm3to6', 'y6to9'))?.classification).toBe('hot');
    // M (2) + no date (0) + 3-5 years (2) = 4 -> warm; A (1) + no date + 3-5 = 3 -> cold
    expect(scoreDiagnostic(SHORT_FORM, answers('underpaid', 'noDate', 'y3to5'))?.classification).toBe('warm');
    expect(scoreDiagnostic(SHORT_FORM, answers('notCalled', 'noDate', 'y3to5'))?.classification).toBe('cold');
  });

  it('recommends the free tool for the segment as the next step', () => {
    expect(scoreDiagnostic(SHORT_FORM, answers('notCalled', 'noDate', 'y0to2'))?.nextStep).toBe('cvRoast');
    expect(scoreDiagnostic(SHORT_FORM, answers('failInterviews', 'noDate', 'y0to2'))?.nextStep).toBe('mockInterview');
    expect(scoreDiagnostic(SHORT_FORM, answers('underpaid', 'noDate', 'y0to2'))?.nextStep).toBe('salaryRadar');
    expect(scoreDiagnostic(SHORT_FORM, answers('noDirection', 'noDate', 'y0to2'))?.nextStep).toBe('salaryRadar');
  });

  it('rejects incomplete, duplicated, unknown or extra answers', () => {
    const valid = answers('notCalled', 'noDate', 'y0to2');
    expect(scoreDiagnostic(SHORT_FORM, valid.slice(0, 2))).toBeNull();
    expect(scoreDiagnostic(SHORT_FORM, [...valid, valid[0]])).toBeNull();
    expect(scoreDiagnostic(SHORT_FORM, answers('notCalled', 'tomorrow', 'y0to2'))).toBeNull();
    expect(scoreDiagnostic(SHORT_FORM, [...valid, { questionId: 'salary', optionId: 'x' }])).toBeNull();
  });
});
