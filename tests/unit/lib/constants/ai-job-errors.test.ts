// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { AI_JOB_ERRORS } from '../../../../src/lib/constants/ai-job-errors';
import esMessages from '../../../../messages/es.json';
import enMessages from '../../../../messages/en.json';
import frMessages from '../../../../messages/fr.json';
import itMessages from '../../../../messages/it.json';

describe('AI_JOB_ERRORS', () => {
  it('exposes stable error codes (changes break client mapping)', () => {
    expect(AI_JOB_ERRORS.cvTooLong).toBe('CV_TOO_LONG');
  });

  it.each([
    ['es', esMessages],
    ['en', enMessages],
    ['fr', frMessages],
    ['it', itMessages],
  ])('each error code has matching i18n key in %s', (_locale, messages) => {
    const cvRoastErrors = (messages as { tools: { cvRoast: { errors: Record<string, string> } } }).tools.cvRoast.errors;
    expect(cvRoastErrors.cvTooLong).toBeTruthy();
  });
});
