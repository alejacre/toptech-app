import { api } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import type { AiJobParams } from '@/lib/ai/features/job-params';
import { buildJobFitJobParams } from '@/lib/ai/features/job-fit/params';
import { loadLatestCvText } from '@/lib/resume/latest-cv-text';
import { fetchProfileContext, type ProfileSource } from '@/lib/api/profile-utils';
import type { Locale } from '../../i18n/locales';

export type JobFitForApplication =
  | { ok: true; job: Doc<'jobApplications'>; params: AiJobParams }
  | { ok: false; code: 'not_found' | 'no_description' | 'no_cv' };

/**
 * The Job Fit prompt for one of the caller's tracked applications: its posting
 * and posting facts, the CV tailored to it (or the latest one), the onboarding
 * profile and the Self Mapping preferences. Shared by `/api/job-fit` and the
 * user MCP `run_job_fit`, so both score exactly the same inputs. Every read is
 * owner-scoped: another user's application reads as `not_found`.
 */
export async function loadJobFitForApplication(
  source: ProfileSource,
  {
    jobApplicationId,
    locale,
  }: {
    jobApplicationId: string;
    locale: Locale;
  },
): Promise<JobFitForApplication> {
  const job = await source.convex.query(api.jobApplications.getById, {
    id: jobApplicationId as Id<'jobApplications'>,
  });
  if (!job) return { ok: false, code: 'not_found' };
  if (!job.jobDescription) return { ok: false, code: 'no_description' };

  const [profileContext, candidateCv, selfMap] = await Promise.all([
    fetchProfileContext(source, locale),
    loadLatestCvText(source.convex, { jobApplicationId: job._id }),
    // What the user said they want: the only source for culture and pay fit.
    source.convex.query(api.selfMaps.getLatest, {}),
  ]);
  // A fit score without a CV is a guess: refuse before spending a use.
  if (!candidateCv) return { ok: false, code: 'no_cv' };

  const params = buildJobFitJobParams({
    jobDescription: job.jobDescription,
    company: job.company,
    role: job.role,
    locale,
    profileContext,
    candidateCv,
    postingFacts: {
      salaryMin: job.salaryMin,
      salaryMax: job.salaryMax,
      location: job.location,
      workMode: job.workMode,
    },
    preferences: selfMap?.preferences,
  });
  return { ok: true, job, params };
}
