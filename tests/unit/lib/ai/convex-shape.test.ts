// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { v } from 'convex/values';
import { formatShapeErrors, validateAgainstConvex } from '../../../../convex/lib/convexShape';
import {
  coverLetterOutputValidator,
  jobFitOutputValidator,
  mockInterviewAnalysisOutputValidator,
  resumeBuilderOutputValidator,
} from '../../../../convex/lib/aiOutputValidators';
import { makeConvexTest } from '../../_convex-test-setup';

/**
 * The A/B harness scores nine ungated features on this walker alone, so the
 * walker itself needs proof. Two kinds: hand-built cases for each rejection
 * rule, and the committed fixtures, which are payloads production accepted.
 */
describe('validateAgainstConvex', () => {
  it('accepts a payload that matches exactly', () => {
    const validator = v.object({ a: v.string(), b: v.optional(v.number()), c: v.array(v.string()) });

    expect(validateAgainstConvex(validator, { a: 'x', c: ['y'] })).toEqual([]);
    expect(validateAgainstConvex(validator, { a: 'x', b: 2, c: [] })).toEqual([]);
  });

  it('reports a missing required field', () => {
    const errors = validateAgainstConvex(v.object({ a: v.string(), b: v.optional(v.string()) }), { b: 'x' });

    expect(errors).toEqual([{ path: 'a', problem: 'missing', detail: 'required field absent' }]);
  });

  it('reports an extra field, because Convex rejects undeclared keys', () => {
    const errors = validateAgainstConvex(v.object({ a: v.string() }), { a: 'x', surprise: 1 });

    expect(errors).toEqual([{ path: 'surprise', problem: 'extra', detail: 'field not declared by the validator' }]);
  });

  it('reports null where a field is optional rather than nullable', () => {
    // The distinction that produced a bare "Server Error" in production: an
    // optional field may be ABSENT, not null.
    const errors = validateAgainstConvex(v.object({ a: v.optional(v.string()) }), { a: null });

    expect(errors).toMatchObject([{ path: 'a', problem: 'wrong-type' }]);
    expect(validateAgainstConvex(v.object({ a: v.optional(v.string()) }), {})).toEqual([]);
    expect(validateAgainstConvex(v.object({ a: v.union(v.string(), v.null()) }), { a: null })).toEqual([]);
  });

  it('reports wrong types, bad literals and unmatched unions', () => {
    expect(validateAgainstConvex(v.object({ n: v.number() }), { n: '3' })).toMatchObject([{ problem: 'wrong-type' }]);
    expect(validateAgainstConvex(v.object({ k: v.literal('a') }), { k: 'b' })).toMatchObject([
      { problem: 'bad-literal' },
    ]);
    expect(validateAgainstConvex(v.object({ k: v.union(v.literal('a'), v.literal('b')) }), { k: 'c' })).toMatchObject([
      { problem: 'no-union-member' },
    ]);
  });

  it('reports the index of a bad array element', () => {
    const errors = validateAgainstConvex(v.object({ xs: v.array(v.object({ a: v.string() })) }), {
      xs: [{ a: 'ok' }, { a: 2 }],
    });

    expect(errors).toMatchObject([{ path: 'xs[1].a', problem: 'wrong-type' }]);
  });

  it('accepts anything under v.any(), like aiJobs.result', () => {
    expect(validateAgainstConvex(v.object({ r: v.any() }), { r: { whatever: [1, null] } })).toEqual([]);
  });

  it('summarises errors compactly for the harness log', () => {
    const errors = validateAgainstConvex(v.object({ a: v.string(), b: v.string(), c: v.string() }), {});

    expect(formatShapeErrors(errors, 2)).toBe('a: missing; b: missing (+1 more)');
  });

  describe('agreement with the real Convex mutation', () => {
    // The walker only earns trust if it accepts exactly what Convex accepts, so
    // each case is asserted against a real insert checked by the schema, not
    // against a copy of its validator.
    const validAnalysis = {
      overallScore: 72,
      percentile: 'competitive',
      verdict: 'Clear and relevant',
      contentAnalysis: { score: 30, relevance: 'r', depth: 'd', examples: 'e', feedback: [] },
      structureAnalysis: { score: 20, starMethod: 's', clarity: 'c', flow: 'f', feedback: [] },
      impactAnalysis: { score: 15, metrics: 'm', results: 'r', learnings: 'l', feedback: [] },
      companyFitAnalysis: { score: 7, alignment: 'a', values: [], feedback: [] },
      improvements: [],
      improvedResponse: 'Improved',
      actionItems: [],
    };

    async function convexAccepts(analysis: Record<string, unknown>): Promise<boolean> {
      const t = makeConvexTest();
      const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'shape@example.com', isAdmin: true }));
      try {
        await t.run((ctx) =>
          ctx.db.insert('mockInterviews', {
            userId,
            company: 'amazon',
            question: 'Tell me about a time',
            questionCategory: 'Ownership',
            userResponse: 'Synthetic answer',
            responseMethod: 'text',
            feedbackLevel: 'honest',
            analysis: analysis as never,
            createdAt: Date.now(),
          }),
        );
        return true;
      } catch {
        return false;
      }
    }

    it.each([
      ['a valid analysis', validAnalysis, true],
      ['a missing required field', { ...validAnalysis, overallScore: undefined }, false],
      ['an undeclared extra field', { ...validAnalysis, surprise: 'extra' }, false],
      ['a wrong scalar type', { ...validAnalysis, overallScore: 'seventy-two' }, false],
      ['null in an optional field', { ...validAnalysis, deliveryTips: null }, false],
    ])('agrees with Convex on %s', async (_label, analysis, expected) => {
      const walkerAccepts = validateAgainstConvex(mockInterviewAnalysisOutputValidator, analysis).length === 0;

      expect(walkerAccepts).toBe(expected);
      expect(await convexAccepts(analysis as Record<string, unknown>)).toBe(walkerAccepts);
    });
  });

  it('describes the flat feature outputs the tools return', () => {
    expect(
      validateAgainstConvex(coverLetterOutputValidator, {
        letter: 'Estimada...',
        keyMatches: ['dbt'],
        suggestions: ['Cuantifica el impacto'],
      }),
    ).toEqual([]);

    expect(
      validateAgainstConvex(resumeBuilderOutputValidator, {
        sections: [{ sectionName: 'Experiencia', originalText: 'a', improvedText: 'b', tips: ['c'] }],
        atsKeywords: ['dbt'],
      }),
    ).toEqual([]);

    expect(
      validateAgainstConvex(jobFitOutputValidator, {
        overallScore: 72,
        recommendation: 'apply',
        recommendationReasoning: 'Encaja en skills.',
        dimensions: [{ key: 'skills_match', score: 80, reasoning: 'SQL y Python' }],
        gaps: ['modelado dimensional'],
        strengths: ['dbt'],
      }),
    ).toEqual([]);
  });

  it('abbreviates a paragraph-shaped extra key so one error stays readable', () => {
    // gpt-5.6-luna lost the JSON structure once and emitted a whole roast
    // paragraph as an object key. Reporting it verbatim buried every other error.
    const paragraph = `El segundo problema es la falta de prueba. ${'texto '.repeat(40)}`;
    const errors = validateAgainstConvex(v.object({ keep: v.string() }), {
      keep: 'ok',
      [paragraph]: '',
    });

    expect(errors).toHaveLength(1);
    expect(errors[0].problem).toBe('extra');
    expect(errors[0].path.length).toBeLessThanOrEqual(48);
    expect(errors[0].path).toContain('El segundo problema');
    expect(errors[0].path.endsWith('...')).toBe(true);
  });
});
