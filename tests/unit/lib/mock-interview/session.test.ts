// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { summarizeSession } from '@/lib/mock-interview/session';
import type { MockInterviewResponse } from '@/lib/types';

function analysis(overallScore: number, scores: [number, number, number, number], actions: string[]) {
  const [content, structure, impact, fit] = scores;
  return {
    overallScore,
    contentAnalysis: { score: content },
    structureAnalysis: { score: structure },
    impactAnalysis: { score: impact },
    companyFitAnalysis: { score: fit },
    actionItems: actions,
  } as unknown as MockInterviewResponse;
}

describe('summarizeSession', () => {
  it('returns nothing before any answer is analyzed', () => {
    expect(summarizeSession([])).toBeNull();
  });

  it('averages each dimension as a share of the rubric the answer was graded with', () => {
    // Senior maxima: content 40, structure 25, impact 20, fit 15.
    // People-manager maxima: content 30, structure 20, impact 15, fit 35.
    const summary = summarizeSession([
      { analysis: analysis(80, [40, 20, 10, 15], ['Keep it']), seniorityLevel: 'senior' },
      {
        analysis: analysis(40, [15, 10, 3, 7], ['Add metrics', 'Shorten', 'Close', 'Extra']),
        seniorityLevel: 'people-manager',
      },
    ]);

    expect(summary).toEqual({
      averageScore: 60,
      dimensions: { content: 75, structure: 65, impact: 35, fit: 60 },
      strongest: 'content',
      weakest: 'impact',
      focusActions: ['Add metrics', 'Shorten', 'Close'],
    });
  });
});
