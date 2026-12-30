// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { resumeDocumentToText } from '@/lib/resume/document-text';

describe('resumeDocumentToText', () => {
  it('writes the CV in reading order, with the headings of its own language, and skips empty sections', () => {
    const text = resumeDocumentToText({
      locale: 'en',
      header: { name: 'Ana Ruiz', headline: 'Backend Engineer', email: 'ana@example.com' },
      summary: 'Builds payment systems.',
      experiences: [{ company: 'Acme', role: 'SDE', startDate: '2021', endDate: '2024', bullets: ['Cut latency 40%'] }],
      education: [],
      skills: ['Go', 'SQL'],
      languages: [],
      certifications: [],
      customSections: [{ title: 'Projects', items: ['Open-source CLI'] }],
    });

    expect(text).toBe(
      [
        'Ana Ruiz — Backend Engineer',
        'ana@example.com',
        '',
        'Professional summary',
        'Builds payment systems.',
        '',
        'Experience',
        'SDE — Acme · 2021 – 2024',
        '- Cut latency 40%',
        '',
        'Skills',
        'Go, SQL',
        '',
        'Projects',
        'Open-source CLI',
      ].join('\n'),
    );
  });

  it('follows the document language and career level when it carries them', () => {
    const content = {
      header: {},
      summary: '',
      experiences: [{ company: 'Acme', role: 'Becaria', location: 'Madrid', startDate: '2024', bullets: [' '] }],
      education: [{ school: 'UCM', degree: 'Grado', field: 'Economía', startDate: '2020', endDate: '2024' }],
      skills: [],
      languages: [],
      certifications: [],
      customSections: [],
    };
    expect(resumeDocumentToText({ ...content, locale: 'es', careerLevel: 'student' })).toBe(
      [
        'Formación',
        'Grado — Economía · UCM · 2020 – 2024',
        '',
        'Experiencia',
        'Becaria — Acme · Madrid · 2024 – Actualidad',
      ].join('\n'),
    );
  });
});
