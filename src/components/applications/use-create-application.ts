'use client';

import { useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { useTranslations } from 'next-intl';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import {
  JOB_APPLICATION_TEXT_LIMITS,
  jobApplicationRejection,
  type JobApplicationRejection,
} from '../../../convex/lib/jobApplicationValidation';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import type { PostingApplicationFields } from '@/lib/job-search/extracted-job';
import type { JobStatus } from '@/lib/types/job-tracker';

/** The longest text `jobApplications.create` accepts per field; inputs cap at it. */
export const APPLICATION_TEXT_LIMITS = JOB_APPLICATION_TEXT_LIMITS;

/** A new application as its form holds it: text inputs, so numbers are still strings. */
export interface ApplicationDraft {
  company: string;
  role: string;
  location: string;
  workMode: string;
  status: JobStatus;
  jobDescription: string;
  salaryMin: string;
  salaryMax: string;
  url: string;
  referral: boolean;
}

export const EMPTY_APPLICATION_DRAFT: ApplicationDraft = {
  company: '',
  role: '',
  location: '',
  workMode: '',
  status: 'saved',
  jobDescription: '',
  salaryMin: '',
  salaryMax: '',
  url: '',
  referral: false,
};

/** The draft with what an imported posting states; what it omits keeps the user's value. */
export function withPosting(draft: ApplicationDraft, posting: PostingApplicationFields): ApplicationDraft {
  const { salaryMin, salaryMax, ...text } = posting;
  return {
    ...draft,
    ...text,
    ...(salaryMin !== undefined && { salaryMin: String(salaryMin) }),
    ...(salaryMax !== undefined && { salaryMax: String(salaryMax) }),
  };
}

export function canCreateApplication(draft: ApplicationDraft): boolean {
  return draft.company.trim().length > 0 && draft.role.trim().length > 0;
}

function optionalText(value: string): string | undefined {
  return value.trim() || undefined;
}

function optionalNumber(value: string): number | undefined {
  const parsed = Number(value);
  return value.trim() && !Number.isNaN(parsed) ? parsed : undefined;
}

function createArgs(draft: ApplicationDraft) {
  return {
    company: draft.company.trim(),
    role: draft.role.trim(),
    location: optionalText(draft.location),
    workMode: optionalText(draft.workMode),
    status: draft.status,
    jobDescription: optionalText(draft.jobDescription),
    salaryMin: optionalNumber(draft.salaryMin),
    salaryMax: optionalNumber(draft.salaryMax),
    url: optionalText(draft.url),
    referral: draft.referral || undefined,
  };
}

type CreateRejection = JobApplicationRejection;

/** A refused field, with the draft that was sent, or any other failure. */
type CreateFailure = (CreateRejection & { sent: ApplicationDraft }) | 'unexpected';

/** The draft fields a refusal names; a refused salary range names both bounds. */
function refusedFields(field: string): string[] {
  return field === 'salaryRange' ? ['salaryMin', 'salaryMax'] : [field];
}

function isDraftField(field: string): field is keyof ApplicationDraft {
  return Object.hasOwn(EMPTY_APPLICATION_DRAFT, field);
}

/**
 * The failure to show. A refusal stays until the user edits a field it names
 * (typing or importing): the server has not judged the new value.
 */
function currentFailure(failure: CreateFailure | null, draft: ApplicationDraft): CreateFailure | null {
  if (failure === null || failure === 'unexpected') return failure;
  const edited = refusedFields(failure.field).some(
    (field) => isDraftField(field) && draft[field] !== failure.sent[field],
  );
  return edited ? null : failure;
}

const CAPPED_FIELDS = ['company', 'role', 'location', 'jobDescription', 'url'] as const;
type CappedField = (typeof CAPPED_FIELDS)[number];

function isCappedField(field: string): field is CappedField {
  return (CAPPED_FIELDS as readonly string[]).includes(field);
}

/**
 * Saves a new application from its draft. A field the server refuses is the
 * user's to fix, not an API failure: it is named (`rejection`, `isInvalid`)
 * and not reported. Any other failure is reported and left to the caller's copy
 * (`unexpectedFailure`).
 */
export function useCreateApplication(
  draft: ApplicationDraft,
  { onCreated, onFailed }: { onCreated: (id: Id<'jobApplications'>) => void; onFailed?: () => void },
) {
  const tJob = useTranslations('tools.jobTracker');
  const createJob = useMutation(api.jobApplications.create);
  const reportError = useErrorReporter();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [failure, setFailure] = useState<CreateFailure | null>(null);
  const shown = currentFailure(failure, draft);

  async function create(): Promise<void> {
    if (!canCreateApplication(draft) || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setFailure(null);
    try {
      const id = await createJob(createArgs(draft));
      onCreated(id);
    } catch (err) {
      const rejection = jobApplicationRejection(err);
      setFailure(rejection ? { ...rejection, sent: draft } : 'unexpected');
      if (!rejection) reportError({ feature: 'jobTracker', errorType: 'api_error', error: err, phase: 'job_create' });
      onFailed?.();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function rejectionMessage(rejected: CreateRejection): string {
    const { field, reason } = rejected;
    if (field === 'url' && reason === 'INVALID_URL') return tJob('createError.invalidUrl');
    if (field === 'salaryRange') return tJob('createError.salaryRange');
    if (field === 'salaryMin' || field === 'salaryMax') return tJob('createError.invalidSalary');
    if (reason === 'TOO_LONG' && isCappedField(field)) {
      return tJob('createError.tooLong', { field: tJob(`fields.${field}`), max: JOB_APPLICATION_TEXT_LIMITS[field] });
    }
    return tJob('tracking.error');
  }

  return {
    create,
    saving,
    /** What to tell the user about a refused field, or null. */
    rejection: shown && shown !== 'unexpected' ? rejectionMessage(shown) : null,
    unexpectedFailure: shown === 'unexpected',
    isInvalid: (field: keyof ApplicationDraft): boolean =>
      shown !== null && shown !== 'unexpected' && refusedFields(shown.field).includes(field),
  };
}
