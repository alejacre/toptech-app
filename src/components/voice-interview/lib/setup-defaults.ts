import type { CompanyType } from '@/lib/ai/prompts/mock-interview/types';
import type { SeniorityLevel } from '@/lib/constants/form-options';
import { VOICE_MIN_CALL_SECONDS } from '@/lib/constants/plan-limits';
import { interviewSeniorityFor } from '@/lib/job-search/prefill';
import { matchCompany } from '@/lib/voice-interview/companies';
import { defaultCvSource } from '@/lib/resume/cv-source';
import {
  VOICE_INTERVIEW_LANGUAGES,
  VOICE_ROLE_MAX_CHARS,
  type VoiceCvChoice,
  type VoiceInterviewLanguage,
  type VoiceInterviewLength,
  type VoiceInterviewType,
} from '../../../../convex/lib/voiceInterviewValidators';

const DEFAULT_INTERVIEW_LENGTH: VoiceInterviewLength = 15;

export interface SetupValues {
  company: CompanyType | null;
  companyName: string;
  role: string;
  seniority: SeniorityLevel | null;
  interviewType: VoiceInterviewType;
  durationMinutes: VoiceInterviewLength;
  language: VoiceInterviewLanguage;
  /** The candidatura the interview is for; null = general practice. */
  applicationId: string | null;
  /** The CV Marina reads; null = the suggested one. */
  cv: CvChoice | null;
  liveFeedback: boolean;
}

export type CvChoice = VoiceCvChoice;

/** Where the prefilled values came from; a new source re-applies the defaults to untouched fields. */
type DefaultsSource = 'none' | 'profile' | `job:${string}`;

export interface SetupDefaults extends SetupValues {
  source: DefaultsSource;
}

function isInterviewLanguage(value: string): value is VoiceInterviewLanguage {
  return (VOICE_INTERVIEW_LANGUAGES as readonly string[]).includes(value);
}

interface DeriveInput {
  locale: string;
  jobApplication?: { _id: string; company?: string | null; role?: string | null } | null;
  prefill?: { targetRole?: string | null; currentSeniority?: string | null } | null;
}

/** Initial setup values: the candidatura first (company and role), then the profile. */
export function deriveSetupDefaults({ locale, jobApplication, prefill }: DeriveInput): SetupDefaults {
  const fromJob = jobApplication ?? null;
  const matched = matchCompany(fromJob?.company);
  const jobCompanyName = fromJob?.company?.trim() ?? '';
  return {
    // With the profile in it too, a profile that arrives after the job still fills the level.
    source: fromJob ? `job:${fromJob._id}${prefill ? ':profile' : ''}` : prefill ? 'profile' : 'none',
    company: fromJob ? (matched ?? 'general') : null,
    companyName: fromJob && !matched ? jobCompanyName : '',
    role: (fromJob?.role?.trim() || prefill?.targetRole?.trim() || '').slice(0, VOICE_ROLE_MAX_CHARS),
    seniority: interviewSeniorityFor(prefill?.currentSeniority),
    interviewType: 'mixed',
    durationMinutes: DEFAULT_INTERVIEW_LENGTH,
    language: isInterviewLanguage(locale) ? locale : 'es',
    applicationId: fromJob?._id ?? null,
    cv: null,
    liveFeedback: false,
  };
}

/** Company and role fields for a chosen candidatura. */
export function applicationPrefill(application: { company: string; role: string }) {
  const matched = matchCompany(application.company);
  return {
    company: matched ?? ('general' as const),
    companyName: matched ? '' : application.company.trim(),
    role: application.role.trim().slice(0, VOICE_ROLE_MAX_CHARS),
  };
}

export interface InterviewContext {
  applications: {
    id: string;
    company: string;
    role: string;
    status: string;
    updatedAt: number;
    hasDescription: boolean;
  }[];
  defaultApplicationId: string | null;
  cvOptions: { kind: 'resume' | 'roast'; id: string; title: string; updatedAt: number; tailoredFor?: string }[];
  defaultCv: { kind: 'resume' | 'roast'; id: string } | null;
}

/**
 * The context with the candidatura of the link in its list. The server lists
 * the recent ones only, so an older one would be missing from the picker.
 */
export function withLinkedApplication(
  context: InterviewContext | null | undefined,
  linked:
    | { _id: string; company: string; role: string; status: string; updatedAt: number; jobDescription?: string }
    | null
    | undefined,
): InterviewContext | null | undefined {
  if (!context || !linked || context.applications.some((item) => item.id === linked._id)) return context;
  const { _id: id, company, role, status, updatedAt, jobDescription } = linked;
  return {
    ...context,
    applications: [
      { id, company, role, status, updatedAt, hasDescription: Boolean(jobDescription?.trim()) },
      ...context.applications,
    ],
  };
}

/**
 * The CV the call will use: the user's explicit choice, else a CV tailored to
 * the chosen candidatura, else the server's suggestion. Null = no CV.
 */
export function resolveCv(
  context: InterviewContext | null | undefined,
  applicationId: string | null,
  choice: CvChoice | null,
): InterviewContext['cvOptions'][number] | null {
  if (!context) return null;
  if (choice) {
    if (choice.kind === 'none') return null;
    return context.cvOptions.find((cv) => cv.kind === choice.kind && cv.id === choice.id) ?? null;
  }
  const suggested = defaultCvSource(context, applicationId);
  if (!suggested || suggested.kind === 'none') return null;
  return context.cvOptions.find((cv) => cv.kind === suggested.kind && cv.id === suggested.id) ?? null;
}

export interface VoiceQuota {
  unlimited: boolean;
  limitSeconds: number | null;
  usedSeconds: number;
  remainingSeconds: number | null;
  window: 'lifetime' | 'monthly' | 'subscription' | 'unlimited';
  /** Free plan: a few lifetime minutes to try the interview, over as many calls as fit. */
  trial?: boolean;
}

/** Free plan: a short taste of the interview, so the app shows the upgrade when it runs out. */
export function isTrialQuota(quota: VoiceQuota | null | undefined): boolean {
  return quota?.trial === true;
}

export type QuotaState =
  | { kind: 'unlimited' }
  | { kind: 'exhausted' }
  /** `capMinutes` is set when the chosen length is longer than what is left. */
  | { kind: 'available'; remainingMinutes: number; capMinutes: number | null };

/** The Free minutes are spent: the trial upsell replaces the next call. */
export function isTrialSpent(quota: VoiceQuota | null | undefined): boolean {
  return isTrialQuota(quota) && quota?.remainingSeconds != null && quota.remainingSeconds < VOICE_MIN_CALL_SECONDS;
}

export function quotaState(quota: VoiceQuota, durationMinutes: number): QuotaState {
  if (quota.unlimited || quota.remainingSeconds === null) return { kind: 'unlimited' };
  if (quota.remainingSeconds < VOICE_MIN_CALL_SECONDS) return { kind: 'exhausted' };
  const remainingMinutes = Math.floor(quota.remainingSeconds / 60);
  return {
    kind: 'available',
    remainingMinutes,
    capMinutes: quota.remainingSeconds < durationMinutes * 60 ? remainingMinutes : null,
  };
}
