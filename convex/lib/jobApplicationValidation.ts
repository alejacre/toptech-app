import { ConvexError, v } from 'convex/values';
import type { Infer } from 'convex/values';
import { isHttpUrl } from './utils';
import type { JobApplicationStatus } from './jobApplicationStatus';

export const JOB_APPLICATION_VALIDATION_ERROR = 'INVALID_JOB_APPLICATION' as const;

/** How an application was sent; the live tracker's funnel groups by it. */
export const JOB_APPLICATION_CHANNELS = [
  'easy_apply',
  'company_site',
  'referral',
  'headhunter',
  'direct_contact',
] as const;

export const jobApplicationChannelValidator = v.union(...JOB_APPLICATION_CHANNELS.map((c) => v.literal(c)));
export const jobApplicationClosedByValidator = v.union(v.literal('me'), v.literal('company'));
export const jobApplicationContactValidator = v.object({
  name: v.optional(v.string()),
  role: v.optional(v.string()),
  linkedinUrl: v.optional(v.string()),
});

/** Optional fields an update may remove (`clear`); company, role and status always stay. */
export const CLEARABLE_JOB_APPLICATION_FIELDS = [
  'jobDescription',
  'url',
  'salaryMin',
  'salaryMax',
  'location',
  'workMode',
  'notes',
  'appliedAt',
  'followedUpAt',
  'referral',
  'offerOutcome',
  'channel',
  'referredBy',
  'referredByContactId',
  'contact',
  'lastInteractionAt',
  'nextAction',
  'nextActionDueAt',
  'closeReason',
  'closedBy',
] as const;

export type ClearableJobApplicationField = (typeof CLEARABLE_JOB_APPLICATION_FIELDS)[number];
export const clearableJobApplicationFieldValidator = v.union(
  ...CLEARABLE_JOB_APPLICATION_FIELDS.map((f) => v.literal(f)),
);

type ValidationField =
  | 'company'
  | 'role'
  | 'jobDescription'
  | 'notes'
  | 'location'
  | 'url'
  | 'salaryMin'
  | 'salaryMax'
  | 'salaryRange'
  | 'workMode'
  | 'appliedAt'
  | 'interviewAt'
  | 'referredBy'
  | 'contact'
  | 'contactName'
  | 'contactRole'
  | 'contactLinkedinUrl'
  | 'lastInteractionAt'
  | 'followedUpAt'
  | 'nextAction'
  | 'nextActionDueAt'
  | 'closeReason'
  | ClearableJobApplicationField;

type ValidationReason = 'REQUIRED' | 'TOO_LONG' | 'INVALID_URL' | 'INVALID_VALUE' | 'INVALID_NUMBER' | 'INVALID_RANGE';

interface OptionalMutableFields {
  jobDescription?: string;
  url?: string;
  salaryMin?: number;
  salaryMax?: number;
  location?: string;
  workMode?: string;
  notes?: string;
  appliedAt?: number;
  interviewAt?: number;
  referral?: boolean;
  channel?: Infer<typeof jobApplicationChannelValidator>;
  referredBy?: string;
  contact?: Infer<typeof jobApplicationContactValidator>;
  lastInteractionAt?: number;
  followedUpAt?: number;
  nextAction?: string;
  nextActionDueAt?: number;
  closeReason?: string;
  closedBy?: Infer<typeof jobApplicationClosedByValidator>;
}

export interface JobApplicationCreateFields extends OptionalMutableFields {
  company: string;
  role: string;
}

export interface JobApplicationUpdateFields extends OptionalMutableFields {
  company?: string;
  role?: string;
}

export interface ExistingSalaryFields {
  salaryMin?: number;
  salaryMax?: number;
}

type Contact = Infer<typeof jobApplicationContactValidator>;

export const JOB_APPLICATION_TEXT_LIMITS = {
  company: 120,
  role: 160,
  jobDescription: 20_000,
  notes: 10_000,
  location: 240,
  url: 2_048,
  referredBy: 160,
  contactName: 120,
  contactRole: 160,
  contactLinkedinUrl: 2_048,
  nextAction: 500,
  closeReason: 1_000,
} as const;

/** Statuses offered to clients (the MCP): every accepted one but 'wishlist', merged into 'saved'. */
export const OFFERED_JOB_APPLICATION_STATUSES = [
  'saved',
  'preparing',
  'applied',
  'interview',
  'interviewing',
  'offer',
  'rejected',
  'closed',
] as const satisfies readonly JobApplicationStatus[];

/** Work modes offered to clients; 'on-site', the posting extraction's spelling, is also accepted. */
export const JOB_APPLICATION_WORK_MODES = ['remote', 'hybrid', 'onsite'] as const;
export type JobApplicationWorkMode = (typeof JOB_APPLICATION_WORK_MODES)[number];

const ALLOWED_WORK_MODES = new Set<string>([...JOB_APPLICATION_WORK_MODES, 'on-site']);

/** The offered spelling of an accepted work mode, or undefined for anything else. */
export function offeredWorkMode(value: string | undefined): JobApplicationWorkMode | undefined {
  const mode = value?.trim() === 'on-site' ? 'onsite' : value?.trim();
  return (JOB_APPLICATION_WORK_MODES as readonly string[]).includes(mode ?? '')
    ? (mode as JobApplicationWorkMode)
    : undefined;
}

/** Why the validation refused an application: the field and the reason. */
export interface JobApplicationRejection {
  field: string;
  reason: string;
}

function fail(field: ValidationField, reason: ValidationReason): never {
  throw new ConvexError({
    code: JOB_APPLICATION_VALIDATION_ERROR,
    field,
    reason,
  });
}

/** The refusal `fail` threw, read back from an error a client caught; null for any other error. */
export function jobApplicationRejection(error: unknown): JobApplicationRejection | null {
  const data: unknown = error instanceof ConvexError ? error.data : undefined;
  if (typeof data !== 'object' || data === null) return null;
  const { code, field, reason } = data as Record<string, unknown>;
  if (code !== JOB_APPLICATION_VALIDATION_ERROR || typeof field !== 'string' || typeof reason !== 'string') return null;
  return { field, reason };
}

function normalizeText(value: string, field: keyof typeof JOB_APPLICATION_TEXT_LIMITS, required = false): string {
  const normalized = value.trim();
  if (required && normalized.length === 0) fail(field, 'REQUIRED');
  if (normalized.length > JOB_APPLICATION_TEXT_LIMITS[field]) fail(field, 'TOO_LONG');
  return normalized;
}

function normalizeUrl(value: string, field: 'url' | 'contactLinkedinUrl' = 'url'): string {
  const normalized = normalizeText(value, field);
  if (!isHttpUrl(normalized)) fail(field, 'INVALID_URL');
  return normalized;
}

function normalizeWorkMode(value: string): string {
  const normalized = value.trim();
  if (!ALLOWED_WORK_MODES.has(normalized)) fail('workMode', 'INVALID_VALUE');
  return normalized;
}

type TrackerDateField = 'lastInteractionAt' | 'followedUpAt' | 'nextActionDueAt';
type NumberField = 'salaryMin' | 'salaryMax' | 'appliedAt' | 'interviewAt' | TrackerDateField;

function normalizeNonnegativeNumber(value: number, field: NumberField) {
  if (!Number.isFinite(value) || value < 0) fail(field, 'INVALID_NUMBER');
  return value;
}

export const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/** The range of every live-tracker date, interview dates included: five years back to one year ahead. */
export function isTrackerDateInRange(value: number, now: number): boolean {
  return Number.isFinite(value) && value >= now - 5 * YEAR_MS && value <= now + YEAR_MS;
}

function normalizeTrackerDate(value: number, field: TrackerDateField): number {
  normalizeNonnegativeNumber(value, field);
  if (!isTrackerDateInRange(value, Date.now())) fail(field, 'INVALID_RANGE');
  return value;
}

function validateSalaryPair(salaryMin: number | undefined, salaryMax: number | undefined): void {
  if (salaryMin !== undefined) normalizeNonnegativeNumber(salaryMin, 'salaryMin');
  if (salaryMax !== undefined) normalizeNonnegativeNumber(salaryMax, 'salaryMax');
  if (salaryMin !== undefined && salaryMax !== undefined && salaryMin > salaryMax) {
    fail('salaryRange', 'INVALID_RANGE');
  }
}

function normalizeOptionalFields(input: OptionalMutableFields): OptionalMutableFields {
  const normalized: OptionalMutableFields = {};

  if (input.jobDescription !== undefined) {
    normalized.jobDescription = normalizeText(input.jobDescription, 'jobDescription');
  }
  if (input.url !== undefined) normalized.url = normalizeUrl(input.url);
  if (input.salaryMin !== undefined) {
    normalized.salaryMin = normalizeNonnegativeNumber(input.salaryMin, 'salaryMin');
  }
  if (input.salaryMax !== undefined) {
    normalized.salaryMax = normalizeNonnegativeNumber(input.salaryMax, 'salaryMax');
  }
  if (input.location !== undefined) normalized.location = normalizeText(input.location, 'location');
  if (input.workMode !== undefined) normalized.workMode = normalizeWorkMode(input.workMode);
  if (input.notes !== undefined) normalized.notes = normalizeText(input.notes, 'notes');
  if (input.appliedAt !== undefined) {
    normalized.appliedAt = normalizeNonnegativeNumber(input.appliedAt, 'appliedAt');
  }
  if (input.interviewAt !== undefined) {
    normalized.interviewAt = normalizeNonnegativeNumber(input.interviewAt, 'interviewAt');
  }

  if (input.referral !== undefined) normalized.referral = input.referral;
  if (input.channel !== undefined) normalized.channel = input.channel;
  if (input.referredBy !== undefined) normalized.referredBy = normalizeText(input.referredBy, 'referredBy');
  if (input.contact !== undefined) normalized.contact = normalizeContact(input.contact);
  if (input.lastInteractionAt !== undefined) {
    normalized.lastInteractionAt = normalizeTrackerDate(input.lastInteractionAt, 'lastInteractionAt');
  }
  if (input.followedUpAt !== undefined) {
    normalized.followedUpAt = normalizeTrackerDate(input.followedUpAt, 'followedUpAt');
  }
  if (input.nextAction !== undefined) normalized.nextAction = normalizeText(input.nextAction, 'nextAction');
  if (input.nextActionDueAt !== undefined) {
    normalized.nextActionDueAt = normalizeTrackerDate(input.nextActionDueAt, 'nextActionDueAt');
  }
  if (input.closeReason !== undefined) normalized.closeReason = normalizeText(input.closeReason, 'closeReason');
  if (input.closedBy !== undefined) normalized.closedBy = input.closedBy;

  return normalized;
}

/**
 * Trimmed contact with empty parts dropped; a contact with no part at all is
 * refused (clear it instead). On update the parts are merged into the stored
 * contact first (see normalizeJobApplicationUpdate).
 */
function normalizeContact(input: Contact) {
  const contact: Contact = {};
  const name = input.name === undefined ? '' : normalizeText(input.name, 'contactName');
  const role = input.role === undefined ? '' : normalizeText(input.role, 'contactRole');
  const linkedin = input.linkedinUrl?.trim() ? normalizeUrl(input.linkedinUrl, 'contactLinkedinUrl') : '';
  if (name) contact.name = name;
  if (role) contact.role = role;
  if (linkedin) contact.linkedinUrl = linkedin;
  if (!name && !role && !linkedin) fail('contact', 'REQUIRED');
  return contact;
}

/**
 * The patch entries that remove the `clear` fields. A field both set and
 * cleared in one call is refused rather than silently picking one.
 */
export function clearedFieldsPatch(
  clear: readonly ClearableJobApplicationField[] | undefined,
  supplied: Record<string, unknown>,
): Partial<Record<ClearableJobApplicationField, undefined>> {
  const patch: Partial<Record<ClearableJobApplicationField, undefined>> = {};
  for (const field of clear ?? []) {
    if (supplied[field] !== undefined) fail(field, 'INVALID_VALUE');
    patch[field] = undefined;
  }
  return patch;
}

export function normalizeJobApplicationCreate(input: JobApplicationCreateFields): JobApplicationCreateFields {
  const normalized = {
    company: normalizeText(input.company, 'company', true),
    role: normalizeText(input.role, 'role', true),
    ...normalizeOptionalFields(input),
  };

  validateSalaryPair(normalized.salaryMin, normalized.salaryMax);
  return normalized;
}

export function normalizeJobApplicationUpdate(
  input: JobApplicationUpdateFields,
  existing: ExistingSalaryFields & { contact?: Contact },
): JobApplicationUpdateFields {
  // A partial contact edits only the parts it names; an empty string removes that part.
  const merged = input.contact === undefined ? input : { ...input, contact: { ...existing.contact, ...input.contact } };
  const normalized: JobApplicationUpdateFields = normalizeOptionalFields(merged);

  if (input.company !== undefined) normalized.company = normalizeText(input.company, 'company', true);
  if (input.role !== undefined) normalized.role = normalizeText(input.role, 'role', true);

  validateSalaryPair(normalized.salaryMin ?? existing.salaryMin, normalized.salaryMax ?? existing.salaryMax);
  return normalized;
}
