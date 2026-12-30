// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { keepStatedSkills } from '@/lib/onboarding/stated-skills';

const answers = [
  { response: 'Soy analista de datos, trabajo con Python y SQL a diario.' },
  { response: 'También uso Looker Studio y algo de C#. Quiero aprender estadística.' },
];

describe('keepStatedSkills', () => {
  it('keeps skills the user named, ignoring case and accents', () => {
    expect(keepStatedSkills(['python', 'SQL', 'Estadística'], answers)).toEqual(['python', 'SQL', 'Estadística']);
  });

  it('keeps multi-word and short symbolic skills when one of their words was said', () => {
    expect(keepStatedSkills(['Looker Studio dashboards', 'C#'], answers)).toEqual(['Looker Studio dashboards', 'C#']);
  });

  it('drops skills guessed from the role', () => {
    expect(keepStatedSkills(['Python', 'Tableau', 'Machine Learning', 'dbt'], answers)).toEqual(['Python']);
  });

  it('drops every skill in quick mode, where only option values are answered', () => {
    const quick = [{ response: 'Finanzas' }, { response: '2-5 años' }, { response: 'Data Analyst' }];
    expect(keepStatedSkills(['SQL', 'Excel', 'Análisis de datos'], quick)).toEqual([]);
  });

  it('tolerates junk input', () => {
    expect(keepStatedSkills(undefined, answers)).toEqual([]);
    expect(keepStatedSkills(['', 3, null, 'SQL'], answers)).toEqual(['SQL']);
  });
});
