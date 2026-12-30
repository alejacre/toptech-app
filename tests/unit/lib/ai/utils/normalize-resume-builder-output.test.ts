// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  InvalidResumeBuilderOutputError,
  normalizeResumeBuilderOutput,
  removeProtectedPersonalDetails,
} from '@/lib/ai/utils/normalize-resume-builder-output';

const validOutput = {
  sections: [
    {
      sectionName: 'Experience',
      originalText: 'Built internal tools',
      improvedText: 'Built internal tools used by 200 employees',
      tips: ['Add measurable impact'],
    },
  ],
  atsKeywords: ['TypeScript', 'Next.js'],
};

describe('normalizeResumeBuilderOutput', () => {
  it('removes explicit age and birth-date fields without removing years of experience', () => {
    expect(
      removeProtectedPersonalDetails(
        'Alex Example | Edad: 57 años | Fecha de nacimiento: 14/02/1969 | 20 años de experiencia',
      ),
    ).toBe('Alex Example | 20 años de experiencia');
  });

  it('preserves meaningful paragraph spacing after redaction', () => {
    expect(removeProtectedPersonalDetails('Alex Example\nEdad: 57 años\n\nResumen\n20 años de experiencia')).toBe(
      'Alex Example\n\nResumen\n20 años de experiencia',
    );
  });

  it('removes natural-language birth dates without removing career dates', () => {
    expect(
      removeProtectedPersonalDetails(
        'Nacida el 14 de febrero de 1969 | Directora de Operaciones desde febrero de 2024',
      ),
    ).toBe('Directora de Operaciones desde febrero de 2024');
  });

  it('redacts protected personal details from both original and improved text', () => {
    const normalized = normalizeResumeBuilderOutput({
      ...validOutput,
      sections: [
        {
          ...validOutput.sections[0],
          originalText: 'Age: 57 years old | Built internal tools',
          improvedText: 'DOB: 14-02-1969 | Built internal tools',
        },
      ],
    });

    expect(normalized.sections[0].originalText).toBe('Built internal tools');
    expect(normalized.sections[0].improvedText).toBe('Built internal tools');
  });

  it('returns a valid output and strips unknown model fields', () => {
    expect(
      normalizeResumeBuilderOutput({
        ...validOutput,
        unexpected: 'drop me',
        sections: [{ ...validOutput.sections[0], confidence: 0.9 }],
      }),
    ).toEqual(validOutput);
  });

  it('recovers JSON-encoded array fields before validation', () => {
    expect(
      normalizeResumeBuilderOutput({
        sections: JSON.stringify([
          {
            ...validOutput.sections[0],
            tips: JSON.stringify(validOutput.sections[0].tips),
          },
        ]),
        atsKeywords: `${JSON.stringify(validOutput.atsKeywords)};`,
      }),
    ).toEqual(validOutput);
  });

  it.each([
    ['non-object root', null],
    ['missing sections', { atsKeywords: ['TypeScript'] }],
    ['empty sections', { sections: [], atsKeywords: ['TypeScript'] }],
    [
      'partial section',
      {
        sections: [{ sectionName: 'Experience', originalText: '', tips: ['Add impact'] }],
        atsKeywords: ['TypeScript'],
      },
    ],
    [
      'invalid nested tips',
      {
        sections: [{ ...validOutput.sections[0], tips: 'not-json' }],
        atsKeywords: ['TypeScript'],
      },
    ],
    ['empty ATS keywords', { sections: validOutput.sections, atsKeywords: [] }],
  ])('rejects %s', (_label, value) => {
    expect(() => normalizeResumeBuilderOutput(value)).toThrow(InvalidResumeBuilderOutputError);
  });
});
