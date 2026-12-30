// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DAY_MS } from '../../../convex/lib/time';
import {
  pickNextAction,
  rankNextActions,
  type NextActionInput,
  type NextActionJob,
} from '../../../convex/lib/nextAction';

const NOW = 1_800_000_000_000;
const noPrep = { cvRoast: false, coverLetter: false, salary: false, mockInterview: false, resume: false };

function job(overrides: Partial<NextActionJob> = {}): NextActionJob {
  return {
    id: 'j1',
    company: 'Glovo',
    role: 'Frontend',
    status: 'saved',
    updatedAt: NOW - DAY_MS,
    prep: noPrep,
    ...overrides,
  };
}

function input(overrides: Partial<NextActionInput> = {}): NextActionInput {
  return {
    hasProfile: true,
    roastCount: 1,
    latestRoastScore: 51,
    linkedinCount: 1,
    hasSavedResume: false,
    jobs: [job()],
    dismissed: new Set(),
    now: NOW,
    ...overrides,
  };
}

describe('pickNextAction', () => {
  it('asks for the profile first', () => {
    expect(pickNextAction(input({ hasProfile: false })).kind).toBe('profile');
  });

  it('puts an interview in the next 7 days without practice above everything but the profile', () => {
    const action = pickNextAction(
      input({ roastCount: 0, jobs: [job({ status: 'interviewing', interviewAt: NOW + 2 * DAY_MS })] }),
    );
    expect(action).toMatchObject({ kind: 'interviewPrep', href: '/mock-interview?jobId=j1', params: { days: 2 } });
  });

  it('ignores an interview already practised or more than 7 days away', () => {
    const practised = job({ interviewAt: NOW + DAY_MS, prep: { ...noPrep, mockInterview: true } });
    const far = job({ id: 'j2', interviewAt: NOW + 9 * DAY_MS });
    expect(rankNextActions(input({ jobs: [practised, far] })).map((a) => a.kind)).not.toContain('interviewPrep');
  });

  it('nudges a follow-up 7 days after the last contact', () => {
    const applied = job({ status: 'applied', appliedAt: NOW - 8 * DAY_MS, updatedAt: NOW - 8 * DAY_MS });
    expect(pickNextAction(input({ jobs: [applied] }))).toMatchObject({
      kind: 'followUp',
      href: '/applications?job=j1',
      params: { days: 8 },
    });
    // A logged contact or a follow-up resets the clock; editing the notes does not.
    expect(pickNextAction(input({ jobs: [{ ...applied, lastInteractionAt: NOW - DAY_MS }] })).kind).not.toBe(
      'followUp',
    );
    expect(pickNextAction(input({ jobs: [{ ...applied, followedUpAt: NOW - DAY_MS }] })).kind).not.toBe('followUp');
    expect(pickNextAction(input({ jobs: [{ ...applied, updatedAt: NOW - DAY_MS }] })).kind).toBe('followUp');
  });

  it('does not nudge a follow-up while a next action is planned, as the pending list', () => {
    const applied = job({ status: 'applied', appliedAt: NOW - 8 * DAY_MS, nextActionDueAt: NOW + 3 * DAY_MS });
    expect(rankNextActions(input({ jobs: [applied] })).map((a) => a.kind)).not.toContain('followUp');
    // Once that action is overdue it no longer holds the follow-up back.
    expect(pickNextAction(input({ jobs: [{ ...applied, nextActionDueAt: NOW - 2 * DAY_MS }] })).kind).toBe('followUp');
  });

  it('does not nudge a follow-up for an application moved to interviewing today with an interview tomorrow', () => {
    const interviewing = job({
      status: 'interviewing',
      appliedAt: NOW - 20 * DAY_MS,
      interviewAt: NOW + DAY_MS,
      statusHistory: [{ status: 'interviewing', at: NOW - 60_000 }],
    });
    const kinds = rankNextActions(input({ jobs: [interviewing] })).map((a) => a.kind);
    expect(kinds).toContain('interviewPrep');
    expect(kinds).not.toContain('followUp');
  });

  it.each(['rejected', 'closed'])('never suggests interview practice for a %s application', (status) => {
    const kinds = rankNextActions(input({ jobs: [job({ status, interviewAt: NOW + 2 * DAY_MS })] })).map((a) => a.kind);
    expect(kinds).not.toContain('interviewPrep');
  });

  it('sends a first-time user to CV Roast with the saved Mi CV and the active application', () => {
    expect(pickNextAction(input({ roastCount: 0, hasSavedResume: true })).href).toBe('/cv-roast?jobId=j1&source=saved');
    expect(pickNextAction(input({ roastCount: 0, jobs: [] })).href).toBe('/cv-roast');
  });

  it('asks for a first application when there is none', () => {
    expect(pickNextAction(input({ jobs: [] }))).toMatchObject({ kind: 'addApplication', href: '/applications?new=1' });
  });

  it('walks the most recently touched open application: Mi CV, cover letter, then mark applied', () => {
    const older = job({ id: 'old', updatedAt: NOW - 5 * DAY_MS });
    const recent = job({ id: 'new', company: 'Cabify', updatedAt: NOW - DAY_MS });
    expect(pickNextAction(input({ jobs: [older, recent] }))).toMatchObject({
      key: 'tailorCv:new',
      href: '/resume-builder?jobId=new',
      job: { company: 'Cabify' },
      params: { score: 51 },
    });
    const withCv = job({ prep: { ...noPrep, resume: true } });
    expect(pickNextAction(input({ jobs: [withCv] })).key).toBe('coverLetter:j1');
    const ready = job({ prep: { ...noPrep, resume: true, coverLetter: true } });
    expect(pickNextAction(input({ jobs: [ready] })).key).toBe('markApplied:j1');
  });

  it('skips dismissed actions and falls back to adding another offer', () => {
    const ranked = rankNextActions(input());
    const dismissed = new Set(ranked.filter((a) => a.kind !== 'anotherApplication').map((a) => a.key));
    expect(pickNextAction(input({ dismissed })).kind).toBe('anotherApplication');
    expect(pickNextAction(input({ dismissed: new Set([...dismissed, 'anotherApplication']) })).kind).toBe(
      'anotherApplication',
    );
  });

  it('suggests Brand Boost once the active application is handled', () => {
    const applied = job({ status: 'applied', appliedAt: NOW - DAY_MS });
    expect(pickNextAction(input({ linkedinCount: 0, jobs: [applied] })).kind).toBe('brandBoost');
  });
});
