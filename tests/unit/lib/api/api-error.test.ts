// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ApiError, PLAN_LIMIT_CODE, apiErrorFromBody, isPlanLimitError } from '@/lib/api/api-error';

describe('apiErrorFromBody', () => {
  it('keeps the route message and its code', () => {
    const error = apiErrorFromBody({ success: false, code: 'plan_limit', error: 'Sin usos' }, 'fallback');
    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toBe('Sin usos');
    expect(error.code).toBe(PLAN_LIMIT_CODE);
  });

  it.each([null, 'not json', { success: false }, { error: '' }])(
    'falls back for a body without a message: %j',
    (body) => {
      const error = apiErrorFromBody(body, 'fallback');
      expect(error.message).toBe('fallback');
      expect(error.code).toBeUndefined();
    },
  );
});

describe('isPlanLimitError', () => {
  it('is true only for an ApiError carrying the plan_limit code', () => {
    expect(isPlanLimitError(new ApiError('x', 'plan_limit'))).toBe(true);
    expect(isPlanLimitError(new ApiError('x', 'no_cv'))).toBe(false);
    expect(isPlanLimitError(new ApiError('x'))).toBe(false);
    expect(isPlanLimitError(new Error('plan_limit'))).toBe(false);
    expect(isPlanLimitError(undefined)).toBe(false);
  });
});
