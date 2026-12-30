// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AI_JOB_ERRORS, AI_REFUSALS } from '@/lib/constants/ai-job-errors';
import { aiJobErrorKey, resolveAiJobErrorKey, TOOL_REQUEST_ERRORS } from '@/lib/utils/ai-job-error-copy';

describe('aiJobErrorKey', () => {
  it('maps every persisted code with copy to its full key', () => {
    expect(aiJobErrorKey(AI_JOB_ERRORS.cvTooLong)).toBe('errors.jobError.cvTooLong');
    expect(aiJobErrorKey(AI_JOB_ERRORS.malformedToolOutput)).toBe('errors.jobError.malformedOutput');
    expect(aiJobErrorKey(AI_JOB_ERRORS.timeout)).toBe('errors.jobError.timeout');
    expect(aiJobErrorKey(AI_JOB_ERRORS.aiDisabled)).toBe('errors.jobError.aiDisabled');
  });

  it('gives a provider failure, a raw message or nothing the caller fallback', () => {
    const fallback = { default: 'onboarding.error.profile' };
    expect(aiJobErrorKey(AI_JOB_ERRORS.providerFailure, fallback)).toBe('onboarding.error.profile');
    expect(aiJobErrorKey('Request failed with status 529: overloaded_error', fallback)).toBe(
      'onboarding.error.profile',
    );
    expect(aiJobErrorKey(undefined)).toBe('errors.jobError.generic');
    expect(aiJobErrorKey(null)).toBe('errors.jobError.generic');
    expect(aiJobErrorKey('')).toBe('errors.jobError.generic');
  });

  it('lets a caller point a code at any key', () => {
    const overrides = { [AI_JOB_ERRORS.cvTooLong]: 'tools.cvRoast.errors.cvTooLong' };
    expect(aiJobErrorKey(AI_JOB_ERRORS.cvTooLong, overrides)).toBe('tools.cvRoast.errors.cvTooLong');
    expect(aiJobErrorKey(AI_JOB_ERRORS.timeout, overrides)).toBe('errors.jobError.timeout');
  });

  it('maps the AI refusals and the request codes to their copy', () => {
    expect(aiJobErrorKey(AI_REFUSALS.failedJobCap)).toBe('errors.jobError.failedJobCap');
    expect(aiJobErrorKey(AI_REFUSALS.usageCeiling)).toBe('errors.jobError.usageCeiling');
    expect(aiJobErrorKey(TOOL_REQUEST_ERRORS.rateLimited)).toBe('errors.api.rateLimit');
    expect(aiJobErrorKey(TOOL_REQUEST_ERRORS.payloadTooLarge)).toBe('errors.api.generic');
  });

  it('keeps only the Brand Boost validation keys a route may name', () => {
    expect(aiJobErrorKey('personalBrand.tooFewScreenshots')).toBe('errors.personalBrand.tooFewScreenshots');
    expect(aiJobErrorKey('admin.secretKey', { default: 'errors.api.linkedinAnalysis' })).toBe(
      'errors.api.linkedinAnalysis',
    );
  });
});

describe('resolveAiJobErrorKey (translator scoped to errors)', () => {
  it('answers keys under errors.*, with overrides under errors.* too', () => {
    const overrides = {
      [AI_JOB_ERRORS.malformedToolOutput]: 'resumeBuilder.malformedOutput',
      default: 'resumeBuilder.generationFailed',
    };
    expect(resolveAiJobErrorKey(AI_JOB_ERRORS.malformedToolOutput, overrides)).toBe('resumeBuilder.malformedOutput');
    expect(resolveAiJobErrorKey(AI_JOB_ERRORS.cvTooLong, overrides)).toBe('jobError.cvTooLong');
    expect(resolveAiJobErrorKey('anything else', overrides)).toBe('resumeBuilder.generationFailed');
    expect(resolveAiJobErrorKey(undefined)).toBe('jobError.generic');
    expect(resolveAiJobErrorKey('personalBrand.invalidMode')).toBe('personalBrand.invalidMode');
  });
});
