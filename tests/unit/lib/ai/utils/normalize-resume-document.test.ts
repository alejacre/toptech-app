// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizeResumeDocumentContent } from '@/lib/ai/utils/normalize-resume-document';
import { validateAgainstConvex } from '../../../../../convex/lib/convexShape';
import { resumeDocumentContentValidator } from '../../../../../convex/lib/resumeDocumentValidators';

const strictToolOutput = {
  header: {
    name: 'Ada Lovelace',
    headline: '',
    email: 'ada@example.com',
    phone: '',
    location: 'London',
    linkedin: '',
    website: '',
  },
  summary: '  Analyst and engineer.  ',
  experiences: [
    {
      company: 'Babbage & Co',
      role: 'Engineer',
      location: '',
      startDate: '1842',
      endDate: '',
      bullets: ['Wrote the first program', '  Wrote the first program ', ''],
    },
    { company: '', role: '', location: '', startDate: '', endDate: '', bullets: [] },
  ],
  education: [{ school: 'Home', degree: 'Mathematics', field: '', startDate: '', endDate: '' }],
  skills: ['Mathematics', 'mathematics', 'Logic'],
  languages: ['English'],
  certifications: [],
  customSections: [
    { title: 'Publications', items: ['Notes on the Analytical Engine'] },
    { title: 'Empty', items: [] },
  ],
};

describe('normalizeResumeDocumentContent', () => {
  it('turns strict-mode empty strings into absent fields and drops empty rows', () => {
    const doc = normalizeResumeDocumentContent(strictToolOutput);

    expect(doc.header).toEqual({ name: 'Ada Lovelace', email: 'ada@example.com', location: 'London' });
    expect(doc.summary).toBe('Analyst and engineer.');
    expect(doc.experiences).toHaveLength(1);
    expect(doc.experiences[0]).toEqual({
      company: 'Babbage & Co',
      role: 'Engineer',
      startDate: '1842',
      bullets: ['Wrote the first program'],
    });
    expect(doc.education[0]).toEqual({ school: 'Home', degree: 'Mathematics' });
    expect(doc.skills).toEqual(['Mathematics', 'Logic']);
    expect(doc.customSections).toEqual([{ title: 'Publications', items: ['Notes on the Analytical Engine'] }]);
  });

  it('produces a payload the save shape accepts', () => {
    const doc = normalizeResumeDocumentContent(strictToolOutput);
    expect(validateAgainstConvex(resumeDocumentContentValidator, doc)).toEqual([]);
  });

  it('caps oversized lists instead of failing the extraction', () => {
    const doc = normalizeResumeDocumentContent({
      skills: Array.from({ length: 100 }, (_, i) => `skill ${i}`),
      experiences: Array.from({ length: 40 }, (_, i) => ({ company: `c${i}`, role: 'r', bullets: [] })),
    });
    expect(doc.skills).toHaveLength(60);
    expect(doc.experiences).toHaveLength(30);
  });

  it('collapses garbage to an empty document rather than throwing', () => {
    for (const input of [null, 'text', 42, [], { header: 'nope', experiences: 'nope', skills: { a: 1 } }]) {
      const doc = normalizeResumeDocumentContent(input);
      expect(validateAgainstConvex(resumeDocumentContentValidator, doc)).toEqual([]);
      expect(doc).toEqual({
        header: {},
        summary: '',
        experiences: [],
        education: [],
        skills: [],
        languages: [],
        certifications: [],
        customSections: [],
      });
    }
  });
});
