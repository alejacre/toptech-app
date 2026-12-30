// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { MAX_CV_IMAGE_BASE64_CHARS } from '@/lib/resume/cv-text';
import { cvRoastSchema } from '@/lib/validations/cv-roast';
import { expectParseFailure, expectParseSuccess } from '../../../helpers/validation-test-factory';

describe('cvRoastSchema', () => {
  describe('cvContent validation', () => {
    it('should accept valid CV content', () => {
      const validData = {
        cvContent: 'A'.repeat(100),
        brutalityLevel: 'brutal',
      };
      const result = cvRoastSchema.safeParse(validData);
      expect(result.success).toBe(true);
    });

    it('should reject empty content', () => {
      const invalidData = {
        cvContent: '',
        brutalityLevel: 'brutal',
      };
      const result = cvRoastSchema.safeParse(invalidData);
      expect(expectParseFailure(result)[0].message).toContain('requerido');
    });

    it('should reject content longer than 50000 characters', () => {
      const invalidData = {
        cvContent: 'A'.repeat(50001),
        brutalityLevel: 'brutal',
      };
      const result = cvRoastSchema.safeParse(invalidData);
      expect(expectParseFailure(result)[0].message).toContain('max 50');
    });

    it('should accept content at exactly 1 character', () => {
      const validData = {
        cvContent: 'A',
      };
      const result = cvRoastSchema.safeParse(validData);
      expect(result.success).toBe(true);
    });

    it('should accept content at exactly 50000 characters', () => {
      const validData = {
        cvContent: 'A'.repeat(50000),
      };
      const result = cvRoastSchema.safeParse(validData);
      expect(result.success).toBe(true);
    });
  });

  describe('brutalityLevel validation', () => {
    it.each(['gentle', 'honest', 'brutal', 'savage'] as const)('should accept "%s" brutality level', (level) => {
      const validData = {
        cvContent: 'A'.repeat(100),
        brutalityLevel: level,
      };
      const result = cvRoastSchema.safeParse(validData);
      expect(result.success).toBe(true);
    });

    it('should default to "brutal" when not provided', () => {
      const data = { cvContent: 'A'.repeat(100) };
      const result = cvRoastSchema.safeParse(data);
      expect(expectParseSuccess(result).brutalityLevel).toBe('brutal');
    });

    it('should reject invalid brutality level', () => {
      const invalidData = {
        cvContent: 'A'.repeat(100),
        brutalityLevel: 'extreme',
      };
      const result = cvRoastSchema.safeParse(invalidData);
      expect(result.success).toBe(false);
    });
  });

  describe('locale', () => {
    // Italian prompts exist (cv-roast-prompts.ts); rejecting `it` here locked every Italian user out.
    it.each(['es', 'en', 'fr', 'it'] as const)('should accept locale "%s"', (locale) => {
      const result = cvRoastSchema.safeParse({ cvContent: 'Some CV content', locale });
      expect(expectParseSuccess(result).locale).toBe(locale);
    });

    it('should reject an unsupported locale', () => {
      expect(cvRoastSchema.safeParse({ cvContent: 'Some CV content', locale: 'de' }).success).toBe(false);
    });
  });

  describe('optional fields', () => {
    it('still accepts the email older clients send, and drops it', () => {
      const result = cvRoastSchema.safeParse({ cvContent: 'A'.repeat(100), brutalityLevel: 'brutal', email: 'x' });
      expect(result.success && 'email' in result.data).toBe(false);
      expect(result.success).toBe(true);
    });

    it('should accept targetRole up to 200 characters', () => {
      const data = {
        cvContent: 'A'.repeat(100),
        brutalityLevel: 'brutal',
        targetRole: 'Senior Frontend Developer at a Fintech Startup',
      };
      const result = cvRoastSchema.safeParse(data);
      expect(result.success).toBe(true);
    });

    it('should reject targetRole over 200 characters', () => {
      const data = {
        cvContent: 'A'.repeat(100),
        brutalityLevel: 'brutal',
        targetRole: 'A'.repeat(201),
      };
      const result = cvRoastSchema.safeParse(data);
      expect(expectParseFailure(result)[0].message).toContain('max 200');
    });

    it('should accept undefined targetRole', () => {
      const data = {
        cvContent: 'A'.repeat(100),
        brutalityLevel: 'brutal',
      };
      const result = cvRoastSchema.safeParse(data);
      expect(expectParseSuccess(result).targetRole).toBeUndefined();
    });
  });

  // Same bound as /api/resume/extract: one rendered JPEG page.
  describe('cvImage', () => {
    const withImage = (base64: string) => ({
      cvContent: 'A'.repeat(100),
      cvImage: { base64, mediaType: 'image/jpeg', totalPages: 1 },
    });

    it('accepts a page image up to MAX_CV_IMAGE_BASE64_CHARS', () => {
      expect(cvRoastSchema.safeParse(withImage('A'.repeat(MAX_CV_IMAGE_BASE64_CHARS))).success).toBe(true);
    });

    it('rejects an empty or larger page image', () => {
      expect(cvRoastSchema.safeParse(withImage('')).success).toBe(false);
      expect(cvRoastSchema.safeParse(withImage('A'.repeat(MAX_CV_IMAGE_BASE64_CHARS + 1))).success).toBe(false);
    });
  });

  describe('complete validation scenarios', () => {
    it('should accept full valid payload', () => {
      const data = {
        cvContent: 'A'.repeat(500),
        brutalityLevel: 'savage',
        targetRole: 'Data Scientist',
        email: 'user@company.com',
      };
      const result = cvRoastSchema.safeParse(data);
      expect(result.success).toBe(true);
    });

    it('should accept minimal valid payload', () => {
      const data = {
        cvContent: 'A'.repeat(100),
      };
      const result = cvRoastSchema.safeParse(data);
      expect(result.success).toBe(true);
    });

    it('should reject empty object', () => {
      const result = cvRoastSchema.safeParse({});
      expect(result.success).toBe(false);
    });

    it('should reject null', () => {
      const result = cvRoastSchema.safeParse(null);
      expect(result.success).toBe(false);
    });
  });
});
