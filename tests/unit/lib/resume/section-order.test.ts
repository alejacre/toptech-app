// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { resumeSectionOrder } from '@/lib/resume/section-order';

describe('resumeSectionOrder', () => {
  it('leads with experience by default and for career changers', () => {
    expect(resumeSectionOrder(undefined).slice(0, 3)).toEqual(['summary', 'experiences', 'education']);
    expect(resumeSectionOrder('switcher')).toEqual(resumeSectionOrder('experienced'));
  });

  it('puts education and projects before experience for students', () => {
    expect(resumeSectionOrder('student').slice(0, 4)).toEqual([
      'summary',
      'education',
      'customSections',
      'experiences',
    ]);
  });

  it('always lists every body section exactly once', () => {
    for (const level of [undefined, 'student', 'experienced', 'switcher'] as const) {
      expect([...resumeSectionOrder(level)].sort()).toEqual(
        ['certifications', 'customSections', 'education', 'experiences', 'languages', 'skills', 'summary'].sort(),
      );
    }
  });
});
