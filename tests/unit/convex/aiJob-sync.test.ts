// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executeAiCall, executeSyncAiCall, type AiCallParams } from '../../../convex/aiJob';
import { AI_JOB_ERRORS } from '../../../src/lib/constants/ai-job-errors';
import { MODELS_BY_TIER } from '../../../src/lib/constants/ai-models';
import { recordingAdapter, reply, truncatedReply, emptyReply, type Recorder } from './_ai-adapter-stub';

/**
 * These are the behaviour tests for the retry budget, the truncation re-ask and the
 * correction loop, none of which depend on a provider. They assert on the neutral
 * request the seam produces, through an injected adapter, so they keep testing the
 * same behaviour across a provider change instead of one vendor's wire format.
 */
const PRIMARY_MODEL = MODELS_BY_TIER.sonnet;

/** Set by each test; `run` injects it so every call is recorded. */
let recorder: Recorder;

function run(params: AiCallParams, options: Record<string, unknown> = {}) {
  return executeAiCall(params, { ...options, adapter: recorder.adapter });
}

const validResumeOutput = {
  sections: [
    {
      sectionName: 'Experience',
      originalText: 'Built internal tools used by 200 employees with TypeScript and Next.js',
      improvedText: 'Built internal tools used by 200 employees with TypeScript and Next.js',
      tips: ['Measurable impact strengthens the section.'],
    },
  ],
  atsKeywords: ['TypeScript', 'Next.js'],
};

const resumeParams: AiCallParams = {
  type: 'resumeBuilder',
  systemPrompt: 'system',
  userMessage: JSON.stringify([{ type: 'text', text: 'user' }]),
  toolDefinition: JSON.stringify({ name: 'submit', description: '', input_schema: { type: 'object' } }),
  toolChoiceType: 'tool',
  toolChoiceName: 'submit',
  model: PRIMARY_MODEL,
  maxTokens: 100,
  temperature: 0,
};

const cvRoastParams: AiCallParams = {
  type: 'cvRoast',
  systemPrompt: 'REFERENCE_DATE_ISO: 2026-08-23',
  userMessage: JSON.stringify([{ type: 'text', text: 'Experiencia: marzo 2026 - junio 2026' }]),
  toolDefinition: JSON.stringify({ name: 'submit', description: '', input_schema: { type: 'object' } }),
  toolChoiceType: 'tool',
  toolChoiceName: 'submit',
  model: PRIMARY_MODEL,
  maxTokens: 100,
  temperature: 0,
};

// Production CV Roast output always carries the full tool schema; tests add
// the field under test on top of this complete, invariant-clean scaffold.
const roastScaffold = {
  atsScore: { score: 62, keywordsFound: ['python'], keywordsMissing: ['docker'], formatIssues: [] },
  // Required by the save validator, so it must be here: executeAiCall now rejects
  // a payload that would not persist, and a scaffold missing a required field
  // would be testing an output production could never store.
  hardTruths: ['El CV describe funciones y no resultados.'],
  overallScore: 55,
  percentile: 'needs_improvement',
  sixSecondVerdict: 'Un CV con potencial que necesita logros medibles.',
  sections: [{ name: 'Resumen', score: 55, verdict: 'Describe funciones en lugar de logros.' }],
  quickWins: [],
  recruiterPerspective: 'El recruiter necesita ver impacto cuantificado antes de avanzar.',
  methodologyScores: { atsCompatibility: 15, firstImpression: 12, contentAchievements: 18, professionalism: 10 },
};

const sourceClaimCvText =
  'Software Engineer at Acme, January 2021 - March 2024. Built APIs with Python and reduced latency by 20 %.';
const sourceClaimCvRoastParams: AiCallParams = {
  ...cvRoastParams,
  userMessage: JSON.stringify([{ type: 'text', text: `<CV_CONTENT>\n${sourceClaimCvText}\n</CV_CONTENT>` }]),
};
const unsupportedSourceClaimRoast = {
  ...roastScaffold,
  sections: [
    {
      name: 'Experience',
      score: 40,
      verdict: 'Needs stronger evidence.',
      rewrite: 'Engineering Manager at Globex since April 2025. Managed 12 engineers with Kubernetes.',
    },
  ],
};
const groundedSourceClaimRoast = {
  ...roastScaffold,
  sections: [
    {
      name: 'Experience',
      score: 70,
      verdict: 'Uses verified evidence.',
      rewrite: 'Software Engineer at Acme. Built APIs with Python and reduced latency by 20 %.',
    },
  ],
};

describe('AI job execution', () => {
  beforeEach(() => {
    recorder = recordingAdapter(reply({ ok: true }));
  });

  afterEach(() => {
    // Nothing global to restore: the adapter is injected, not mocked.
  });

  it('makes one bounded attempt on the sync path', async () => {
    await executeSyncAiCall(
      {
        // A type with no persisted AI shape: this test is about the retry and
        // timeout plumbing, not about any feature's output contract.
        type: 'extractJob',
        systemPrompt: 'system',
        userMessage: JSON.stringify([{ type: 'text', text: 'user' }]),
        toolDefinition: JSON.stringify({ name: 'submit', description: '', input_schema: { type: 'object' } }),
        toolChoiceType: 'tool',
        toolChoiceName: 'submit',
        model: PRIMARY_MODEL,
        maxTokens: 100,
        temperature: 0,
      },
      { adapter: recorder.adapter },
    );

    expect(recorder.calls()).toBe(1);
    expect(recorder.requests[0]).toMatchObject({
      model: PRIMARY_MODEL,
      timeoutMs: 45_000,
      maxRetries: 0,
    });
  });

  it('normalizes recoverable Resume Builder arrays without retrying', async () => {
    recorder = recordingAdapter(
      reply({
        sections: JSON.stringify([
          {
            ...validResumeOutput.sections[0],
            tips: JSON.stringify(validResumeOutput.sections[0].tips),
          },
        ]),
        atsKeywords: JSON.stringify(validResumeOutput.atsKeywords),
      }),
    );

    await expect(run(resumeParams)).resolves.toEqual({
      result: validResumeOutput,
      modelUsed: PRIMARY_MODEL,
    });
    expect(recorder.calls()).toBe(1);
  });

  it('repairs recoverable Resume Builder grounding without retrying', async () => {
    recorder = recordingAdapter(
      reply({
        sections: [
          {
            sectionName: 'Experiencia',
            originalText: 'Colaboré con el equipo de producto.',
            improvedText: 'Lideré la estrategia y el roadmap con un impacto de [X]%.',
            tips: ['Mantén únicamente los datos reales y verificados.'],
          },
        ],
        atsKeywords: ['producto'],
      }),
    );

    await expect(run(resumeParams)).resolves.toEqual({
      result: {
        sections: [
          {
            sectionName: 'Experiencia',
            originalText: 'Colaboré con el equipo de producto.',
            improvedText: 'Colaboré con el equipo de producto.',
            tips: [
              'Los campos pendientes deben resolverse con datos concretos o quedar fuera del CV.',
              'Las responsabilidades y logros deben estar respaldados por la experiencia.',
            ],
          },
        ],
        atsKeywords: ['producto'],
      },
      modelUsed: PRIMARY_MODEL,
    });
    expect(recorder.calls()).toBe(1);
  });

  it('removes production editorial tips and repairs a malformed objective without retrying', async () => {
    const originalText =
      'Director de Transformación Operativa y Producto B2B. Busco una posición estable en Madrid con responsabilidad sobre transformación operativa y producto.';
    recorder = recordingAdapter(
      reply({
        sections: [
          {
            sectionName: 'Objetivo profesional',
            originalText,
            improvedText:
              'Director de Transformación Operativa y Busco una posición estable en Madrid con responsabilidad sobre transformación operativa y producto.',
            tips: [
              'Confirma el contrato.',
              'Aclara el alcance.',
              'Resuelve la contradicción.',
              'Corrige las fechas.',
              'Si confirmas la cifra, indícala.',
            ],
          },
        ],
        atsKeywords: ['Transformación Operativa'],
      }),
    );

    await expect(
      run({
        ...resumeParams,
        userMessage: JSON.stringify([
          {
            type: 'text',
            text: `<ORIGINAL_CV>\n${JSON.stringify(originalText)}\n</ORIGINAL_CV>`,
          },
        ]),
      }),
    ).resolves.toEqual({
      result: {
        sections: [
          {
            sectionName: 'Objetivo profesional',
            originalText,
            improvedText:
              'Director de Transformación Operativa. Busco una posición estable en Madrid con responsabilidad sobre transformación operativa y producto.',
            tips: ['La sección debe contener solo información respaldada y sin datos pendientes.'],
          },
        ],
        atsKeywords: ['Transformación Operativa'],
      },
      modelUsed: PRIMARY_MODEL,
    });
    expect(recorder.calls()).toBe(1);
  });

  it('retries malformed Resume Builder output once and returns the valid reroll', async () => {
    recorder = recordingAdapter(reply({ sections: { unexpected: true }, atsKeywords: [] }), reply(validResumeOutput));

    await expect(run(resumeParams)).resolves.toEqual({
      result: validResumeOutput,
      modelUsed: PRIMARY_MODEL,
    });
    expect(recorder.calls()).toBe(2);
    expect(recorder.requests[1].content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'text',
          text: expect.stringContaining('Do not add or upgrade leadership'),
        }),
      ]),
    );
    expect(recorder.requests[0]).toMatchObject({ timeoutMs: 90_000, maxRetries: 1 });
    expect(recorder.requests[1]).toMatchObject({ timeoutMs: 90_000, maxRetries: 0 });
  });

  it('retries when grounding removes every Resume Builder section', async () => {
    recorder = recordingAdapter(
      reply({
        sections: [
          {
            sectionName: 'Experience',
            originalText: 'Email: XXX',
            improvedText: 'Email: [EMAIL]',
            tips: ['Add contact details'],
          },
        ],
        atsKeywords: ['Email'],
      }),
      reply(validResumeOutput),
    );

    await expect(run(resumeParams)).resolves.toEqual({
      result: validResumeOutput,
      modelUsed: PRIMARY_MODEL,
    });
    expect(recorder.calls()).toBe(2);
    expect(recorder.requests[1].content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'text',
          text: expect.stringContaining('Invalid Resume Builder grounding: sections'),
        }),
      ]),
    );
  });

  it('rerolls a response that omitted tool_use', async () => {
    recorder = recordingAdapter(emptyReply(), reply(validResumeOutput));

    await expect(run(resumeParams)).resolves.toEqual({
      result: validResumeOutput,
      modelUsed: PRIMARY_MODEL,
    });
    expect(recorder.calls()).toBe(2);
    expect(recorder.requests[1].content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'text',
          text: expect.stringContaining('No tool payload in response'),
        }),
      ]),
    );
  });

  it('fails on its own model after the one transport retry the background path allows', async () => {
    recorder = recordingAdapter(new Error('primary unavailable'), reply({ ok: true }));

    await expect(run({ ...resumeParams, type: 'extractJob' })).rejects.toThrow('primary unavailable');

    expect(recorder.calls()).toBe(1);
    expect(recorder.requests[0]).toMatchObject({ model: PRIMARY_MODEL, timeoutMs: 90_000, maxRetries: 1 });
  });

  it('fails after three malformed Resume Builder outputs', async () => {
    recorder = recordingAdapter(reply({ sections: { unexpected: true }, atsKeywords: [] }));

    await expect(run(resumeParams)).rejects.toThrow(AI_JOB_ERRORS.malformedToolOutput);
    expect(recorder.calls()).toBe(3);
  });

  it('shares the Resume Builder retry budget between truncation and semantic correction', async () => {
    recorder = recordingAdapter(
      truncatedReply(),
      reply({ sections: { unexpected: true }, atsKeywords: [] }),
      reply(validResumeOutput),
    );

    await expect(run(resumeParams)).resolves.toEqual({
      result: validResumeOutput,
      modelUsed: PRIMARY_MODEL,
    });
    expect(recorder.calls()).toBe(3);
    expect(recorder.requests[1]).toMatchObject({ model: PRIMARY_MODEL, maxTokens: 200 });
    expect(recorder.requests[2]).toMatchObject({ model: PRIMARY_MODEL, maxTokens: 200 });
  });

  it('fails fast on malformed Resume Builder output in the synchronous MCP path', async () => {
    recorder = recordingAdapter(reply({ sections: { unexpected: true }, atsKeywords: [] }));

    await expect(executeSyncAiCall(resumeParams, { adapter: recorder.adapter })).rejects.toThrow(
      AI_JOB_ERRORS.malformedToolOutput,
    );
    expect(recorder.calls()).toBe(1);
  });

  it('repairs a CV Roast that contradicts verified dates without rerolling', async () => {
    recorder = recordingAdapter(reply({ ...roastScaffold, hardTruths: ['Marzo 2026 está en el futuro.'] }));

    await expect(run(cvRoastParams)).resolves.toEqual({
      result: {
        ...roastScaffold,
        hardTruths: ['Revisa la cronología y describe cada periodo según las fechas que aparecen realmente en el CV.'],
      },
      modelUsed: PRIMARY_MODEL,
    });
    expect(recorder.calls()).toBe(1);
  });

  it('repairs age-based CV Roast output in the synchronous MCP path', async () => {
    recorder = recordingAdapter(reply({ ...roastScaffold, hardTruths: ['A los 50 años deberías ser VP.'] }));

    await expect(executeSyncAiCall(cvRoastParams, { adapter: recorder.adapter })).resolves.toEqual({
      result: {
        ...roastScaffold,
        hardTruths: [
          'Elimina los datos personales no necesarios del CV; no deben influir en la evaluación profesional.',
        ],
      },
      modelUsed: PRIMARY_MODEL,
    });
    expect(recorder.calls()).toBe(1);
  });

  it('rerolls an unsupported CV Roast source claim and accepts only a grounded replacement', async () => {
    recorder = recordingAdapter(reply(unsupportedSourceClaimRoast), reply(groundedSourceClaimRoast));

    await expect(run(sourceClaimCvRoastParams)).resolves.toEqual({
      result: groundedSourceClaimRoast,
      modelUsed: PRIMARY_MODEL,
    });
    expect(recorder.calls()).toBe(2);
    expect(recorder.requests[1].content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'text',
          text: expect.stringMatching(/unsupported-source-claim.*sections\[0\]\.rewrite/u),
        }),
      ]),
    );
  });

  it('drops optional copy after every CV Roast retry repeats an unsupported source claim', async () => {
    recorder = recordingAdapter(reply(unsupportedSourceClaimRoast));

    await expect(run(sourceClaimCvRoastParams)).resolves.toEqual({
      result: {
        ...unsupportedSourceClaimRoast,
        sections: [
          {
            name: 'Experience',
            score: 40,
            verdict: 'Needs stronger evidence.',
          },
        ],
      },
      modelUsed: PRIMARY_MODEL,
    });
    expect(recorder.calls()).toBe(2);
  });
});
