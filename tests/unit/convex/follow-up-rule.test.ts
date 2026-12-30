// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Doc } from '../../../convex/_generated/dataModel';
import { pendingItems } from '../../../convex/lib/jobApplicationPending';
import { rankNextActions } from '../../../convex/lib/nextAction';
import { makeConvexTest } from '../_convex-test-setup';
import { allFollowUpCandidates } from '../../helpers/follow-up-candidates';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 25, 9);
const allPrep = { cvRoast: true, coverLetter: true, salary: true, mockInterview: true, resume: true };

type JobFields = Omit<Doc<'jobApplications'>, '_id' | '_creationTime' | 'userId' | 'company' | 'role'>;

/**
 * The six cases where the reminder email and the app used to disagree. Every
 * application was sent 10 days ago unless the case says otherwise. Decided
 * (owner, option A): the email follows the app's rule, once per application.
 */
const CASES: Array<{ name: string; job: Partial<JobFields>; app: boolean; email: boolean }> = [
  {
    name: 'interview in 20 days',
    job: { interviewAt: NOW + 20 * DAY, interviewDates: [NOW + 20 * DAY] },
    app: false,
    email: false,
  },
  {
    name: 'next action due in 10 days',
    job: { nextAction: 'Call', nextActionDueAt: NOW + 10 * DAY },
    app: false,
    email: false,
  },
  { name: 'an edit on day 8', job: { updatedAt: NOW - 2 * DAY }, app: true, email: true },
  {
    name: 'appliedAt backdated 20 days, added 10 days ago',
    job: { appliedAt: NOW - 20 * DAY, statusHistory: [{ status: 'applied', at: NOW - 10 * DAY }] },
    app: true,
    email: true,
  },
  {
    name: 'interviewing, no interview ahead',
    job: { status: 'interviewing', statusHistory: [{ status: 'interviewing', at: NOW - 9 * DAY }] },
    app: true,
    email: true,
  },
  {
    name: 'contact logged after the email',
    job: { appliedAt: NOW - 20 * DAY, followUpRemindedAt: NOW - 12 * DAY, lastInteractionAt: NOW - 9 * DAY },
    app: true,
    email: false,
  },
  // The email only follows a follow-up that came due in the last 7 days: no backlog on the first run.
  { name: 'due 30 days ago, never emailed', job: { appliedAt: NOW - 37 * DAY }, app: true, email: false },
  { name: 'due 2 days ago', job: { appliedAt: NOW - 9 * DAY }, app: true, email: true },
  { name: 'due exactly 7 days ago', job: { appliedAt: NOW - 14 * DAY }, app: true, email: true },
];

function row(
  company: string,
  fields: Partial<JobFields>,
): Omit<Doc<'jobApplications'>, '_id' | '_creationTime' | 'userId'> {
  return {
    company,
    role: 'FE',
    status: 'applied',
    appliedAt: NOW - 10 * DAY,
    createdAt: NOW - 10 * DAY,
    updatedAt: NOW - 10 * DAY,
    ...fields,
  };
}

describe('one follow-up rule for the app and the reminder email', () => {
  it.each(CASES)('$name: app $app, email $email', async ({ name, job, app, email }) => {
    const t = makeConvexTest();
    const stored = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'case@test.com' });
      const id = await ctx.db.insert('jobApplications', { userId, ...row(name, job) });
      return (await ctx.db.get(id))!;
    });

    const pending = pendingItems([stored], NOW).some((item) => item.kind === 'follow_up');
    const card = rankNextActions({
      hasProfile: true,
      roastCount: 1,
      linkedinCount: 1,
      hasSavedResume: true,
      dismissed: new Set(),
      now: NOW,
      jobs: [{ ...stored, id: stored._id, prep: allPrep }],
    }).some((action) => action.kind === 'followUp');
    const emailed = (await allFollowUpCandidates(t, NOW)).some((candidate) => candidate.company === name);

    expect({ pending, card, emailed }).toEqual({ pending: app, card: app, emailed: email });
  });
});
