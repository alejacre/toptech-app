// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { analyzeLinkedinSchema } from '@/lib/validations/analyze-linkedin';
import { testSchemaValidation, expectParseSuccess } from '../../../helpers/validation-test-factory';

describe('analyzeLinkedinSchema', () => {
  const baseFields = {
    targetRole: 'Product Manager',
    privacyConsent: 'true',
  };

  const validPdf = {
    ...baseFields,
    uploadMode: 'pdf' as const,
    pdfContent: 'A'.repeat(50),
  };

  const mockScreenshot = { base64: 'iVBORw0KGgo=', mediaType: 'image/png' as const };

  const validScreenshots = {
    ...baseFields,
    uploadMode: 'screenshots' as const,
    profileScreenshots: [mockScreenshot, mockScreenshot],
  };

  describe('discriminatedUnion routing', () => {
    it('should accept valid pdf mode', () => {
      const result = analyzeLinkedinSchema.safeParse(validPdf);
      expect(result.success).toBe(true);
    });

    it('should accept valid screenshots mode', () => {
      const result = analyzeLinkedinSchema.safeParse(validScreenshots);
      expect(result.success).toBe(true);
    });

    it('should reject invalid uploadMode', () => {
      const result = analyzeLinkedinSchema.safeParse({ ...baseFields, uploadMode: 'link' });
      expect(result.success).toBe(false);
    });
  });

  describe('pdf mode', () => {
    testSchemaValidation({
      schema: analyzeLinkedinSchema,
      valid: [
        { name: 'pdfContent at min (50 chars)', data: { ...validPdf, pdfContent: 'A'.repeat(50) } },
        { name: 'pdfContent at max (50000 chars)', data: { ...validPdf, pdfContent: 'A'.repeat(50000) } },
      ],
      invalid: [
        { name: 'pdfContent too short (49 chars)', data: { ...validPdf, pdfContent: 'A'.repeat(49) } },
        { name: 'pdfContent too long (50001 chars)', data: { ...validPdf, pdfContent: 'A'.repeat(50001) } },
        { name: 'empty pdfContent', data: { ...validPdf, pdfContent: '' } },
      ],
    });
  });

  describe('screenshots mode', () => {
    testSchemaValidation({
      schema: analyzeLinkedinSchema,
      valid: [
        { name: 'min screenshots (2)', data: validScreenshots },
        {
          name: 'max screenshots (6)',
          data: { ...validScreenshots, profileScreenshots: Array(6).fill(mockScreenshot) },
        },
        {
          name: 'mixed media types',
          data: {
            ...validScreenshots,
            profileScreenshots: [
              { base64: 'abc', mediaType: 'image/jpeg' },
              { base64: 'def', mediaType: 'image/webp' },
            ],
          },
        },
      ],
      invalid: [
        { name: 'too few screenshots (1)', data: { ...validScreenshots, profileScreenshots: [mockScreenshot] } },
        {
          name: 'too many screenshots (7)',
          data: { ...validScreenshots, profileScreenshots: Array(7).fill(mockScreenshot) },
        },
        { name: 'empty screenshots array', data: { ...validScreenshots, profileScreenshots: [] } },
        {
          name: 'invalid mediaType',
          data: {
            ...validScreenshots,
            profileScreenshots: [{ base64: 'abc', mediaType: 'image/bmp' }, mockScreenshot],
          },
        },
        {
          name: 'empty base64',
          data: { ...validScreenshots, profileScreenshots: [{ base64: '', mediaType: 'image/png' }, mockScreenshot] },
        },
      ],
    });
  });

  describe('base fields', () => {
    it('should require targetRole minimum 2 chars', () => {
      const result = analyzeLinkedinSchema.safeParse({ ...validPdf, targetRole: 'X' });
      expect(result.success).toBe(false);
    });

    it('should reject targetRole over 200 chars', () => {
      const result = analyzeLinkedinSchema.safeParse({ ...validPdf, targetRole: 'A'.repeat(201) });
      expect(result.success).toBe(false);
    });

    it('should trim targetRole before validation', () => {
      const result = analyzeLinkedinSchema.safeParse({ ...validPdf, targetRole: '  PM  ' });
      expect(expectParseSuccess(result).targetRole).toBe('PM');
    });

    it('should require privacyConsent to be "true"', () => {
      const result = analyzeLinkedinSchema.safeParse({ ...validPdf, privacyConsent: 'false' });
      expect(result.success).toBe(false);
    });

    it('should reject missing privacyConsent', () => {
      const { privacyConsent: _, ...noPc } = validPdf;
      const result = analyzeLinkedinSchema.safeParse(noPc);
      expect(result.success).toBe(false);
    });

    it('should default locale to "es"', () => {
      const result = analyzeLinkedinSchema.safeParse(validPdf);
      expect(expectParseSuccess(result).locale).toBe('es');
    });

    it.each(['es', 'en', 'fr', 'it'] as const)('should accept locale "%s"', (locale) => {
      const result = analyzeLinkedinSchema.safeParse({ ...validPdf, locale });
      expect(result.success).toBe(true);
    });
  });
});
