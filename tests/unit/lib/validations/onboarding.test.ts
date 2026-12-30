// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { onboardingFollowUpSchema, onboardingProfileSchema } from '@/lib/validations/onboarding';
import { testSchemaValidation } from '../../../helpers/validation-test-factory';

describe('onboardingFollowUpSchema', () => {
  testSchemaValidation({
    schema: onboardingFollowUpSchema,
    valid: [
      { name: 'at min length (30 chars)', data: { initialResponse: 'A'.repeat(30) } },
      { name: 'at max length (5000 chars)', data: { initialResponse: 'A'.repeat(5000) } },
      { name: 'typical response', data: { initialResponse: 'I am a senior developer with experience in cloud.' } },
    ],
    invalid: [
      { name: 'empty object', data: {} },
      { name: 'too short (29 chars)', data: { initialResponse: 'A'.repeat(29) }, errorContains: '30 caracteres' },
      { name: 'too long (5001 chars)', data: { initialResponse: 'A'.repeat(5001) } },
      { name: 'empty string', data: { initialResponse: '' }, errorContains: '30 caracteres' },
    ],
  });
});

describe('onboardingProfileSchema', () => {
  const validResponse = { question: 'What do you do?', response: 'Engineer', responseMethod: 'text' as const };

  testSchemaValidation({
    schema: onboardingProfileSchema,
    valid: [
      { name: 'min responses (2)', data: { responses: [validResponse, validResponse] } },
      { name: 'max responses (10)', data: { responses: Array(10).fill(validResponse) } },
      { name: 'with mode = quick', data: { responses: [validResponse, validResponse], mode: 'quick' } },
      { name: 'with mode = interview', data: { responses: [validResponse, validResponse], mode: 'interview' } },
      {
        name: 'voice responseMethod',
        data: { responses: [{ ...validResponse, responseMethod: 'voice' }, validResponse] },
      },
    ],
    invalid: [
      { name: 'empty object', data: {} },
      { name: 'too few responses (1)', data: { responses: [validResponse] } },
      { name: 'too many responses (11)', data: { responses: Array(11).fill(validResponse) } },
      { name: 'empty responses array', data: { responses: [] } },
      {
        name: 'invalid responseMethod',
        data: { responses: [{ ...validResponse, responseMethod: 'smoke' }, validResponse] },
      },
      { name: 'empty question in response', data: { responses: [{ ...validResponse, question: '' }, validResponse] } },
      { name: 'empty response text', data: { responses: [{ ...validResponse, response: '' }, validResponse] } },
      { name: 'invalid mode', data: { responses: [validResponse, validResponse], mode: 'deep' } },
    ],
  });

  describe('response boundaries', () => {
    it('should accept response at max length (5000)', () => {
      const data = {
        responses: [{ ...validResponse, response: 'A'.repeat(5000) }, validResponse],
      };
      const result = onboardingProfileSchema.safeParse(data);
      expect(result.success).toBe(true);
    });

    it('should reject response over max length (5001)', () => {
      const data = {
        responses: [{ ...validResponse, response: 'A'.repeat(5001) }, validResponse],
      };
      const result = onboardingProfileSchema.safeParse(data);
      expect(result.success).toBe(false);
    });

    it('should accept question at max length (500)', () => {
      const data = {
        responses: [{ ...validResponse, question: 'A'.repeat(500) }, validResponse],
      };
      const result = onboardingProfileSchema.safeParse(data);
      expect(result.success).toBe(true);
    });

    it('should reject question over max length (501)', () => {
      const data = {
        responses: [{ ...validResponse, question: 'A'.repeat(501) }, validResponse],
      };
      const result = onboardingProfileSchema.safeParse(data);
      expect(result.success).toBe(false);
    });
  });
});
