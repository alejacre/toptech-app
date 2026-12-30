// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { prefillFromRoleParam, prefillLetterTarget, prefillRole, prefillSalaryForm } from '@/lib/tool-run/prefill';

const prefillFromProfile = (form: never, profile: typeof prefill) => prefillSalaryForm(form, { jobApp: null, profile });

const base = {
  role: '',
  companyOrSector: '',
  location: '',
  yearsExperience: '4',
  level: 'senior',
  workMode: 'hybrid',
  countryCode: 'ES',
  currencyCode: 'EUR',
  payPeriod: 'year',
  locale: 'es',
} as never;

const prefill = {
  targetRole: 'Frontend',
  seniority: 'senior',
  currentSeniority: 'Mid',
  yearsOfExperience: 12,
  skills: [],
  location: 'Madrid',
  latestResume: null,
};

describe('Salary Radar profile prefill', () => {
  it('fills role, location, level and experience from the profile', () => {
    expect(prefillFromProfile(base, prefill)).toMatchObject({
      role: 'Frontend',
      location: 'Madrid',
      level: 'mid',
      yearsExperience: '12',
    });
  });

  it('never overwrites what the user already typed', () => {
    const typed = { ...(base as object), role: 'Backend', location: 'Valencia' } as never;
    expect(prefillFromProfile(typed, prefill)).toMatchObject({ role: 'Backend', location: 'Valencia' });
  });
});

describe('Salary Radar role link (?role=, from Self Mapping)', () => {
  it('puts the linked role in the form, so the profile prefill does not replace it', () => {
    const fromLink = prefillFromRoleParam(base, '  Customer Success Manager ');
    expect(fromLink).toMatchObject({ role: 'Customer Success Manager' });
    expect(prefillFromProfile(fromLink, prefill)).toMatchObject({ role: 'Customer Success Manager' });
  });

  it('ignores a missing or blank role', () => {
    expect(prefillFromRoleParam(base, null)).toBe(base);
    expect(prefillFromRoleParam(base, '   ')).toBe(base);
  });
});

describe('Salary Radar from a job application', () => {
  it('fills role, location, company and the mapped work mode, and leaves the profile out', () => {
    const jobApp = { role: 'SRE', location: 'Lisboa', company: 'Acme', workMode: 'Presencial' };
    expect(prefillSalaryForm(base, { jobApp, profile: null })).toMatchObject({
      role: 'SRE',
      location: 'Lisboa',
      companyOrSector: 'Acme',
      workMode: 'onsite',
      level: 'senior',
    });
  });
});

describe('tool roles and letter targets', () => {
  it('takes the application role over the profile and caps its length', () => {
    expect(prefillRole({ jobApp: { role: 'PM' }, profile: null })).toBe('PM');
    expect(prefillRole({ jobApp: null, profile: { ...prefill, targetRole: 'x'.repeat(300) } })).toHaveLength(200);
    expect(prefillRole({ jobApp: null, profile: null })).toBe('');
  });

  it('fills only the letter fields still empty', () => {
    const target = prefillLetterTarget(
      { company: 'Typed', role: '', jobDescription: '' },
      { jobApp: { company: 'Acme', role: 'SRE', jobDescription: 'On call' }, profile: null },
    );
    expect(target).toEqual({ company: 'Typed', role: 'SRE', jobDescription: 'On call' });
  });
});
