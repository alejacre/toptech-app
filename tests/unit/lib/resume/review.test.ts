// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { reviewResume, resumeStrength } from '@/lib/resume/review';
import type { ResumeDocumentContent } from '../../../../convex/lib/resumeDocumentValidators';

const strong: ResumeDocumentContent = {
  header: {
    name: 'Lucía Ferrer',
    headline: 'Especialista en marketing digital',
    email: 'lucia@example.com',
    phone: '600 000 000',
    location: 'Valencia',
  },
  summary:
    'Especialista en marketing digital con tres años en ecommerce. Gestiono campañas de Meta Ads y Google Ads con presupuestos de 4.000 € al mes.',
  experiences: [
    {
      company: 'Bellanatura',
      role: 'Especialista en marketing digital',
      startDate: '03/2023',
      bullets: [
        'Aumenté un 35 % las ventas online con campañas de Meta Ads',
        'Reduje un 20 % el coste por adquisición optimizando Google Ads',
      ],
    },
    {
      company: 'Faro Creativo',
      role: 'Ejecutiva de cuentas',
      startDate: '09/2021',
      endDate: '12/2022',
      bullets: [
        'Coordiné 12 cuentas de clientes con diseño y redacción',
        'Preparé 30 informes mensuales de resultados',
      ],
    },
  ],
  education: [{ school: 'Universitat de València', degree: 'Grado en Publicidad', startDate: '2017', endDate: '2021' }],
  skills: ['Meta Ads', 'Google Ads', 'Google Analytics', 'SEO', 'Copywriting', 'Canva'],
  languages: ['Inglés C1'],
  certifications: [],
  customSections: [],
};

const ids = (content: ResumeDocumentContent, level?: 'student' | 'experienced' | 'switcher') =>
  reviewResume(content, { careerLevel: level, locale: 'es' }).map((issue) => issue.id);

describe('reviewResume', () => {
  it('finds nothing essential in a complete, quantified CV', () => {
    const issues = reviewResume(strong, { locale: 'es' });
    expect(issues.filter((i) => i.level === 'must')).toEqual([]);
    expect(resumeStrength(strong, issues)).toBeGreaterThanOrEqual(85);
  });

  it('flags missing contact details with the field to focus', () => {
    const issues = reviewResume({ ...strong, header: { name: 'Lucía' } }, { locale: 'es' });
    expect(issues.find((i) => i.id === 'email')).toMatchObject({ level: 'must', path: 'header.email' });
    expect(issues.find((i) => i.id === 'phone')).toMatchObject({ level: 'should', path: 'header.phone' });
  });

  it('points at a task-style bullet and offers the AI fix there', () => {
    const content = {
      ...strong,
      experiences: [
        {
          ...strong.experiences[0],
          bullets: ['Responsable de las redes sociales de la marca', 'Aumenté un 35 % las ventas'],
        },
      ],
    };
    const weak = reviewResume(content, { locale: 'es' }).find((i) => i.key === 'weakOpener');
    expect(weak).toMatchObject({ path: 'experiences.0.bullets.0', aiFix: 'bullet' });
  });

  it('recognises task-style openers in English too', () => {
    const content = {
      ...strong,
      experiences: [
        { ...strong.experiences[0], bullets: ['Responsible for the social media accounts', 'Grew sales by 35%'] },
      ],
    };
    expect(reviewResume(content, { locale: 'en' }).some((i) => i.key === 'weakOpener')).toBe(true);
  });

  it('recognises French task headers set off by a colon or ending in an accented word', () => {
    const fr = (bullet: string) =>
      reviewResume(
        { ...strong, experiences: [{ ...strong.experiences[0], bullets: [bullet, 'Hausse de 35 % des ventes'] }] },
        { locale: 'fr' },
      )
        .filter((i) => i.key === 'weakOpener')
        .map((i) => i.path);
    expect(fr('Missions : gestion des réseaux sociaux')).toEqual(['experiences.0.bullets.0']);
    expect(fr('Tâches : suivi des campagnes')).toEqual(['experiences.0.bullets.0']);
    expect(fr('Aide à la gestion des campagnes')).toEqual(['experiences.0.bullets.0']);
    expect(fr('Missionné pour lancer 3 marchés')).toEqual([]);
  });

  it('asks for a figure only where a bullet has none', () => {
    const content = {
      ...strong,
      experiences: [
        { ...strong.experiences[0], bullets: ['Gestioné las campañas de la marca', 'Aumenté un 35 % las ventas'] },
      ],
    };
    const numbers = reviewResume(content, { locale: 'es' }).filter((i) => i.key === 'noNumber');
    expect(numbers.map((i) => i.path)).toEqual(['experiences.0.bullets.0']);
  });

  it('measures the gap between consecutive roles', () => {
    const content = {
      ...strong,
      experiences: [
        { ...strong.experiences[0], startDate: '01/2024' },
        { ...strong.experiences[1], endDate: '01/2023' },
      ],
    };
    expect(reviewResume(content, { locale: 'es' }).find((i) => i.key === 'gap')?.params).toEqual({ months: 12 });
    expect(ids(strong)).not.toContain('gap-0');
  });

  it('does not report a gap a longer overlapping role covers', () => {
    const content = {
      ...strong,
      experiences: [
        { ...strong.experiences[0], startDate: '01/2023', endDate: undefined },
        { ...strong.experiences[1], startDate: '01/2020', endDate: '06/2020' },
        { ...strong.experiences[1], company: 'Larga', startDate: '01/2018', endDate: '12/2022' },
      ],
    };
    expect(reviewResume(content, { locale: 'es' }).some((i) => i.key === 'gap')).toBe(false);

    const uncovered = {
      ...content,
      experiences: [content.experiences[0], content.experiences[1], { ...content.experiences[2], endDate: '12/2021' }],
    };
    expect(reviewResume(uncovered, { locale: 'es' }).find((i) => i.key === 'gap')).toMatchObject({
      params: { months: 13 },
      path: 'experiences.2.endDate',
    });
  });

  it('reads written month names when measuring gaps', () => {
    const content = {
      ...strong,
      experiences: [
        { ...strong.experiences[0], startDate: 'Jun 2020', endDate: undefined },
        { ...strong.experiences[1], startDate: 'feb. 2018', endDate: 'Dic 2019' },
      ],
    };
    expect(reviewResume(content, { locale: 'es' }).some((i) => i.key === 'gap')).toBe(false);
    const later = {
      ...content,
      experiences: [{ ...content.experiences[0], startDate: 'septembre 2020' }, content.experiences[1]],
    };
    expect(reviewResume(later, { locale: 'fr' }).find((i) => i.key === 'gap')?.params).toEqual({ months: 9 });
  });

  it('flags French first person only on the pronoun, not on words that start like it', () => {
    const bullets = (list: string[]) => ({ ...strong, experiences: [{ ...strong.experiences[0], bullets: list }] });
    const fr = (list: string[]) => reviewResume(bullets(list), { locale: 'fr' }).filter((i) => i.key === 'firstPerson');
    expect(fr(['Management de 5 personnes sur 2 sites', 'Maîtrise de 3 outils de mesure'])).toEqual([]);
    expect(fr(["J'ai géré 3 comptes clés", 'Gestion de mon équipe de 4 personnes'])).toHaveLength(2);
  });

  it('adapts to the career stage', () => {
    const student = { ...strong, experiences: [], education: [] };
    expect(ids(student, 'experienced')).toContain('no-experience');
    expect(ids(student, 'student')).not.toContain('no-experience');
    expect(
      reviewResume(student, { careerLevel: 'student', locale: 'es' }).find((i) => i.id === 'no-education')?.level,
    ).toBe('must');
  });

  it('warns about protected personal data anywhere in the document', () => {
    expect(ids({ ...strong, summary: `${strong.summary} Estado civil: casada.` })).toContain('personal-data');
    expect(ids({ ...strong, summary: `${strong.summary} Date of birth: 1990.` })).toContain('personal-data');
  });
});

describe('resumeStrength', () => {
  it('is 0 for an empty document and stays out of the green band while something essential is missing', () => {
    const empty: ResumeDocumentContent = {
      ...strong,
      header: {},
      summary: '',
      experiences: [],
      education: [],
      skills: [],
      languages: [],
    };
    expect(resumeStrength(empty, reviewResume(empty, { locale: 'es' }))).toBe(0);
    const noEmail = { ...strong, header: { ...strong.header, email: undefined } };
    expect(resumeStrength(noEmail, reviewResume(noEmail, { locale: 'es' }))).toBeLessThan(70);
  });
});
