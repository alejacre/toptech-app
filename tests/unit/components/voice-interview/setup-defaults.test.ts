import { describe, expect, it } from 'vitest';
import {
  applicationPrefill,
  withLinkedApplication,
  deriveSetupDefaults,
  quotaState,
  resolveCv,
  type InterviewContext,
} from '@/components/voice-interview/lib/setup-defaults';
import { matchCompany } from '@/lib/voice-interview/companies';

const quota = (remainingSeconds: number | null, unlimited = false) => ({
  unlimited,
  limitSeconds: remainingSeconds === null ? null : 3600,
  usedSeconds: 0,
  remainingSeconds,
  window: unlimited ? ('unlimited' as const) : ('subscription' as const),
});

describe('matchCompany', () => {
  it.each([
    ['Amazon EU SARL', 'amazon'],
    ['Amazon Web Services', 'aws'],
    ['AWS', 'aws'],
    ["L'Oréal España", 'loreal'],
    ['Boston Consulting Group', 'bcg'],
    ['Google LLC', 'google'],
    ['revolut ltd', 'revolut'],
  ])('%s → %s', (name, company) => {
    expect(matchCompany(name)).toBe(company);
  });

  it('does not match a company inside another word', () => {
    expect(matchCompany('Metadata Labs')).toBeNull();
    expect(matchCompany('Glovo')).toBeNull();
    expect(matchCompany('')).toBeNull();
    expect(matchCompany(null)).toBeNull();
  });
});

describe('withLinkedApplication', () => {
  const context = { applications: [], defaultApplicationId: null, cvOptions: [], defaultCv: null };
  const linked = {
    _id: 'old',
    company: 'Glovo',
    role: 'SRE',
    status: 'applied',
    updatedAt: 1,
    jobDescription: 'Texto',
  };

  it('adds an older linked candidatura the server did not list, with its job description', () => {
    expect(withLinkedApplication(context, linked)?.applications).toEqual([
      { id: 'old', company: 'Glovo', role: 'SRE', status: 'applied', updatedAt: 1, hasDescription: true },
    ]);
  });

  it('leaves the context alone when it is already listed, or there is none', () => {
    const listed = withLinkedApplication(context, linked);
    expect(withLinkedApplication(listed, linked)).toBe(listed);
    expect(withLinkedApplication(context, null)).toBe(context);
    expect(withLinkedApplication(undefined, linked)).toBeUndefined();
  });
});

describe('deriveSetupDefaults', () => {
  it('takes company and role from the candidatura and seniority from the profile', () => {
    const defaults = deriveSetupDefaults({
      locale: 'fr',
      jobApplication: { _id: 'job1', company: 'Google', role: 'Product Manager' },
      prefill: { targetRole: 'Designer', currentSeniority: 'Senior' },
    });
    expect(defaults).toMatchObject({
      source: 'job:job1:profile',
      company: 'google',
      companyName: '',
      role: 'Product Manager',
      seniority: 'senior',
      language: 'fr',
      durationMinutes: 15,
    });
  });

  it('uses "other company" with its name when the candidatura company has no interviewer profile', () => {
    const defaults = deriveSetupDefaults({
      locale: 'es',
      jobApplication: { _id: 'job2', company: 'Glovo', role: 'Backend Engineer' },
    });
    expect(defaults).toMatchObject({ company: 'general', companyName: 'Glovo', role: 'Backend Engineer' });
  });

  it('falls back to the profile target role, and to Spanish for an unknown locale', () => {
    const defaults = deriveSetupDefaults({ locale: 'de', prefill: { targetRole: 'Data Analyst' } });
    expect(defaults).toMatchObject({ source: 'profile', company: null, role: 'Data Analyst', language: 'es' });
  });

  it('starts empty without any context', () => {
    expect(deriveSetupDefaults({ locale: 'en' })).toMatchObject({ source: 'none', company: null, role: '' });
  });
});

describe('quotaState', () => {
  it('is unlimited without a cap', () => {
    expect(quotaState(quota(null, true), 15)).toEqual({ kind: 'unlimited' });
  });

  it('is exhausted under a minute', () => {
    expect(quotaState(quota(59), 10)).toEqual({ kind: 'exhausted' });
  });

  it('caps the call at the minutes left when they are fewer than the chosen length', () => {
    expect(quotaState(quota(8 * 60 + 30), 15)).toEqual({ kind: 'available', remainingMinutes: 8, capMinutes: 8 });
    expect(quotaState(quota(60 * 60), 15)).toEqual({ kind: 'available', remainingMinutes: 60, capMinutes: null });
  });
});

const context: InterviewContext = {
  applications: [{ id: 'job1', company: 'Glovo', role: 'PM', status: 'applied', updatedAt: 1, hasDescription: true }],
  defaultApplicationId: 'job1',
  cvOptions: [
    { kind: 'resume', id: 'cv-main', title: 'CV', updatedAt: 1 },
    { kind: 'resume', id: 'cv-glovo', title: 'CV Glovo', updatedAt: 2, tailoredFor: 'job2' },
    { kind: 'roast', id: 'roast1', title: 'Roast', updatedAt: 3 },
  ],
  defaultCv: { kind: 'resume', id: 'cv-main' },
};

describe('resolveCv', () => {
  it('prefers the explicit choice, then a CV tailored to the candidatura, then the suggestion', () => {
    expect(resolveCv(context, 'job1', { kind: 'roast', id: 'roast1' })?.id).toBe('roast1');
    expect(resolveCv(context, 'job1', { kind: 'none' })).toBeNull();
    expect(resolveCv(context, 'job2', null)?.id).toBe('cv-glovo');
    expect(resolveCv(context, null, null)?.id).toBe('cv-main');
    expect(resolveCv(null, null, null)).toBeNull();
  });
});

describe('applicationPrefill', () => {
  it('maps a candidatura to company and role', () => {
    expect(applicationPrefill({ company: 'Google', role: ' SRE ' })).toEqual({
      company: 'google',
      companyName: '',
      role: 'SRE',
    });
    expect(applicationPrefill({ company: 'Glovo', role: 'PM' })).toEqual({
      company: 'general',
      companyName: 'Glovo',
      role: 'PM',
    });
  });
});
