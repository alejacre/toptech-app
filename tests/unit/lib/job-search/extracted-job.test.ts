// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  applicationFieldsFromPosting,
  jobDescriptionSections,
  parseExtractedJob,
} from '@/lib/job-search/extracted-job';

const fieldsOf = (data: unknown) => applicationFieldsFromPosting(parseExtractedJob(data));

describe('parseExtractedJob', () => {
  it('keeps typed, stated values and drops nulls, blanks and wrong types', () => {
    expect(
      parseExtractedJob({
        company: 'Acme',
        role: '  ',
        location: null,
        workMode: 'hybrid',
        salaryMin: '40000',
        salaryMax: 50000,
        salaryPeriod: 'weekly',
        summary: 123,
      }),
    ).toEqual({ company: 'Acme', workMode: 'hybrid', salaryMax: 50000 });
  });

  it('reads anything that is not an object as an empty posting', () => {
    expect(parseExtractedJob(null)).toEqual({});
    expect(parseExtractedJob('Acme')).toEqual({});
  });
});

describe('applicationFieldsFromPosting', () => {
  it('fills only what the posting states', () => {
    expect(fieldsOf({ company: 'Acme', role: 'Backend', location: null, workMode: 'remote' })).toEqual({
      company: 'Acme',
      role: 'Backend',
      workMode: 'remote',
    });
    expect(fieldsOf({})).toEqual({});
  });

  it('assembles the description sections in order, separated by a blank line', () => {
    expect(fieldsOf({ summary: 'A', responsibilities: null, requirements: 'B', niceToHave: 'C' }).jobDescription).toBe(
      'Descripción\nA\n\nRequisitos\nB\n\nSe valorará\nC',
    );
  });

  it('fills the annual salary fields only for an annual or unstated period', () => {
    expect(fieldsOf({ salaryMin: 30000, salaryMax: 36000, salaryPeriod: 'annual' })).toMatchObject({
      salaryMin: 30000,
      salaryMax: 36000,
    });
    expect(fieldsOf({ salaryMin: 30000, salaryMax: null })).toMatchObject({ salaryMin: 30000 });
    const monthly = fieldsOf({ salaryMin: 2000, salaryMax: 2400, salaryPeriod: 'monthly' });
    expect(monthly).not.toHaveProperty('salaryMin');
    expect(monthly).not.toHaveProperty('salaryMax');
  });

  it('keeps any stated pay, with currency and period, in the description', () => {
    expect(
      fieldsOf({
        summary: 'Equipo de pagos',
        salaryMin: 2000,
        salaryMax: 2400,
        salaryCurrency: 'EUR',
        salaryPeriod: 'monthly',
      }).jobDescription,
    ).toBe('Descripción\nEquipo de pagos\n\nSalario\n2000 - 2400 EUR / mes');
    expect(fieldsOf({ salaryMin: 40000, salaryMax: 40000 }).jobDescription).toBe('Salario\n40.000');
  });
});

describe('jobDescriptionSections', () => {
  it('reads back every section a posting description holds, the pay included', () => {
    const description = fieldsOf({
      summary: 'Equipo de pagos',
      requirements: 'Go',
      salaryMin: 2000,
      salaryPeriod: 'monthly',
    }).jobDescription!;
    expect(jobDescriptionSections(description)).toEqual([
      { label: 'Descripción', content: 'Equipo de pagos' },
      { label: 'Requisitos', content: 'Go' },
      { label: 'Salario', content: '2000 / mes' },
    ]);
  });

  it('returns null for a description the user wrote', () => {
    expect(jobDescriptionSections('We build payments.\n\nRemote friendly.')).toBeNull();
  });
});
