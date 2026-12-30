// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { resumeDocumentBlocks } from '@/lib/resume/document-blocks';
import { buildResumeDocumentXml } from '@/lib/resume/docx';
import { resumeDocumentToText } from '@/lib/resume/document-text';
import type { ResumeDocumentContent } from '../../../../convex/lib/resumeDocumentValidators';

const content: ResumeDocumentContent = {
  header: { name: 'Ana Ruiz', email: 'ana@example.com', phone: '', location: 'Madrid' },
  summary: '  ',
  experiences: [
    { company: 'Acme', role: 'SDE', location: 'Remote', startDate: '2021', bullets: ['Cut latency 40%', ' '] },
  ],
  education: [{ school: 'UPM', degree: 'MSc', field: 'CS', endDate: '2020' }],
  skills: ['Go', ''],
  languages: [],
  certifications: [],
  customSections: [
    { title: 'Projects', items: ['CLI'] },
    { title: 'Empty', items: [' '] },
  ],
};

describe('resumeDocumentBlocks', () => {
  it('lays the CV out once: headings in its language, entries with dates and place, blanks dropped', () => {
    const layout = resumeDocumentBlocks(content, 'en');

    expect(layout.header).toEqual({ name: 'Ana Ruiz', headline: undefined, contact: ['ana@example.com', 'Madrid'] });
    expect(layout.blocks).toEqual([
      {
        section: 'experiences',
        heading: 'Experience',
        kind: 'entries',
        entries: [{ title: 'SDE — Acme', dates: '2021 – Present', place: 'Remote', bullets: ['Cut latency 40%'] }],
      },
      {
        section: 'education',
        heading: 'Education',
        kind: 'entries',
        entries: [{ title: 'MSc — CS', dates: '2020', place: 'UPM', bullets: [] }],
      },
      { section: 'skills', heading: 'Skills', kind: 'inline', items: ['Go'] },
      { section: 'customSections', heading: 'Projects', kind: 'bullets', items: ['CLI'] },
    ]);
  });

  it('puts education and projects first for a student and falls back to Spanish for an unknown locale', () => {
    const layout = resumeDocumentBlocks(content, 'de', 'student');
    expect(layout.blocks.map((block) => block.heading)).toEqual(['Formación', 'Projects', 'Experiencia', 'Aptitudes']);
  });

  it('is what the DOCX and the text export print: the place on its own line, not glued to the dates', () => {
    const xml = buildResumeDocumentXml(content, 'en');
    expect(xml).toContain('<w:t xml:space="preserve">Remote</w:t>');
    expect(xml).not.toContain('Present  ·  Remote');
    expect(resumeDocumentToText({ ...content, locale: 'en' })).toContain('SDE — Acme · Remote · 2021 – Present');
  });
});
