// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { COMPANY_TYPES } from '@/lib/ai/prompts/mock-interview/types';
import { companyLabel, interviewCompanyName, isNamedCompany, NAMED_COMPANIES } from '@/lib/voice-interview/companies';

describe('voice interview companies', () => {
  it('lists every prompt company except general, once', () => {
    expect([...NAMED_COMPANIES].sort()).toEqual(COMPANY_TYPES.filter((company) => company !== 'general').sort());
    expect(isNamedCompany('general')).toBe(false);
    expect(isNamedCompany('acme')).toBe(false);
    expect(isNamedCompany('loreal')).toBe(true);
  });

  it('names a named company by its brand, whatever was typed', () => {
    expect(companyLabel('loreal', 'ignored', 'L’Oréal España')).toBe("L'Oréal");
  });

  it('names a general interview by the typed name, then the candidatura, else nothing', () => {
    expect(companyLabel('general', ' Glovo ', 'Cabify')).toBe('Glovo');
    expect(companyLabel('general', '', 'Cabify')).toBe('Cabify');
    expect(companyLabel('general')).toBeNull();
    expect(interviewCompanyName('general')).toBe('General');
  });
});
