import { describe, expect, it } from 'vitest';
import { buildResumeQuestionsJobParams } from '@/lib/ai/client';
import { validateResumeQuestionsOutput } from '@/lib/ai/utils/validate-resume-questions';
import type { Id } from '../../../../../convex/_generated/dataModel';

const document = {
  header: { name: 'Pablo' },
  summary: '',
  experiences: [
    {
      company: 'Logística Centro',
      role: 'Becario de análisis de datos',
      bullets: ['Hacía los informes semanales en Excel y Power BI'],
    },
  ],
  education: [],
  skills: [],
  languages: [],
  certifications: [],
  customSections: [],
};

const params = buildResumeQuestionsJobParams(
  {
    document,
    target: 'experiences.0.bullets',
    currentText: document.experiences[0].bullets[0],
    material: [{ title: 'Evaluación.txt', text: 'Sus informes llegaban a 12 jefes de almacén cada lunes.' }],
  },
  'doc_1' as Id<'resumeDocuments'>,
  'es',
);

describe('resume questions', () => {
  it('asks in the person’s language and carries the material as data', () => {
    expect(params.systemPrompt).toMatch(/hasta 3 preguntas/i);
    expect(params.userMessage).toContain('Evaluación.txt');
    expect(JSON.parse(params.toolDefinition).name).toBe('ask_resume_questions');
  });

  it('keeps up to three short questions and only suggestions the material or CV supports', () => {
    const out = validateResumeQuestionsOutput(
      {
        questions: [
          {
            question: '¿A cuántas personas llegaban esos informes?',
            why: 'Da escala.',
            suggestion: '12 jefes de almacén',
          },
          { question: '¿Cuánto tiempo ahorraste?', why: 'Resultado.', suggestion: 'Unas 300 horas al año' },
          { question: '¿Qué edad tienes?', why: 'x', suggestion: '' },
          { question: '¿Usabas DAX en Power BI?', why: 'Herramienta.', suggestion: '' },
          { question: '¿Cuántos almacenes?', why: 'Escala.', suggestion: '' },
        ],
      },
      params.userMessage,
    );
    expect(out.questions).toHaveLength(3);
    expect(out.questions[0]).toMatchObject({ suggestion: '12 jefes de almacén', source: 'Evaluación.txt' });
    // An invented figure is never offered as a ready answer; the question stays.
    expect(out.questions[1]).toMatchObject({ question: '¿Cuánto tiempo ahorraste?', suggestion: '' });
    expect(out.questions.map((q) => q.question)).not.toContain('¿Qué edad tienes?');
  });

  it('accepts having nothing to ask', () => {
    expect(validateResumeQuestionsOutput({ questions: [] }, params.userMessage)).toEqual({ questions: [] });
  });

  it('drops protected-data questions in every language, not ordinary ones that share letters', () => {
    const ask = (question: string) =>
      validateResumeQuestionsOutput({ questions: [{ question, why: '', suggestion: '' }] }, params.userMessage)
        .questions;
    for (const blocked of ['¿Qué edad tienes?', 'Quel âge avez-vous ?', 'Do you have children?', 'Sei sposata?']) {
      expect(ask(blocked)).toEqual([]);
    }
    for (const fine of ['How many agents did you lead?', 'Which healthcare clients?', 'How many children per class?']) {
      expect(ask(fine)).toHaveLength(1);
    }
  });
});
