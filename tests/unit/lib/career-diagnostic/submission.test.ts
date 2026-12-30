// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizeLinkedInUrl } from '@/lib/career-diagnostic/fields';
import { parseDiagnosticSubmission } from '@/lib/career-diagnostic/submission';
import { CONSENT_VERSION } from '@/lib/career-diagnostic/copy';

const valid = {
  name: ' Ana García ',
  email: 'ana@example.com',
  linkedinUrl: '',
  formVersion: 'short-v1',
  answers: [
    { questionId: 'breakpoint', optionId: 'notCalled' },
    { questionId: 'timeline', optionId: 'lt3m' },
    { questionId: 'experience', optionId: 'y3to5' },
  ],
  consentVersion: CONSENT_VERSION,
  locale: 'es',
  origin: { utm_source: 'linkedin' },
  website: '',
};

describe('normalizeLinkedInUrl', () => {
  it('accepts linkedin.com profiles with or without scheme and returns an https URL', () => {
    expect(normalizeLinkedInUrl('https://www.linkedin.com/in/ana-garcia/')).toBe(
      'https://www.linkedin.com/in/ana-garcia/',
    );
    expect(normalizeLinkedInUrl('linkedin.com/in/ana?trk=x')).toBe('https://linkedin.com/in/ana');
    expect(normalizeLinkedInUrl(' es.linkedin.com/in/ana ')).toBe('https://es.linkedin.com/in/ana');
  });

  it('rejects other hosts, look-alikes and non-web schemes', () => {
    expect(normalizeLinkedInUrl('https://linkedin.com.evil.io/in/ana')).toBeNull();
    expect(normalizeLinkedInUrl('https://notlinkedin.com/in/ana')).toBeNull();
    expect(normalizeLinkedInUrl('javascript:alert(1)//linkedin.com')).toBeNull();
    expect(normalizeLinkedInUrl('https://user@evil.io/linkedin.com')).toBeNull();
    expect(normalizeLinkedInUrl(`https://linkedin.com/in/${'a'.repeat(300)}`)).toBeNull();
  });
});

describe('parseDiagnosticSubmission', () => {
  it('trims the name, lowercases the email and drops an empty LinkedIn URL', () => {
    const parsed = parseDiagnosticSubmission({ ...valid, email: ' Ana@Example.com ' });
    expect(parsed.success && parsed.data).toMatchObject({ name: 'Ana García', email: 'ana@example.com' });
    expect(parsed.success && parsed.data.linkedinUrl).toBeUndefined();
  });

  it('submits without any checkbox, but only against the current privacy notice', () => {
    const parsed = parseDiagnosticSubmission(valid);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.marketingOptIn).toBeUndefined();
    expect(parseDiagnosticSubmission({ ...valid, consentVersion: 'old' }).success).toBe(false);
  });

  it('accepts marketingOptIn only as an optional boolean', () => {
    const optedIn = parseDiagnosticSubmission({ ...valid, marketingOptIn: true });
    expect(optedIn.success && optedIn.data.marketingOptIn).toBe(true);
    const optedOut = parseDiagnosticSubmission({ ...valid, marketingOptIn: false });
    expect(optedOut.success && optedOut.data.marketingOptIn).toBe(false);
    expect(parseDiagnosticSubmission({ ...valid, marketingOptIn: 'yes' }).success).toBe(false);
  });

  it('rejects a non-LinkedIn URL, a bad email, a missing name and over-long fields', () => {
    expect(parseDiagnosticSubmission({ ...valid, linkedinUrl: 'https://github.com/ana' }).success).toBe(false);
    expect(parseDiagnosticSubmission({ ...valid, email: 'not-an-email' }).success).toBe(false);
    expect(parseDiagnosticSubmission({ ...valid, name: '  ' }).success).toBe(false);
    expect(parseDiagnosticSubmission({ ...valid, name: 'x'.repeat(101) }).success).toBe(false);
    expect(parseDiagnosticSubmission({ ...valid, origin: { utm_source: 'x'.repeat(301) } }).success).toBe(false);
  });

  it('rejects answers that do not complete the form', () => {
    expect(parseDiagnosticSubmission({ ...valid, answers: valid.answers.slice(1) }).success).toBe(false);
    expect(parseDiagnosticSubmission({ ...valid, formVersion: 'long-v9' }).success).toBe(false);
  });
});
