// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { salaryAnalysisSchema } from '@/lib/validations/salary';
import { testSchemaValidation, expectParseSuccess } from '../../../helpers/validation-test-factory';

describe('salaryAnalysisSchema', () => {
  const validBase = {
    role: 'Software Engineer',
    location: 'Madrid',
    yearsExperience: 5,
  };

  testSchemaValidation({
    schema: salaryAnalysisSchema,
    valid: [
      { name: 'minimal valid payload', data: validBase },
      {
        name: 'full valid payload',
        data: {
          ...validBase,
          companyOrSector: 'Google',
          level: 'staff',
          workMode: 'remote',
          jobDescription: 'Build distributed systems',
          email: 'dev@example.com',
          locale: 'en',
          countryCode: 'GB',
          currencyCode: 'GBP',
          payPeriod: 'monthly',
          currentSalary: 95_000,
        },
      },
      { name: 'location omitted', data: { role: 'SWE', yearsExperience: 5 } },
      { name: 'role at max length (200)', data: { ...validBase, role: 'A'.repeat(200) } },
      { name: 'location at max length (100)', data: { ...validBase, location: 'A'.repeat(100) } },
      { name: 'yearsExperience = 0', data: { ...validBase, yearsExperience: 0 } },
      { name: 'yearsExperience = 50', data: { ...validBase, yearsExperience: 50 } },
    ],
    invalid: [
      { name: 'empty object', data: {} },
      { name: 'missing role', data: { location: 'Madrid', yearsExperience: 5 } },
      { name: 'empty role', data: { ...validBase, role: '' }, errorContains: 'obligatorio' },
      { name: 'role too long (201)', data: { ...validBase, role: 'A'.repeat(201) }, errorContains: 'largo' },
      { name: 'location too long', data: { ...validBase, location: 'A'.repeat(101) }, errorContains: 'larga' },
      { name: 'negative yearsExperience', data: { ...validBase, yearsExperience: -1 } },
      { name: 'yearsExperience > 50', data: { ...validBase, yearsExperience: 51 } },
      { name: 'invalid level enum', data: { ...validBase, level: 'intern' } },
      { name: 'invalid workMode enum', data: { ...validBase, workMode: 'flex' } },
      { name: 'invalid locale', data: { ...validBase, locale: 'de' } },
      { name: 'unsupported country', data: { ...validBase, countryCode: 'JP' } },
      { name: 'unsupported currency', data: { ...validBase, currencyCode: 'JPY' } },
      { name: 'invalid pay period', data: { ...validBase, payPeriod: 'weekly' } },
      {
        name: 'invalid market/currency combination',
        data: { ...validBase, countryCode: 'US', currencyCode: 'EUR' },
        errorContains: 'no está admitida',
      },
      { name: 'negative current salary', data: { ...validBase, currentSalary: -1 } },
    ],
  });

  describe('defaults', () => {
    it('should default level to "senior"', () => {
      const result = salaryAnalysisSchema.safeParse(validBase);
      expect(expectParseSuccess(result).level).toBe('senior');
    });

    it('should default workMode to "hybrid"', () => {
      const result = salaryAnalysisSchema.safeParse(validBase);
      expect(expectParseSuccess(result).workMode).toBe('hybrid');
    });

    it('should default locale to "es"', () => {
      const result = salaryAnalysisSchema.safeParse(validBase);
      expect(expectParseSuccess(result).locale).toBe('es');
    });

    it('should default companyOrSector to empty string', () => {
      const result = salaryAnalysisSchema.safeParse(validBase);
      expect(expectParseSuccess(result).companyOrSector).toBe('');
    });

    it('should default location to empty string', () => {
      const result = salaryAnalysisSchema.safeParse({ role: 'SWE', yearsExperience: 5 });
      expect(expectParseSuccess(result).location).toBe('');
    });

    it('should default currencyCode to EUR', () => {
      const result = salaryAnalysisSchema.safeParse(validBase);
      expect(expectParseSuccess(result).currencyCode).toBe('EUR');
    });

    it('should default countryCode to ES', () => {
      const result = salaryAnalysisSchema.safeParse(validBase);
      expect(expectParseSuccess(result).countryCode).toBe('ES');
    });

    it('should default payPeriod to annual', () => {
      const result = salaryAnalysisSchema.safeParse(validBase);
      expect(expectParseSuccess(result).payPeriod).toBe('annual');
    });

    it('should default currency from the selected market', () => {
      const result = salaryAnalysisSchema.safeParse({ ...validBase, countryCode: 'CH' });
      expect(expectParseSuccess(result).currencyCode).toBe('CHF');
    });

    it('should preserve legacy USD requests without a countryCode', () => {
      const result = salaryAnalysisSchema.safeParse({ ...validBase, currencyCode: 'USD' });
      const data = expectParseSuccess(result);
      expect(data.countryCode).toBe('ES');
      expect(data.currencyCode).toBe('USD');
    });
  });

  describe('enum values', () => {
    it.each(['junior', 'mid', 'senior', 'staff', 'manager', 'principal', 'director'] as const)(
      'should accept level "%s"',
      (level) => {
        const result = salaryAnalysisSchema.safeParse({ ...validBase, level });
        expect(result.success).toBe(true);
      },
    );

    it.each(['remote', 'hybrid', 'onsite'] as const)('should accept workMode "%s"', (workMode) => {
      const result = salaryAnalysisSchema.safeParse({ ...validBase, workMode });
      expect(result.success).toBe(true);
    });

    it.each(['es', 'en', 'fr', 'it'] as const)('should accept locale "%s"', (locale) => {
      const result = salaryAnalysisSchema.safeParse({ ...validBase, locale });
      expect(result.success).toBe(true);
    });

    it.each([
      ['ES', 'EUR'],
      ['US', 'USD'],
      ['GB', 'GBP'],
      ['CH', 'CHF'],
      ['CA', 'CAD'],
      ['MX', 'MXN'],
      ['BR', 'BRL'],
    ] as const)('should accept market %s with currency %s', (countryCode, currencyCode) => {
      const result = salaryAnalysisSchema.safeParse({ ...validBase, countryCode, currencyCode });
      expect(result.success).toBe(true);
    });

    it.each(['annual', 'monthly', 'hourly'] as const)('should accept pay period "%s"', (payPeriod) => {
      const result = salaryAnalysisSchema.safeParse({ ...validBase, payPeriod });
      expect(result.success).toBe(true);
    });
  });
});
