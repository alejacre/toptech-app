// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizeSeniority } from '../../../../convex/lib/seniority';
import {
  defaultCvPick,
  experienceFor,
  interviewSeniorityFor,
  salaryLevelFor,
  usesSavedResume,
} from '@/lib/job-search/prefill';

describe('profile → tool option mapping', () => {
  it('normalizes every seniority vocabulary the profile can hold', () => {
    expect(
      ['Junior', 'junior', 'Mid', 'Senior', 'Lead/Manager+', 'director', 'staff', 'executive', 'weird', ''].map(
        normalizeSeniority,
      ),
    ).toEqual(['junior', 'junior', 'mid', 'senior', 'staff', 'staff', 'staff', 'staff', null, null]);
  });

  it('maps seniority onto Salary Radar levels and Mock Interview seniority', () => {
    expect(salaryLevelFor('Mid')).toBe('mid');
    expect(salaryLevelFor('Lead/Manager+')).toBe('manager');
    expect(salaryLevelFor('staff')).toBe('staff');
    expect(salaryLevelFor(null)).toBeNull();
    expect(interviewSeniorityFor('Junior')).toBe('junior');
    expect(interviewSeniorityFor('Mid')).toBe('ic');
    expect(interviewSeniorityFor('manager')).toBe('people-manager');
    expect(interviewSeniorityFor('principal')).toBe('senior');
  });

  it('maps leadership seniority onto the director level and a people-manager interview', () => {
    expect(
      ['director', 'director_plus', 'executive', 'VP Engineering', 'principal', 'Head of Data'].map(salaryLevelFor),
    ).toEqual(['director', 'director', 'director', 'director', 'principal', 'manager']);
    expect(['director', 'director_plus', 'executive', 'vp', 'staff'].map(interviewSeniorityFor)).toEqual([
      'people-manager',
      'people-manager',
      'people-manager',
      'people-manager',
      'senior',
    ]);
  });

  it('reads chief titles as leadership instead of an unknown seniority', () => {
    expect(normalizeSeniority('Chief Data Officer')).toBe('staff');
    expect(salaryLevelFor('Chief Data Officer')).toBe('director');
    expect(interviewSeniorityFor('chief')).toBe('people-manager');
  });

  it('buckets years of experience', () => {
    expect([0, 1.5, 3, 7, 15, -1, null].map((y) => experienceFor(y))).toEqual(['1', '1', '4', '7', '12', null, null]);
    // Boundaries match the labels "0-2" and "3-5".
    expect([2, 2.5, 5, 5.5].map((y) => experienceFor(y))).toEqual(['1', '4', '4', '7']);
  });
});

// Cover Letter showed "Seleccionar un CV..." to a user with analyzed CVs.
describe('defaultCvPick', () => {
  const roasts = [{ id: 'newest' }, { id: 'older' }];

  it('preselects the latest analyzed CV when the letter has no CV yet', () => {
    expect(defaultCvPick(roasts, { selectedRoastId: null, cvContent: '' })).toBe('newest');
    expect(defaultCvPick(roasts, { selectedRoastId: null, cvContent: '   ' })).toBe('newest');
  });

  it('keeps what is already there: a picked CV, Mi CV text, or no analyzed CV', () => {
    expect(defaultCvPick(roasts, { selectedRoastId: 'older', cvContent: '' })).toBeNull();
    expect(defaultCvPick(roasts, { selectedRoastId: null, cvContent: 'Mi CV text' })).toBeNull();
    expect(defaultCvPick([], { selectedRoastId: null, cvContent: '' })).toBeNull();
    expect(defaultCvPick(undefined, { selectedRoastId: null, cvContent: '' })).toBeNull();
  });

  // A scanned PDF is stored with no text, so preselecting it sent an empty CV.
  it('skips analyzed CVs known to have no text', () => {
    expect(defaultCvPick(roasts, { selectedRoastId: null, cvContent: '' }, ['newest'])).toBe('older');
    expect(defaultCvPick(roasts, { selectedRoastId: null, cvContent: '' }, ['newest', 'older'])).toBeNull();
  });
});

// The picker kept saying "Tu CV guardado en Mi CV" after the text changed.
describe('usesSavedResume', () => {
  const savedResumeText = 'Mi CV text';

  it('is true while the letter carries the Mi CV text and no analysis is picked', () => {
    expect(usesSavedResume({ cvContent: 'Mi CV text', savedResumeText, selectedRoastId: null })).toBe(true);
  });

  it('is false once an analysis is picked, the text changes, or there is no Mi CV', () => {
    expect(usesSavedResume({ cvContent: 'Mi CV text', savedResumeText, selectedRoastId: 'newest' })).toBe(false);
    expect(usesSavedResume({ cvContent: 'Analyzed CV text', savedResumeText, selectedRoastId: null })).toBe(false);
    expect(usesSavedResume({ cvContent: '', savedResumeText: '', selectedRoastId: null })).toBe(false);
    expect(usesSavedResume({ cvContent: 'Mi CV text', savedResumeText: null, selectedRoastId: null })).toBe(false);
  });
});
