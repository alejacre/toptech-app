// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { linkedInPeopleSearchUrl, salaryRadarHref, salaryRadarPath } from '@/lib/self-mapping/links';

describe('linkedInPeopleSearchUrl', () => {
  it('searches people by job title at a company, never a profile', () => {
    expect(linkedInPeopleSearchUrl('Head of Customer Success', 'Factorial')).toBe(
      'https://www.linkedin.com/search/results/people/?keywords=Head%20of%20Customer%20Success%20Factorial',
    );
  });

  it('searches by title alone when there is no company', () => {
    expect(linkedInPeopleSearchUrl('Talent Acquisition Partner')).toBe(
      'https://www.linkedin.com/search/results/people/?keywords=Talent%20Acquisition%20Partner',
    );
  });

  it('collapses whitespace and encodes special characters', () => {
    expect(linkedInPeopleSearchUrl('  L&D   Manager ', 'BBVA ')).toBe(
      'https://www.linkedin.com/search/results/people/?keywords=L%26D%20Manager%20BBVA',
    );
  });
});

describe('salary radar links', () => {
  it('opens Salary Radar with the role prefilled, locale-free for the i18n Link and prefixed for absolute URLs', () => {
    expect(salaryRadarHref('Customer Success Manager')).toBe('/salary?role=Customer%20Success%20Manager');
    expect(salaryRadarPath('en', 'C++ & Go')).toBe('/en/salary?role=C%2B%2B%20%26%20Go');
  });
});
