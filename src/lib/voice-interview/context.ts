import type { ConvexHttpClient } from 'convex/browser';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import type { VoiceCvSource } from '../../../convex/lib/voiceInterviewValidators';
import { defaultCvSource, loadCvText } from '@/lib/resume/cv-source';
import { interviewCompanyName } from './companies';

type QueryClient = Pick<ConvexHttpClient, 'query'>;
export type CvSource = VoiceCvSource;

/**
 * What each side of the voice interview may know.
 *
 * - The interviewer gets only what a real interviewer has read: the CV and the
 *   job posting (company, role, description). Never TOPTECH-internal data:
 *   CV Roast scores or quick wins, Job Fit gaps, other applications, salary,
 *   notes, plans or badges. That is `loadInterviewerContext`.
 * - The coach panel and the final report also get the internal insights,
 *   because they speak for TOPTECH, not for the company. That is
 *   `loadVoiceSessionContext`.
 *
 * Every read goes through the caller's own Convex client, so ownership is the
 * queries' (they return null for someone else's row, or one since deleted).
 *
 * A read that fails (not one that returns null) follows an explicit policy:
 * - `strict` (the report): a failed CV or posting read throws, so the caller
 *   answers with a retryable error instead of analysing without them.
 * - `lenient` (the live coach): the tip goes ahead without that part.
 * The insights are extras: a failed read leaves them out under both policies.
 * Every degraded read is logged, by error name only (never career data).
 */
export type ContextPolicy = 'strict' | 'lenient';

interface InterviewCv {
  source: CvSource;
  text: string;
}

interface InterviewJob {
  company: string;
  role: string;
  description?: string;
}

/** What a call names: its company, and the CV and candidatura it was started with. */
export interface VoiceSessionRef {
  company: string;
  companyName?: string;
  cvSource?: CvSource;
  jobApplicationId?: Id<'jobApplications'>;
}

export interface InterviewerContext {
  cv: InterviewCv | null;
  job: InterviewJob | null;
  /** The name the interviewer says: the brand, the typed name or the candidatura's company. */
  companyName: string;
}

export interface VoiceSessionContext extends InterviewerContext {
  /** TOPTECH-internal lines for the coach and the report only. */
  insights: string[];
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'error';
}

function logDegraded(part: string, error: unknown): void {
  console.warn(`[voice-context] ${part} unavailable; continuing without it`, errorName(error));
}

async function withPolicy<T>(part: string, load: Promise<T>, fallback: T, policy: ContextPolicy): Promise<T> {
  try {
    return await load;
  } catch (error) {
    if (policy === 'strict') throw error;
    logDegraded(part, error);
    return fallback;
  }
}

async function cvText(client: QueryClient, source: CvSource): Promise<InterviewCv | null> {
  const text = await loadCvText(client, source);
  return text ? { source, text } : null;
}

/** The CV the setup screen would suggest; a failed read means no CV, logged. */
async function defaultCv(
  client: QueryClient,
  jobApplicationId: Id<'jobApplications'> | undefined,
): Promise<InterviewCv | null> {
  try {
    const context = await client.query(api.voiceInterviews.getInterviewContext, { jobApplicationId });
    const source = defaultCvSource(context, jobApplicationId);
    return source ? await cvText(client, source) : null;
  } catch (error) {
    logDegraded('default CV', error);
    return null;
  }
}

/** Only the posting: never salary, notes, status or dates of the candidatura. */
async function postingOf(
  client: QueryClient,
  jobApplicationId: Id<'jobApplications'> | undefined,
): Promise<InterviewJob | null> {
  if (!jobApplicationId) return null;
  const job = await client.query(api.jobApplications.getById, { id: jobApplicationId });
  if (!job) return null;
  return { company: job.company, role: job.role, description: job.jobDescription?.trim() || undefined };
}

async function internalInsights(client: QueryClient, session: VoiceSessionRef): Promise<string[]> {
  const lines: string[] = [];
  const [roastId, fit] = await Promise.all([
    (async (): Promise<Id<'cvRoasts'> | undefined> => {
      if (session.cvSource?.kind === 'roast') return session.cvSource.id;
      const recent = await withPolicy('recent CV Roast', client.query(api.cvRoasts.getMyRecent, {}), [], 'lenient');
      return recent?.[0]?.id as Id<'cvRoasts'> | undefined;
    })(),
    session.jobApplicationId
      ? withPolicy(
          'Job Fit',
          client.query(api.jobFitResults.getByJobApplication, { jobApplicationId: session.jobApplicationId }),
          null,
          'lenient',
        )
      : null,
  ]);
  if (roastId) {
    const roast = await withPolicy('CV Roast', client.query(api.cvRoasts.getById, { id: roastId }), null, 'lenient');
    const analysis = roast?.analysis;
    for (const truth of analysis?.hardTruths?.slice(0, 3) ?? []) lines.push(`CV weakness: ${truth}`);
    for (const win of analysis?.quickWins?.slice(0, 3) ?? []) lines.push(`CV quick win: ${win.title ?? win.action}`);
  }
  for (const gap of fit?.gaps?.slice(0, 4) ?? []) lines.push(`Missing for this job: ${gap}`);
  for (const strength of fit?.strengths?.slice(0, 2) ?? []) lines.push(`Strength for this job: ${strength}`);
  return lines;
}

/**
 * What the interviewer of a new call reads. A CV or candidatura the request
 * names must load: when it is missing (or its read fails, logged) the result
 * is 'NOT_FOUND' and no call starts. Without a named CV it reads the setup
 * screen's suggestion, if that read works.
 */
export async function loadInterviewerContext(
  client: QueryClient,
  request: VoiceSessionRef,
): Promise<InterviewerContext | 'NOT_FOUND'> {
  const required = async <T>(part: string, load: Promise<T | null>): Promise<T | null> =>
    load.catch((error: unknown) => {
      logDegraded(part, error);
      return null;
    });
  const [cv, job] = await Promise.all([
    request.cvSource ? required('CV', cvText(client, request.cvSource)) : defaultCv(client, request.jobApplicationId),
    required('posting', postingOf(client, request.jobApplicationId)),
  ]);
  if (request.jobApplicationId && !job) return 'NOT_FOUND';
  if (request.cvSource && request.cvSource.kind !== 'none' && !cv) return 'NOT_FOUND';
  return { cv, job, companyName: interviewCompanyName(request.company, request.companyName, job?.company) };
}

/** What the coach and the report read about a call: the interviewer's context plus the insights. */
export async function loadVoiceSessionContext(
  client: QueryClient,
  session: VoiceSessionRef,
  policy: ContextPolicy,
): Promise<VoiceSessionContext> {
  // A stored call always names its CV; an older row without one had none.
  const cvSource = session.cvSource ?? { kind: 'none' };
  const [cv, job, insights] = await Promise.all([
    withPolicy('CV', cvText(client, cvSource), null, policy),
    withPolicy('posting', postingOf(client, session.jobApplicationId), null, policy),
    withPolicy('insights', internalInsights(client, session), [], 'lenient'),
  ]);
  return {
    cv,
    job,
    insights,
    companyName: interviewCompanyName(session.company, session.companyName, job?.company),
  };
}
