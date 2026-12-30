// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isCareerDiagnosticEnabled } from '@/lib/career-diagnostic/flag';

describe('isCareerDiagnosticEnabled', () => {
  it('is off in production unless explicitly enabled', () => {
    expect(isCareerDiagnosticEnabled({ VERCEL_ENV: 'production', NODE_ENV: 'production' })).toBe(false);
    expect(
      isCareerDiagnosticEnabled({
        VERCEL_ENV: 'production',
        NODE_ENV: 'production',
        CAREER_DIAGNOSTIC_ENABLED: 'true',
      }),
    ).toBe(true);
  });

  it('no longer depends on the retired offer flag', () => {
    expect(
      isCareerDiagnosticEnabled({
        VERCEL_ENV: 'production',
        NODE_ENV: 'production',
        CAREER_DIAGNOSTIC_ENABLED: 'true',
      }),
    ).toBe(true);
    expect(
      isCareerDiagnosticEnabled({
        VERCEL_ENV: 'production',
        NODE_ENV: 'production',
        CAREER_DIAGNOSTIC_ENABLED: 'true',
        NEXT_PUBLIC_OFFER_ENABLED: 'false',
      }),
    ).toBe(true);
    expect(isCareerDiagnosticEnabled({ VERCEL_ENV: 'preview', NEXT_PUBLIC_OFFER_ENABLED: 'false' })).toBe(true);
  });

  it('is on in Vercel previews and local development unless explicitly disabled', () => {
    expect(isCareerDiagnosticEnabled({ VERCEL_ENV: 'preview', NODE_ENV: 'production' })).toBe(true);
    expect(isCareerDiagnosticEnabled({ NODE_ENV: 'development' })).toBe(true);
    expect(isCareerDiagnosticEnabled({ VERCEL_ENV: 'preview', CAREER_DIAGNOSTIC_ENABLED: 'false' })).toBe(false);
  });

  it('fails closed for a production build outside Vercel', () => {
    expect(isCareerDiagnosticEnabled({ NODE_ENV: 'production' })).toBe(false);
  });
});
