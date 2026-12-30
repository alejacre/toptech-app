// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getTextAtPath, isAssistTarget, isListTarget, setTextAtPath } from '@/lib/resume/document-paths';

const content = {
  header: { name: 'Ada', headline: 'Engineer' },
  summary: 'Summary',
  experiences: [{ company: 'B', role: 'R', bullets: ['b0', 'b1'] }],
  education: [{ school: 'S', degree: 'D' }],
  skills: ['s0'],
  languages: ['l0'],
  certifications: [],
  customSections: [{ title: 'Projects', items: ['p0'] }],
};

describe('document paths', () => {
  it('reads and writes only the closed set of assist targets', () => {
    expect(getTextAtPath(content, 'summary')).toBe('Summary');
    expect(getTextAtPath(content, 'header.headline')).toBe('Engineer');
    expect(getTextAtPath(content, 'experiences.0.bullets.1')).toBe('b1');
    expect(getTextAtPath(content, 'customSections.0.items.0')).toBe('p0');
    expect(getTextAtPath(content, 'experiences.0.bullets.9')).toBeNull();
    expect(getTextAtPath(content, 'experiences.0.company')).toBeNull();
    expect(getTextAtPath(content, 'header.email')).toBeNull();
    expect(getTextAtPath(content, '__proto__.x')).toBeNull();
    expect(isAssistTarget('skills.0')).toBe(true);
    expect(isAssistTarget('skills')).toBe(false);
  });

  it('writes immutably at the path and refuses unknown paths', () => {
    const next = setTextAtPath(content, 'experiences.0.bullets.1', 'new');
    expect(next?.experiences[0].bullets).toEqual(['b0', 'new']);
    expect(content.experiences[0].bullets).toEqual(['b0', 'b1']);
    expect(setTextAtPath(content, 'skills.0', 'TS')?.skills).toEqual(['TS']);
    expect(setTextAtPath(content, 'header.headline', '')?.header.headline).toBeUndefined();
    expect(setTextAtPath(content, 'education.0.school', 'x')).toBeNull();
  });

  it('treats a whole bullet or item list as one target, one entry per line', () => {
    const withBlank = { ...content, experiences: [{ ...content.experiences[0], bullets: ['b0', '  ', 'b1'] }] };
    expect(isListTarget('experiences.0.bullets')).toBe(true);
    expect(isListTarget('experiences.0.bullets.0')).toBe(false);
    expect(getTextAtPath(withBlank, 'experiences.0.bullets')).toBe('b0\nb1');
    expect(getTextAtPath(content, 'customSections.0.items')).toBe('p0');
    expect(getTextAtPath(content, 'experiences.3.bullets')).toBeNull();

    const next = setTextAtPath(content, 'experiences.0.bullets', '• First\n\n - Second \nThird');
    expect(next?.experiences[0].bullets).toEqual(['First', 'Second', 'Third']);
    expect(setTextAtPath(content, 'customSections.0.items', 'A\nB')?.customSections[0].items).toEqual(['A', 'B']);
  });

  it('caps a rewritten list at the per-experience limit', () => {
    const many = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
    expect(setTextAtPath(content, 'experiences.0.bullets', many)?.experiences[0].bullets).toHaveLength(15);
  });
});
