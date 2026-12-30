import type { SalaryFormData } from '@/lib/types';
import type { ToolPrefill } from '@/hooks/use-tool-prefill';
import { experienceFor, salaryLevelFor } from '@/lib/job-search/prefill';

/**
 * What a tool form starts from: the job application in `?jobId=` when there is
 * one, else the onboarding profile. Pure mappers; `usePrefillOnce` applies
 * them once, and every mapper fills only fields the user has not touched.
 */
export interface PrefillSources {
  jobApp: {
    company?: string;
    role?: string;
    location?: string;
    workMode?: string;
    jobDescription?: string;
  } | null;
  /** Null when a job application is linked: the application, not the profile, describes the target. */
  profile: ToolPrefill | null;
}

const MAX_ROLE_LENGTH = 200;

/** The role a tool form starts with. */
export function prefillRole({ jobApp, profile }: PrefillSources): string {
  return (jobApp?.role ?? profile?.targetRole ?? '').slice(0, MAX_ROLE_LENGTH);
}

const WORK_MODE_FROM_JOB_APP: Record<string, SalaryFormData['workMode']> = {
  remote: 'remote',
  hybrid: 'hybrid',
  onsite: 'onsite',
  presencial: 'onsite',
};

/** The role a link opened a tool with (`?role=`, from Self Mapping). */
export function prefillFromRoleParam<F extends { role: string }>(form: F, role: string | null): F {
  const clean = role?.trim().slice(0, MAX_ROLE_LENGTH);
  return clean ? { ...form, role: clean } : form;
}

/** Salary Radar's form, filled from the linked application or the profile. */
export function prefillSalaryForm(form: SalaryFormData, { jobApp, profile }: PrefillSources): SalaryFormData {
  const next = { ...form };
  if (jobApp) {
    if (jobApp.role && !form.role) next.role = jobApp.role;
    if (jobApp.location && !form.location) next.location = jobApp.location;
    if (jobApp.company && !form.companyOrSector) next.companyOrSector = jobApp.company;
    const workMode = jobApp.workMode && WORK_MODE_FROM_JOB_APP[jobApp.workMode.toLowerCase()];
    if (workMode && form.workMode === 'hybrid') next.workMode = workMode;
  }
  if (profile) {
    if (profile.targetRole && !form.role) next.role = profile.targetRole;
    if (profile.location && !form.location) next.location = profile.location;
    const level = salaryLevelFor(profile.currentSeniority);
    if (level) next.level = level;
    const years = experienceFor(profile.yearsOfExperience);
    if (years) next.yearsExperience = years;
  }
  return next;
}

/** Cover letter target fields, filled from the linked application or the profile. */
export function prefillLetterTarget(
  current: { company: string; role: string; jobDescription: string },
  { jobApp, profile }: PrefillSources,
): { company: string; role: string; jobDescription: string } {
  return {
    company: current.company || jobApp?.company || '',
    role: current.role || prefillRole({ jobApp, profile }),
    jobDescription: current.jobDescription || jobApp?.jobDescription || '',
  };
}
