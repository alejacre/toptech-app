// @vitest-environment node
import { describe, expect, it } from 'vitest';
import schema from '../../../convex/schema';
import {
  JOB_APPLICATION_STATUSES,
  displayStatus,
  hasInterviewed,
  isEnded,
  isOpen,
  isPrepStage,
  jobApplicationStatusValidator,
  wasSent,
} from '../../../convex/lib/jobApplicationStatus';
import { FOLLOW_UP_AFTER_DAYS, followUpState } from '../../../convex/lib/jobApplicationPending';
import { DAY_MS } from '../../../convex/lib/time';

const NOW = 1_800_000_000_000;

describe('job application status vocabulary', () => {
  it('matches the stored status of jobApplications', () => {
    const tables = schema.tables as unknown as Record<
      string,
      { validator: { json: { value: Record<string, { fieldType: unknown }> } } }
    >;
    const stored = tables.jobApplications.validator.json.value.status.fieldType;
    expect(stored).toEqual((jobApplicationStatusValidator as unknown as { json: unknown }).json);
  });

  it('splits every status into prep stage, sent and ended', () => {
    expect(JOB_APPLICATION_STATUSES.filter(isPrepStage)).toEqual(['wishlist', 'saved', 'preparing']);
    expect(JOB_APPLICATION_STATUSES.filter(isEnded)).toEqual(['rejected', 'closed']);
    expect(JOB_APPLICATION_STATUSES.filter(isOpen)).toHaveLength(7);
  });

  it('shows wishlist as saved and keeps the rest', () => {
    expect(displayStatus('wishlist')).toBe('saved');
    expect(displayStatus('interview')).toBe('interview');
  });

  it('counts an application as sent once it was, rejected or moved back included', () => {
    expect(wasSent({ status: 'rejected' })).toBe(true);
    expect(wasSent({ status: 'saved', statusHistory: [{ status: 'applied', at: 1 }] })).toBe(true);
    expect(wasSent({ status: 'saved', appliedAt: 1 })).toBe(true);
    expect(wasSent({ status: 'preparing' })).toBe(false);
  });

  it('knows an application reached an interview from its history or dates', () => {
    expect(hasInterviewed({ status: 'rejected', statusHistory: [{ status: 'interviewing', at: 1 }] })).toBe(true);
    expect(hasInterviewed({ status: 'applied', interviewDates: [NOW] })).toBe(true);
    expect(hasInterviewed({ status: 'offer' })).toBe(true);
    expect(hasInterviewed({ status: 'applied' })).toBe(false);
  });
});

describe('followUpState', () => {
  const applied = { status: 'applied', appliedAt: NOW - (FOLLOW_UP_AFTER_DAYS + 1) * DAY_MS };

  it('is due a week after the last contact of an application waiting on the company', () => {
    expect(followUpState(applied, NOW)).toMatchObject({ kind: 'due', days: FOLLOW_UP_AFTER_DAYS + 1 });
    expect(followUpState({ ...applied, status: 'interviewing' }, NOW).kind).toBe('due');
    expect(followUpState({ ...applied, lastInteractionAt: NOW - DAY_MS }, NOW)).toMatchObject({
      kind: 'wait',
      dueAt: NOW - DAY_MS + FOLLOW_UP_AFTER_DAYS * DAY_MS,
    });
  });

  it('counts a status change and an interview as contact, and waits for an upcoming interview', () => {
    const interviewing = { ...applied, status: 'interviewing' };
    expect(
      followUpState({ ...interviewing, statusHistory: [{ status: 'interviewing', at: NOW - DAY_MS }] }, NOW),
    ).toMatchObject({ kind: 'wait', days: 1 });
    expect(followUpState({ ...interviewing, interviewDates: [NOW - 2 * DAY_MS] }, NOW)).toMatchObject({
      kind: 'wait',
      days: 2,
    });
    expect(followUpState({ ...interviewing, interviewAt: NOW + DAY_MS }, NOW)).toMatchObject({
      kind: 'wait',
      dueAt: NOW + DAY_MS + FOLLOW_UP_AFTER_DAYS * DAY_MS,
      days: 0,
    });
  });

  it.each(['saved', 'offer', 'rejected', 'closed'])('asks nothing for a %s application', (status) => {
    expect(followUpState({ ...applied, status }, NOW).kind).toBe('none');
  });
});
