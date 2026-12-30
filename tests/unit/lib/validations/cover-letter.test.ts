// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { coverLetterSchema } from '@/lib/validations/cover-letter';
import { testSchemaValidation, expectParseSuccess } from '../../../helpers/validation-test-factory';
import { routing } from '@/i18n/routing';

describe('coverLetterSchema', () => {
  const validBase = {
    company: 'Google',
    role: 'Software Engineer',
    tone: 'professional',
  };

  testSchemaValidation({
    schema: coverLetterSchema,
    valid: [
      { name: 'minimal valid payload', data: validBase },
      {
        name: 'full valid payload',
        data: {
          ...validBase,
          jobDescription: 'Build APIs and microservices',
          cvContent: 'Senior engineer with 5 years experience',
          locale: 'en',
          email: 'user@test.com',
          jobApplicationId: 'app_123',
        },
      },
      { name: 'company at max length (200)', data: { ...validBase, company: 'A'.repeat(200) } },
      { name: 'role at max length (200)', data: { ...validBase, role: 'A'.repeat(200) } },
      ...routing.locales.map((locale) => ({ name: `locale = ${locale}`, data: { ...validBase, locale } })),
      { name: 'tone = enthusiastic', data: { ...validBase, tone: 'enthusiastic' } },
      { name: 'tone = concise', data: { ...validBase, tone: 'concise' } },
      { name: 'tone = creative', data: { ...validBase, tone: 'creative' } },
    ],
    invalid: [
      { name: 'empty object', data: {} },
      { name: 'missing company', data: { role: 'SWE', tone: 'professional' } },
      { name: 'empty company', data: { ...validBase, company: '' } },
      { name: 'company too long (201)', data: { ...validBase, company: 'A'.repeat(201) } },
      { name: 'missing role', data: { company: 'Google', tone: 'professional' } },
      { name: 'empty role', data: { ...validBase, role: '' } },
      { name: 'role too long (201)', data: { ...validBase, role: 'A'.repeat(201) } },
      { name: 'missing tone', data: { company: 'Google', role: 'SWE' } },
      { name: 'invalid tone', data: { ...validBase, tone: 'aggressive' } },
      { name: 'invalid locale', data: { ...validBase, locale: 'de' } },
    ],
  });

  describe('defaults', () => {
    it('should default locale to "es"', () => {
      const result = coverLetterSchema.safeParse(validBase);
      expect(expectParseSuccess(result).locale).toBe('es');
    });

    it('should default jobDescription to empty string', () => {
      const result = coverLetterSchema.safeParse(validBase);
      expect(expectParseSuccess(result).jobDescription).toBe('');
    });

    it('should default cvContent to empty string', () => {
      const result = coverLetterSchema.safeParse(validBase);
      expect(expectParseSuccess(result).cvContent).toBe('');
    });
  });

  describe('tone enum', () => {
    it.each(['professional', 'enthusiastic', 'concise', 'creative'] as const)('should accept tone "%s"', (tone) => {
      const result = coverLetterSchema.safeParse({ ...validBase, tone });
      expect(result.success).toBe(true);
    });
  });
});
