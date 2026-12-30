// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { jobFitSchema } from '@/lib/validations/job-fit';
import { routing } from '@/i18n/routing';

describe('jobFitSchema', () => {
  it.each(routing.locales)('accepts every app locale (%s)', (locale) => {
    const result = jobFitSchema.safeParse({ jobApplicationId: 'abc123', locale });
    expect(result.success).toBe(true);
  });

  it('defaults locale to es when omitted', () => {
    const result = jobFitSchema.parse({ jobApplicationId: 'abc123' });
    expect(result.locale).toBe('es');
  });

  it('rejects an empty jobApplicationId', () => {
    expect(jobFitSchema.safeParse({ jobApplicationId: '' }).success).toBe(false);
  });

  it('rejects unsupported locales', () => {
    expect(jobFitSchema.safeParse({ jobApplicationId: 'abc123', locale: 'de' }).success).toBe(false);
  });
});
