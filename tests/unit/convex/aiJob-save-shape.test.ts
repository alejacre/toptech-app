// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { AiJobFailure, executeAiCall, type AiCallParams } from '../../../convex/aiJob';
import { AI_JOB_ERRORS } from '../../../src/lib/constants/ai-job-errors';
import { MODELS_BY_TIER } from '../../../src/lib/constants/ai-models';
import { emptyReply, recordingAdapter, reply, type Recorder } from './_ai-adapter-stub';

/**
 * `executeAiCall` now rejects a payload the save mutation would reject, so it
 * re-enters the correction loop instead of dying at the save with a redacted
 * "Server Error".
 *
 * This replaces a guarantee that is being given up: grammar-constrained sampling
 * made a malformed payload unlikely on Anthropic, and OpenAI's equivalent demands
 * every property be required, which CV Roast cannot satisfy. The A/B sweep showed
 * exactly what slips through without it — Sonnet 5 dropped four required Job Fit
 * fields on one call and luna dropped `strengths` on another, both on a path with
 * no sanitizer and no semantic gate.
 */

const VALID_JOB_FIT = {
  overallScore: 72,
  recommendation: 'apply',
  recommendationReasoning: 'Encaja en las competencias principales.',
  // Consistent with overallScore/recommendation, which are derived from the dimensions.
  dimensions: [{ key: 'skills_match', score: 72, reasoning: 'SQL y Python' }],
  gaps: ['modelado dimensional'],
  strengths: ['dbt'],
};

const VALID_CV_ROAST = {
  atsScore: { score: 62, keywordsFound: ['aws'], keywordsMissing: [], formatIssues: [] },
  overallScore: 58,
  percentile: 'needs_improvement',
  sixSecondVerdict: 'El CV necesita propuestas más concretas.',
  sections: [
    {
      name: 'Certificaciones',
      score: 60,
      verdict: 'La credencial debe conservar su nombre exacto.',
      rewrite: 'PMP certificada desde 2025.',
    },
  ],
  hardTruths: [],
  quickWins: [
    {
      action: 'Refuerza la credencial.',
      after: 'PMP certificada desde 2025.',
      impact: 'high',
    },
  ],
  recruiterPerspective: 'El perfil tiene una base válida, pero necesita mayor precisión.',
  methodologyScores: { atsCompatibility: 15, firstImpression: 12, contentAchievements: 18, professionalism: 13 },
};

const CV_ROAST_PARAMS = {
  systemPrompt: 'REFERENCE_DATE_ISO: 2026-09-08',
  userMessage: JSON.stringify([
    { type: 'text', text: '<CV_CONTENT>\nCertificaciones\nAWS Cloud Practitioner\n</CV_CONTENT>' },
  ]),
};

/** The raw LinkedIn fields the save requires before the sanitizer fills defaults. */
const LINKEDIN_REQUIRED = {
  overallScore: 61,
  sevenSecondVerdict: 'Titular genérico.',
  subscores: { firstImpression: 55, recruiterAppeal: 60, keywordOptimization: 58 },
  sections: [{ name: 'Headline', score: 50, goods: [], issues: [], suggestions: [] }],
};

function params(type: string, overrides: Partial<AiCallParams> = {}): AiCallParams {
  return {
    type,
    systemPrompt: 'system',
    userMessage: JSON.stringify([{ type: 'text', text: 'user' }]),
    toolDefinition: JSON.stringify({ name: 'submit', description: '', input_schema: { type: 'object' } }),
    toolChoiceType: 'tool',
    toolChoiceName: 'submit',
    model: MODELS_BY_TIER.haiku,
    maxTokens: 512,
    temperature: 0,
    ...overrides,
  };
}

let recorder: Recorder;

function run(type: string, options: Record<string, unknown> = {}) {
  return executeAiCall(params(type), { ...options, adapter: recorder.adapter });
}

describe('executeAiCall save-shape gate', () => {
  beforeEach(() => {
    recorder = recordingAdapter();
  });

  it('accepts a payload that matches the save shape', async () => {
    recorder = recordingAdapter(reply(VALID_JOB_FIT));

    const { result } = await run('jobFit');

    expect(result).toEqual(VALID_JOB_FIT);
    expect(recorder.calls()).toBe(1);
  });

  it('rerolls a Job Fit payload missing a required field, then accepts the retry', async () => {
    // The measured failure: `strengths` absent. Production used to report the job
    // successful and lose the analysis at the save mutation.
    const { strengths: _dropped, ...missingStrengths } = VALID_JOB_FIT;
    recorder = recordingAdapter(reply(missingStrengths), reply(VALID_JOB_FIT));

    const { result } = await run('jobFit');

    expect(result).toEqual(VALID_JOB_FIT);
    expect(recorder.calls()).toBe(2);
  });

  it('tells the model which fields were wrong so the retry can fix them', async () => {
    const { strengths: _dropped, ...missingStrengths } = VALID_JOB_FIT;
    recorder = recordingAdapter(reply(missingStrengths), reply(VALID_JOB_FIT));

    await run('jobFit');

    const last = recorder.requests[1].content.at(-1)!;
    const correction = last.type === 'text' ? last.text : '';
    expect(correction).toContain('CORRECTION REQUIRED');
    expect(correction).toContain('strengths: missing');
  });

  it('rejects an extra key, which Convex refuses even when every field is present', async () => {
    recorder = recordingAdapter(reply({ ...VALID_JOB_FIT, confidence: 0.9 }));

    await expect(run('jobFit')).rejects.toThrow(AI_JOB_ERRORS.malformedToolOutput);
  });

  it('rejects null where the validator declares an optional, not a nullable', async () => {
    recorder = recordingAdapter(
      reply({
        ...VALID_JOB_FIT,
        dimensions: [{ key: 'skills_match', score: 80, reasoning: 'SQL', evidence: null }],
      }),
    );

    await expect(run('jobFit')).rejects.toThrow(AI_JOB_ERRORS.malformedToolOutput);
  });

  it('gives up after exhausting the retry budget instead of returning an unsavable payload', async () => {
    const { strengths: _dropped, ...missingStrengths } = VALID_JOB_FIT;
    recorder = recordingAdapter(reply(missingStrengths));

    await expect(run('jobFit')).rejects.toThrow(AI_JOB_ERRORS.malformedToolOutput);
    // One initial call plus the single extra full call this feature is allowed.
    expect(recorder.calls()).toBe(2);
  });

  it('records a log-safe reason per rejected attempt so a failed job can be diagnosed later', async () => {
    // A failure must carry one, without CV text.
    const { strengths: _dropped, ...missingStrengths } = VALID_JOB_FIT;
    recorder = recordingAdapter(reply(missingStrengths), emptyReply());

    const failure = await run('jobFit').catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AiJobFailure);
    expect((failure as AiJobFailure).code).toBe(AI_JOB_ERRORS.malformedToolOutput);
    const detail = (failure as AiJobFailure).detail;
    expect(detail).toContain('attempt 1: ');
    expect(detail).toContain('UnsavableOutputError');
    expect(detail).toContain('attempt 2: ');
    expect(detail).toContain('No tool payload in response');
    expect(detail).not.toContain('Encaja en las competencias');
  });

  it('fails fast on the synchronous path, which has no retry budget', async () => {
    const { strengths: _dropped, ...missingStrengths } = VALID_JOB_FIT;
    recorder = recordingAdapter(reply(missingStrengths));

    await expect(run('jobFit', { allowExtraRetries: false })).rejects.toThrow(AI_JOB_ERRORS.malformedToolOutput);
    expect(recorder.calls()).toBe(1);
  });

  it('checks salary after the range clamp, which is the last thing to touch it', async () => {
    // The clamp reorders and rescales values, so checking before it would score a
    // payload that is not what gets saved.
    const salary = {
      // Deliberately out of order: the clamp is what makes this savable and sane.
      baseRange: { low: 60000, median: 30000, high: 45000 },
      totalCompRange: { low: 65000, high: 80000 },
      byCompanyType: [{ type: 'startup', baseRange: { low: 50000, high: 60000 }, notes: 'equity' }],
      negotiationTips: ['Ancla en el rango alto.'],
      marketContext: 'Mercado tenso en Madrid.',
      narrative: 'Tu perfil encaja en la banda media.',
    };
    recorder = recordingAdapter(reply(salary));

    const { result } = await run('salary');
    const base = (result as typeof salary).baseRange;

    expect(base.low).toBeLessThanOrEqual(base.median);
    expect(base.median).toBeLessThanOrEqual(base.high);
  });

  it('asks once for a narrower salary range, and keeps the clamped first answer if that call fails', async () => {
    const wide = {
      baseRange: { low: 40000, median: 50000, high: 60000 },
      totalCompRange: { low: 42000, high: 55000 },
      byCompanyType: [{ type: 'startup', baseRange: { low: 40000, high: 50000 }, notes: 'equity' }],
      negotiationTips: ['Pide 58.000.'],
      marketContext: 'Mercado tenso en Madrid.',
      narrative: 'Tu perfil encaja en la banda media.',
    };
    recorder = recordingAdapter(reply(wide), new Error('OpenAI 429'));

    const { result } = await run('salary');
    const base = (result as typeof wide).baseRange;

    expect(recorder.calls()).toBe(2);
    expect(base.high / base.low).toBeLessThanOrEqual(1.3 + 1e-9);
  });

  it('uses the narrower retry when it succeeds', async () => {
    const wide = {
      baseRange: { low: 40000, median: 50000, high: 60000 },
      totalCompRange: { low: 42000, high: 55000 },
      byCompanyType: [],
      negotiationTips: ['Pide 58.000.'],
      marketContext: 'm',
      narrative: 'n',
    };
    const narrow = {
      ...wide,
      baseRange: { low: 44000, median: 47000, high: 50000 },
      negotiationTips: ['Pide 49.000.'],
    };
    recorder = recordingAdapter(reply(wide), reply(narrow));

    const { result } = await run('salary');

    expect((result as typeof narrow).negotiationTips).toEqual(['Pide 49.000.']);
  });

  it('stores the Job Fit score derived from the dimensions, not the model arithmetic', async () => {
    recorder = recordingAdapter(reply({ ...VALID_JOB_FIT, overallScore: 95, recommendation: 'strong_apply' }));

    const { result } = await run('jobFit');

    expect(result).toEqual(VALID_JOB_FIT);
  });

  it('leaves a type with no persisted shape untouched', async () => {
    // extract-job, the onboarding steps and the follow-ups store nothing shaped,
    // so there is nothing to check and an arbitrary payload must pass through.
    recorder = recordingAdapter(reply({ anything: 'goes' }));

    const { result } = await run('extractJob');

    expect(result).toEqual({ anything: 'goes' });
  });

  it('drops an unseen photo section from the raw LinkedIn result the live view and PDF read', async () => {
    const raw = {
      ...LINKEDIN_REQUIRED,
      sections: [
        { name: 'Headline', score: 50, goods: [], issues: [], suggestions: [] },
        { name: 'Foto y banner', score: 30, goods: [], issues: [], suggestions: [] },
      ],
    };
    recorder = recordingAdapter(reply(raw));

    const { result } = await executeAiCall(
      params('linkedin', {
        persistContext: { feature: 'linkedin', hasImages: false } as AiCallParams['persistContext'],
      }),
      { adapter: recorder.adapter },
    );

    expect((result as typeof raw).sections.map((s) => s.name)).toEqual(['Headline']);
  });

  it('checks LinkedIn in its prepared shape but keeps the raw output on the job', async () => {
    // The tool emits headline rewrites as objects and no `headlineSuggestions`;
    // the persisted row gets the prepared shape, the live view renders the raw one.
    const raw = { ...LINKEDIN_REQUIRED, rewrites: { headlines: [{ text: 'H', focus: 'role' }] } };
    recorder = recordingAdapter(reply(raw));

    const { result } = await run('linkedin');

    expect(result).toEqual(raw);
  });

  it('rerolls an empty LinkedIn payload instead of saving it as a 0/100 review', async () => {
    recorder = recordingAdapter(reply({}), reply(LINKEDIN_REQUIRED));

    const { result } = await run('linkedin');

    expect(recorder.calls()).toBe(2);
    expect(recorder.requests[1].content.at(-1)).toMatchObject({
      type: 'text',
      text: expect.stringContaining('missing overallScore, sevenSecondVerdict'),
    });
    expect(result).toEqual(LINKEDIN_REQUIRED);
  });

  it('fails a LinkedIn job whose only sections are the photo and banner it never saw', async () => {
    const photoOnly = {
      ...LINKEDIN_REQUIRED,
      sections: [{ name: 'Foto y banner', score: 30, goods: [], issues: [], suggestions: [] }],
    };
    recorder = recordingAdapter(reply(photoOnly));

    await expect(run('linkedin')).rejects.toThrow(AI_JOB_ERRORS.malformedToolOutput);
    expect(recorder.calls()).toBe(2);
  });

  it('rerolls an ungrounded CV Roast and salvages only optional copy on the final attempt', async () => {
    recorder = recordingAdapter(reply(VALID_CV_ROAST), reply(VALID_CV_ROAST));

    const { result } = await executeAiCall(params('cvRoast', CV_ROAST_PARAMS), { adapter: recorder.adapter });

    expect(result.sections).toEqual([
      {
        name: 'Certificaciones',
        score: 60,
        verdict: 'La credencial debe conservar su nombre exacto.',
      },
    ]);
    expect(result.quickWins).toEqual([]);
    expect(recorder.calls()).toBe(2);
    const correction = recorder.requests[1].content.at(-1);
    expect(correction?.type === 'text' ? correction.text : '').toContain('unsupported-source-claim');
  });

  it('salvages unsupported optional CV Roast copy on a synchronous single attempt', async () => {
    recorder = recordingAdapter(reply(VALID_CV_ROAST));

    const { result } = await executeAiCall(params('cvRoast', CV_ROAST_PARAMS), {
      adapter: recorder.adapter,
      allowExtraRetries: false,
    });

    expect(result.sections).toEqual([
      {
        name: 'Certificaciones',
        score: 60,
        verdict: 'La credencial debe conservar su nombre exacto.',
      },
    ]);
    expect(result.quickWins).toEqual([]);
    expect(recorder.calls()).toBe(1);
  });
});

describe('executeAiCall resume assist gate', () => {
  const userMessage = JSON.stringify([
    {
      type: 'text',
      text: [
        'Propose rewrites.',
        '<resume_document>\n{"summary":"Built ETL pipelines in Python for the finance team","skills":["Python"]}\n</resume_document>',
        'path: summary',
        '<target_text>\nBuilt ETL pipelines in Python for the finance team\n</target_text>',
      ].join('\n\n'),
    },
  ]);

  it('drops the ungrounded proposal and completes with the grounded one, no retry', async () => {
    recorder = recordingAdapter(
      reply({
        proposals: [
          { text: 'Grew revenue 40% leading a team of 8 engineers', rationale: 'impact' },
          { text: 'Designed Python ETL pipelines for the finance team', rationale: 'verb' },
        ],
      }),
    );
    const { result } = await executeAiCall(params('resumeAssist', { userMessage }), { adapter: recorder.adapter });
    expect(result).toEqual({
      proposals: [{ text: 'Designed Python ETL pipelines for the finance team', rationale: 'verb' }],
    });
    expect(recorder.calls()).toBe(1);
  });

  it('re-asks once when every proposal is ungrounded, then fails as malformed', async () => {
    recorder = recordingAdapter(
      reply({ proposals: [{ text: 'Managed 300 analysts across 12 countries', rationale: '' }] }),
    );
    await expect(
      executeAiCall(params('resumeAssist', { userMessage }), { adapter: recorder.adapter, allowExtraRetries: true }),
    ).rejects.toThrow(AI_JOB_ERRORS.malformedToolOutput);
    expect(recorder.calls()).toBe(2);
  });
});
