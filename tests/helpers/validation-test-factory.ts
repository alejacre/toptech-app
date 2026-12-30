import { describe, it, expect } from 'vitest';
import type { ZodSchema } from 'zod';

interface SchemaTestCase {
  name: string;
  data: unknown;
}

interface ValidationTestOptions {
  schema: ZodSchema;
  valid: SchemaTestCase[];
  invalid: (SchemaTestCase & { errorContains?: string })[];
}

/**
 * Generic schema validation test runner.
 * Reduces boilerplate for testing Zod schemas with valid/invalid cases.
 */
export function testSchemaValidation({ schema, valid, invalid }: ValidationTestOptions) {
  describe('valid inputs', () => {
    for (const { name, data } of valid) {
      it(name, () => {
        const result = schema.safeParse(data);
        expect(result.success).toBe(true);
      });
    }
  });

  describe('invalid inputs', () => {
    for (const { name, data, errorContains } of invalid) {
      it(name, () => {
        const result = schema.safeParse(data);
        expect(result.success).toBe(false);
        if (!result.success && errorContains) {
          const messages = result.error.issues.map((i) => i.message).join(' ');
          expect(messages).toContain(errorContains);
        }
      });
    }
  });
}

type SafeParseResultLike<T> =
  { success: true; data: T } | { success: false; error: { issues: readonly { message: string }[] } };

/**
 * Asserts a safeParse result succeeded and returns its data, so follow-up
 * assertions run unconditionally instead of hiding behind `if (result.success)`.
 */
export function expectParseSuccess<T>(result: SafeParseResultLike<T>): T {
  expect(result.success).toBe(true);
  if (!result.success) throw new Error('Expected safeParse to succeed');
  return result.data;
}

/** Asserts a safeParse result failed and returns its issues. */
export function expectParseFailure<T>(result: SafeParseResultLike<T>): readonly { message: string }[] {
  expect(result.success).toBe(false);
  if (result.success) throw new Error('Expected safeParse to fail');
  return result.error.issues;
}
