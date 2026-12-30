/**
 * "Modo candidatura": the tools for one application, in order, with what is
 * done and the one step to do next. Pure (tested without a database); the
 * query in applicationWorkspace.ts feeds it. Keep it free of `@/` aliases.
 *
 * Order: CV Roast → apply the fixes in Mi CV → a Mi CV copy tailored to this
 * job → Cover Letter → Salary check → Mock Interview for this company and
 * role → apply and follow up.
 */

import { followUpDue, followUpState } from './jobApplicationPending';
import { isPrepStage } from './jobApplicationStatus';

export const WORKSPACE_STEPS = [
  'cvRoast',
  'cvFixes',
  'tailoredCv',
  'coverLetter',
  'salary',
  'mockInterview',
  'followUp',
] as const;
export type WorkspaceStepId = (typeof WORKSPACE_STEPS)[number];

export type WorkspaceStepState = 'done' | 'next' | 'todo';

export interface WorkspaceStep {
  id: WorkspaceStepId;
  state: WorkspaceStepState;
  /** Where the step happens, with the application prefilled. */
  href: string;
  /** Where its saved result opens, once done. */
  resultHref?: string;
  /** Follow-up sub-state, for the copy and the inline action. */
  followUp?: 'markApplied' | 'wait' | 'due' | 'done';
  /** When the follow-up becomes due (7 days after the last contact). */
  dueAt?: number;
}

export interface WorkspaceInput {
  jobId: string;
  status: string;
  appliedAt?: number;
  followedUpAt?: number;
  lastInteractionAt?: number;
  statusHistory?: Array<{ status: string; at: number }>;
  interviewAt?: number;
  interviewDates?: number[];
  nextActionDueAt?: number;
  now: number;
  /** Latest result linked to this application, per tool. */
  roastId?: string;
  roastAt?: number;
  coverLetterId?: string;
  salaryId?: string;
  mockInterviewId?: string;
  tailoredDocId?: string;
  /** The user's base Mi CV (not tied to an application) and when it was last edited. */
  baseDocId?: string;
  baseDocUpdatedAt?: number;
  /** A Mi CV created from this application's roast. */
  roastDocId?: string;
}

export function buildWorkspace(input: WorkspaceInput): {
  steps: WorkspaceStep[];
  done: number;
  nextStep: WorkspaceStepId | null;
} {
  const q = `jobId=${input.jobId}`;
  const fixesDone =
    input.roastDocId !== undefined ||
    (input.baseDocId !== undefined && input.roastAt !== undefined && (input.baseDocUpdatedAt ?? 0) >= input.roastAt);
  const fixesDoc = input.roastDocId ?? input.baseDocId;

  let followUp: WorkspaceStep['followUp'];
  let dueAt: number | undefined;
  // Done once the company answered (an interview or later), or followed up and not due again.
  const answered = !isPrepStage(input.status) && input.status !== 'applied';
  if (answered) followUp = 'done';
  else if (isPrepStage(input.status)) followUp = 'markApplied';
  else {
    const state = followUpState(input, input.now);
    const due = followUpDue(input, input.now);
    if (due) {
      followUp = 'due';
      dueAt = due.dueAt;
    } else if (input.followedUpAt !== undefined) {
      followUp = 'done';
    } else if (state.kind !== 'none') {
      followUp = 'wait';
      // Already due but held back by a planned next action: no date to wait for.
      if (state.kind === 'wait') dueAt = state.dueAt;
    }
  }

  const raw: Array<Omit<WorkspaceStep, 'state'> & { done: boolean }> = [
    {
      id: 'cvRoast',
      done: input.roastId !== undefined,
      href: `/cv-roast?${q}`,
      resultHref: input.roastId && `/cv-roast/${input.roastId}`,
    },
    {
      id: 'cvFixes',
      done: fixesDone,
      href: fixesDoc ? `/resume-builder/${fixesDoc}` : input.roastId ? `/cv-roast/${input.roastId}` : '/resume-builder',
      resultHref: fixesDone && fixesDoc ? `/resume-builder/${fixesDoc}` : undefined,
    },
    {
      id: 'tailoredCv',
      done: input.tailoredDocId !== undefined,
      href: input.tailoredDocId ? `/resume-builder/${input.tailoredDocId}` : `/resume-builder?${q}`,
      resultHref: input.tailoredDocId && `/resume-builder/${input.tailoredDocId}`,
    },
    { id: 'coverLetter', done: input.coverLetterId !== undefined, href: `/cover-letter?${q}` },
    {
      id: 'salary',
      done: input.salaryId !== undefined,
      href: `/salary?${q}`,
      resultHref: input.salaryId && `/salary/${input.salaryId}`,
    },
    {
      id: 'mockInterview',
      done: input.mockInterviewId !== undefined,
      href: `/mock-interview?${q}`,
      resultHref: input.mockInterviewId && `/mock-interview/${input.mockInterviewId}`,
    },
    { id: 'followUp', done: followUp === 'done', href: `/applications?job=${input.jobId}`, followUp, dueAt },
  ];

  const nextIndex = raw.findIndex((step) => !step.done && !(step.id === 'followUp' && step.followUp === 'wait'));
  const steps = raw.map(({ done, ...step }, index) => ({
    ...step,
    state: (done ? 'done' : index === nextIndex ? 'next' : 'todo') as WorkspaceStepState,
  }));
  return {
    steps,
    done: raw.filter((step) => step.done).length,
    nextStep: nextIndex === -1 ? null : raw[nextIndex].id,
  };
}
