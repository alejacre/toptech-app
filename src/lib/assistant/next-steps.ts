import {
  JOB_PREP_TOOLS,
  getNextRecommendedTool,
  nextToolAfterResult,
  toolHrefForJob,
  toolOfPath,
  type ToolId,
} from '@/lib/tool-catalogue';
import { normalizeJobStatus } from '@/lib/types/job-tracker';
import type { api } from '../../../convex/_generated/api';

/**
 * The assistant's "You are here / Next steps" card, computed in the browser
 * from `assistant.getMyState` and the current page. No model call: it is
 * instant and free, and reuses the journey order (`getNextRecommendedTool`) and
 * the after-result suggestions (`nextAfterResult`) of the tool catalogue.
 */

export type AssistantState = NonNullable<typeof api.assistant.getMyState._returnType>;
type StateJob = AssistantState['jobs'][number];

/** A tool, named by its `dashboard.journey` label (the tool id). */
type JourneyToolKey = ToolId;

type NextStepAction =
  | { kind: 'open_page'; href: string }
  | { kind: 'run_tool'; tool: 'update_job_application_status'; input: { id: string; status: 'applied' } };

export interface NextStep {
  id: string;
  messageKey: 'useTool' | 'useToolForJob' | 'practiceInterview' | 'markApplied' | 'reviewSaved';
  tool?: JourneyToolKey;
  params: Record<string, string | number>;
  action: NextStepAction;
}

type Whereabouts =
  | { kind: 'job'; company: string; role: string; status: StateJob['status']; referral: boolean }
  | { kind: 'tool'; tool: JourneyToolKey }
  | { kind: 'overview' };

export interface Situation {
  here: Whereabouts;
  steps: NextStep[];
}

const MAX_STEPS = 3;
const INTERVIEW_SOON_MS = 14 * 24 * 60 * 60 * 1000;

function upcomingInterview(job: StateJob, now: number): boolean {
  return job.interviewAt !== undefined && job.interviewAt >= now && job.interviewAt - now <= INTERVIEW_SOON_MS;
}

function interviewStep(job: StateJob): NextStep {
  return {
    id: `interview-${job.id}`,
    messageKey: 'practiceInterview',
    tool: 'mockInterview',
    params: { company: job.company, date: job.interviewAt ?? 0 },
    action: { kind: 'open_page', href: `/mock-interview?jobId=${job.id}` },
  };
}

function jobSteps(job: StateJob, pathname: string, now: number): NextStep[] {
  const steps: NextStep[] = [];
  if (upcomingInterview(job, now) && !job.prep.mockInterview) steps.push(interviewStep(job));

  // On a tool page whose step is done for this job, the after-result suggestion decides what's next.
  const pageStep = JOB_PREP_TOOLS.find((step) => step.id === toolOfPath(pathname)?.id);
  const suggestedNext = pageStep && job.prep[pageStep.prepKey] ? nextToolAfterResult(pageStep.id)?.id : undefined;
  const missing = JOB_PREP_TOOLS.filter((step) => !job.prep[step.prepKey]).sort(
    (a, b) => Number(b.id === suggestedNext) - Number(a.id === suggestedNext),
  );
  for (const step of missing) {
    if (step.prepKey === 'mockInterview' && steps.some((s) => s.messageKey === 'practiceInterview')) continue;
    steps.push({
      id: `${step.id}-${job.id}`,
      messageKey: 'useToolForJob',
      tool: step.id,
      params: { company: job.company },
      action: { kind: 'open_page', href: toolHrefForJob(step, job.id) },
    });
  }

  const status = normalizeJobStatus(job.status);
  if (status === 'saved' || status === 'preparing') {
    steps.splice(Math.min(steps.length, MAX_STEPS - 1), 0, {
      id: `applied-${job.id}`,
      messageKey: 'markApplied',
      params: { company: job.company },
      action: { kind: 'run_tool', tool: 'update_job_application_status', input: { id: job.id, status: 'applied' } },
    });
  }
  return steps.slice(0, MAX_STEPS);
}

function overviewSteps(state: AssistantState, now: number): NextStep[] {
  const steps: NextStep[] = [];
  const soonest = state.jobs
    .filter((job) => upcomingInterview(job, now) && !job.prep.mockInterview)
    .sort((a, b) => (a.interviewAt ?? 0) - (b.interviewAt ?? 0))[0];
  if (soonest) steps.push(interviewStep(soonest));

  const next = getNextRecommendedTool(state.activity, state.hasProfile);
  if (next) {
    steps.push({
      id: `tool-${next.id}`,
      messageKey: 'useTool',
      tool: next.id,
      params: {},
      action: { kind: 'open_page', href: next.href },
    });
  }

  const saved = state.jobs.filter((job) => job.status === 'saved').length;
  if (saved > 0) {
    steps.push({
      id: 'review-saved',
      messageKey: 'reviewSaved',
      params: { count: saved },
      action: { kind: 'open_page', href: '/applications' },
    });
  }
  return steps.slice(0, MAX_STEPS);
}

export function buildSituation(
  state: AssistantState,
  page: { pathname: string; jobId?: string | null },
  now: number,
): Situation {
  const job = page.jobId ? state.jobs.find((j) => j.id === page.jobId) : undefined;
  if (job) {
    return {
      here: { kind: 'job', company: job.company, role: job.role, status: job.status, referral: job.referral },
      steps: jobSteps(job, page.pathname, now),
    };
  }

  // The first application is a journey step on the tracker page, which is a list, not a tool.
  const pageTool = toolOfPath(page.pathname);
  return {
    here: pageTool && pageTool.id !== 'firstApplication' ? { kind: 'tool', tool: pageTool.id } : { kind: 'overview' },
    steps: overviewSteps(state, now),
  };
}
