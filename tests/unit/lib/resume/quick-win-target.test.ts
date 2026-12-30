// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  classifyQuickWin,
  guessQuickWinSection,
  matchQuickWinByText,
  quickWinTargetOptions,
  suggestQuickWinTarget,
} from '@/lib/resume/quick-win-target';

const content = {
  header: { name: 'Ada', headline: 'Data engineer' },
  summary: 'Busco contrato freelance remoto sin gestión de personas.',
  experiences: [
    { company: 'Babbage', role: 'Engineer', bullets: ['Lideré la migración a dbt', 'Construí el pipeline'] },
  ],
  education: [],
  skills: ['SQL'],
  languages: [],
  certifications: ['AWS SAA (en curso)'],
  customSections: [{ title: 'Publicaciones', items: ['Notas sobre la máquina analítica'] }],
};

/**
 * Every quick win of a roast said "we could not find
 * this text" because the roast tool marks `before` optional and the model sent
 * none. Advice without a `before` must still land on a field: the one its
 * words point at, or one the user picks.
 */
describe('quick win targets', () => {
  it('lists every assist-able field in reading order', () => {
    expect(quickWinTargetOptions(content).map((o) => o.path)).toEqual([
      'summary',
      'header.headline',
      'experiences.0.bullets.0',
      'experiences.0.bullets.1',
      'skills.0',
      'certifications.0',
      'customSections.0.items.0',
    ]);
  });

  it('still prefers the field that contains the before text', () => {
    const win = {
      action: 'Cuantifica',
      before: 'Construí el pipeline',
      after: 'Construí el pipeline (x3)',
      impact: 'alto',
    };
    expect(matchQuickWinByText(content, win)).toBe('experiences.0.bullets.1');
    expect(suggestQuickWinTarget(content, win)).toBe('experiences.0.bullets.1');
  });

  it('reads the section from the advice when there is no before text', () => {
    const objective = {
      action: 'Resuelve la contradicción entre tu objetivo profesional (freelance remoto) y el puesto.',
      after: 'Reescribe el objetivo desde cero.',
      impact: 'alto',
    };
    const dates = {
      action: 'Revisa la cronología y describe cada periodo según las fechas del CV.',
      after: '',
      impact: 'medio',
    };
    const certs = { action: 'Marca las certificaciones en curso como tal.', after: '', impact: 'medio' };
    expect(guessQuickWinSection(objective)).toBe('summary');
    expect(suggestQuickWinTarget(content, objective)).toBe('summary');
    expect(suggestQuickWinTarget(content, dates)).toBe('experiences.0.bullets.0');
    expect(suggestQuickWinTarget(content, certs)).toBe('certifications.0');
  });

  it('suggests nothing when the section the advice names is absent, instead of landing on the summary', () => {
    // A chronology tip on a document with no structured experiences used to be
    // preselected on the summary, which the tip has nothing to do with.
    const languages = { action: 'Añade tu nivel de idiomas.', after: '', impact: 'bajo' };
    expect(suggestQuickWinTarget(content, languages)).toBeNull();
    const age = { action: 'Elimina la edad y la fecha de nacimiento.', after: '', impact: 'alto' };
    expect(guessQuickWinSection(age)).toBeNull();
    expect(suggestQuickWinTarget(content, age)).toBeNull();
  });

  it('tells rewrites (a field the AI can propose on) from tasks (done by hand)', () => {
    const kind = (action: string) => classifyQuickWin({ action, after: '', impact: 'x' });
    expect(kind('Resuelve la contradicción del objetivo profesional; reescribe el objetivo desde cero.')).toBe(
      'rewrite',
    );
    expect(kind('Marca claramente las certificaciones en curso como tal.')).toBe('rewrite');
    expect(kind('Cuantifica tus logros con cifras reales.')).toBe('rewrite');
    expect(kind('Revisa la cronología y describe cada periodo según las fechas del CV.')).toBe('task');
    expect(kind('Elimina la edad y la fecha de nacimiento del CV.')).toBe('task');
    expect(kind('Reduce el CV a una página.')).toBe('task');
    // Rewrite verbs win: reviewing AND rewriting is a rewrite.
    expect(kind('Revisa el resumen y reescríbelo en primera persona.')).toBe('rewrite');
  });
});
