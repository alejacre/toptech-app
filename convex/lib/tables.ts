import type { Doc, Id, TableNames } from '../_generated/dataModel';

/**
 * Lifecycle facts of every table, in one place: which fields hold storage
 * blobs, whether rows link to a job application (and which prep step they
 * satisfy), how `tableCounts` counts them, how long the sweeps keep them and
 * how many fit one transaction. Account erasure and export keep their own
 * policy in `lib/accountData.ts`; `tests/unit/convex/table-registry.test.ts`
 * checks this registry against that policy and against `schema.ts` field by
 * field, so a new table, storage field or job link fails a test until it is
 * declared here.
 */

/** Steps of an application's prep checklist; a linked row of a prep table ticks its step. */
export type PrepStep = 'cvRoast' | 'coverLetter' | 'salary' | 'mockInterview' | 'resume';

export interface TableFacts {
  /** Fields holding a `_storage` id or an array of them. */
  storageFields?: readonly string[];
  /**
   * The row may carry `jobApplicationId`. A prep step means the row counts for
   * that step of the application's checklist (and the dangling-link repair
   * covers it); `context` means the link only gives the row its context;
   * `part` means the row is part of the application itself and is deleted
   * with it.
   */
  jobApplicationLink?: PrepStep | 'context' | 'part';
  /**
   * Maintained in `tableCounts`: `total` keeps one counter, `perUser` also one
   * per owner (`countKey`). `countsRow` excludes rows the writers never count.
   */
  counted?: { scope: 'total' | 'perUser'; countsRow?: (row: Record<string, unknown>) => boolean };
  /**
   * A per-owner running sum in `tableCounts` (`countKey(key, userId)`): the
   * writers add `valueOf(row)` once, when the row's value becomes final, and
   * deleting the row takes it out again (`decrementCounts`).
   */
  summed?: { key: string; valueOf: (row: Record<string, unknown>) => number };
  /** Days a sweep keeps a row (convex/retention.ts runs the sweeps). */
  retentionDays?: number;
  /** Rows per transaction when scanning or deleting: large documents need fewer. */
  batchSize?: number;
  /** Rows that let someone sign in or call the API: account deletion erases them in the request itself. */
  grantsAccess?: true;
}

const perUser = { scope: 'perUser' } as const;

/** `tableCounts` key family of each user's lifetime settled voice seconds. */
export const VOICE_CHARGED_SECONDS = 'voiceChargedSeconds';
/** Set once `dataMaintenance.backfillVoiceChargedSeconds` has counted every call settled before the counter. */
export const VOICE_CHARGED_SECONDS_SEEDED = `${VOICE_CHARGED_SECONDS}:seeded`;

/** A settled call's seconds, once its settlement added them (`countedInChargedSeconds`). */
const voiceChargedSeconds = {
  key: VOICE_CHARGED_SECONDS,
  valueOf: (row: Record<string, unknown>) =>
    row.countedInChargedSeconds === true && typeof row.usedSeconds === 'number' ? row.usedSeconds : 0,
};

export const TABLES = {
  authSessions: { grantsAccess: true },
  authRefreshTokens: {},
  authAccounts: { grantsAccess: true },
  authVerificationCodes: {},
  authVerifiers: {},
  authRateLimits: {},
  oauthTokens: { grantsAccess: true },
  oauthAuthCodes: { grantsAccess: true },
  oauthClients: {},
  oauthAuthRequests: {},
  // Large prompts and results: ten maximum-size documents stay below the 16 MiB
  // transaction read limit. A job cannot stay pending for a year (failStuckJobs);
  // the sweep only takes finished ones.
  aiJobs: { storageFields: ['imageStorageIds'], retentionDays: 365, batchSize: 10 },
  aiUsageReservations: {},
  cvRoasts: { storageFields: ['cvFileId'], jobApplicationLink: 'cvRoast', counted: perUser, batchSize: 50 },
  salaryAnalyses: { jobApplicationLink: 'salary', counted: perUser },
  linkedinReviews: { counted: perUser },
  coverLetters: { jobApplicationLink: 'coverLetter', counted: perUser, batchSize: 50 },
  generatedResumes: { jobApplicationLink: 'resume', counted: perUser, batchSize: 50 },
  resumeDocuments: { jobApplicationLink: 'resume', counted: perUser, batchSize: 50 },
  // One row per delivered Mi CV assist; a CV extraction is recorded too but is no use (billing skips it too).
  resumeAssists: { counted: { scope: 'perUser', countsRow: (row) => row.kind !== 'extract' } },
  resumeMaterials: { batchSize: 12 },
  mockInterviews: {
    storageFields: ['audioStorageId'],
    jobApplicationLink: 'mockInterview',
    counted: perUser,
    batchSize: 50,
  },
  voiceInterviewSessions: { jobApplicationLink: 'context', batchSize: 50, summed: voiceChargedSeconds },
  audioOwners: { storageFields: ['storageId'] },
  jobApplications: {},
  // The application's large text (lib/jobApplicationDetails.ts): one row per application, gone with it.
  jobApplicationDetails: { jobApplicationLink: 'part' },
  networkingContacts: {},
  jobFitResults: { jobApplicationLink: 'context', counted: perUser },
  selfMaps: { counted: perUser },
  targetRoles: {},
  dailyOfferPicks: { jobApplicationLink: 'context', retentionDays: 180 },
  onboardingDrafts: {},
  userProfiles: {},
  jobSearchPreferences: {},
  lauraCheckIns: { jobApplicationLink: 'context' },
  coachingSessionRequests: {},
  userAchievements: {},
  userAcquisition: {},
  featureEvents: { retentionDays: 180 },
  userLimits: {},
  stripeCustomers: {},
  billingSubscriptions: {},
  voucherRedemptions: {},
  purchaseConfirmations: {},
  withdrawalRequests: {},
  timedLicenses: {},
  timedLicenseRedemptions: {},
  timedLicenseSeats: {},
  billingPaymentReversals: {},
  // Only the raw Stripe body of an event that failed or never finished goes; the row stays.
  billingEvents: { retentionDays: 30 },
  organizations: {},
  organizationMemberships: {},
  cohorts: {},
  cohortEnrollments: {},
  milestoneTemplates: {},
  userMilestones: {},
  milestoneAuditEvents: {},
  organizationProgressConsents: {},
  organizationProgressPrivacyState: {},
  organizationProgressConsentEvents: {},
  organizationProgressReadAudit: {},
  mcpAuditLog: {},
  newsletterSubscribers: {},
  newsletterConfirmTokens: {},
  newsletterUnsubscribeTokens: {},
  resourceDownloads: { counted: { scope: 'total' }, retentionDays: 730 },
  feedback: { retentionDays: 730 },
  enterpriseLeads: { retentionDays: 730 },
  // Career diagnostic submissions (/diagnostico), counted from submission.
  careerDiagnosticLeads: { retentionDays: 730 },
  whitelistedEmails: {},
  errorLogs: { retentionDays: 90 },
  resourceFiles: { storageFields: ['fileId'] },
  resourceDownloadCounts: {},
  newsletterEditions: {},
  newsletterAutomations: {},
  // One row per health check (convex/resendHealth.ts); no personal data.
  opsHealth: {},
  // Admin-scheduled inactive-rule runs (convex/newsletterCampaign.ts scheduleInactiveRun); no personal data.
  scheduledInactiveRuns: {},
  // What the campaign watch already alerted (convex/campaignWatch.ts); no personal data.
  opsAlerts: {},
  // Resend webhook dedupe keys and parked events (convex/resendWebhook.ts pruneEvents).
  newsletterWebhookEvents: { retentionDays: 30 },
  settings: {},
  staff: {},
  tableCounts: {},
  ipRateLimits: {},
  funnelDailyCounts: {},
  featureEventDailyCounts: {},
  diagnosticFunnelDailyCounts: {},
  funnelPurchaseMarks: { retentionDays: 90 },
  aiSpendDaily: {},
  ttsCache: { storageFields: ['audioStorageId'] },
  // Closed postings only, counted from when the board last listed them.
  jobPostings: { retentionDays: 30 },
  jobPostingDetails: {},
  asrEvalSamples: { storageFields: ['audioStorageId'] },
  users: {
    storageFields: ['profileImageId'],
    // The signup path counts an account once its email is verified.
    counted: { scope: 'total', countsRow: (row) => row.signupPendingVerification !== true },
  },
} as const satisfies Record<TableNames, TableFacts>;

type Registry = typeof TABLES;
type TablesWith<K extends keyof TableFacts> = {
  [T in TableNames]: Registry[T] extends Record<K, unknown> ? T : never;
}[TableNames];

export type StorageTable = TablesWith<'storageFields'>;
export type CountedTable = TablesWith<'counted'>;
export type JobLinkedTable = TablesWith<'jobApplicationLink'>;
export type PrepTable = {
  [T in JobLinkedTable]: Registry[T]['jobApplicationLink'] extends PrepStep ? T : never;
}[JobLinkedTable];

function tablesWhere<T extends TableNames>(pick: (facts: TableFacts) => boolean): T[] {
  return (Object.keys(TABLES) as TableNames[]).filter((table) => pick(factsOf(table))) as T[];
}

export function factsOf(table: TableNames): TableFacts {
  return TABLES[table] as TableFacts;
}

export const STORAGE_TABLES = tablesWhere<StorageTable>((facts) => facts.storageFields !== undefined);
export const COUNTED_TABLES = tablesWhere<CountedTable>((facts) => facts.counted !== undefined);
export const SUMMED_TABLES = tablesWhere((facts) => facts.summed !== undefined);
export const ACCESS_TABLES = tablesWhere((facts) => facts.grantsAccess === true);
const IS_PREP_STEP: Record<string, boolean> = {
  cvRoast: true,
  coverLetter: true,
  salary: true,
  mockInterview: true,
  resume: true,
} satisfies Record<PrepStep, true>;

export const PREP_TABLES = tablesWhere<PrepTable>(
  (facts) => facts.jobApplicationLink !== undefined && IS_PREP_STEP[facts.jobApplicationLink] === true,
);

/** The checklist step a prep table's linked rows tick. */
export function prepStepOf(table: PrepTable): PrepStep {
  return factsOf(table).jobApplicationLink as PrepStep;
}

/** Rows per transaction for `table`, or `fallback` for tables with small rows. */
export function batchSizeOf(table: TableNames, fallback: number): number {
  return factsOf(table).batchSize ?? fallback;
}

export function retentionDaysOf(table: TableNames): number {
  const days = factsOf(table).retentionDays;
  if (days === undefined) throw new Error(`${table} has no retention period`);
  return days;
}

/** Storage ids `row` holds in its table's storage fields. */
export function storageIdsIn(table: TableNames, row: Record<string, unknown>): Id<'_storage'>[] {
  return (factsOf(table).storageFields ?? []).flatMap((field) => {
    const value = row[field];
    if (Array.isArray(value)) return value as Id<'_storage'>[];
    return typeof value === 'string' ? [value as Id<'_storage'>] : [];
  });
}

const PER_USER_INFIX = ':user:';

/** The `tableCounts.tableName` key of a table's counter, or of one owner's when `userId` is given. */
export function countKey(table: string, userId?: Id<'users'> | string): string {
  return userId === undefined ? table : `${table}${PER_USER_INFIX}${userId}`;
}

/** Prefix shared by every per-owner counter of `table`. */
export function perUserCountPrefix(table: string): string {
  return `${table}${PER_USER_INFIX}`;
}

/** Whether the writers count `row` in its table's counters. */
export function isCountedRow(table: CountedTable, row: Doc<CountedTable> | Record<string, unknown>): boolean {
  const counted = factsOf(table).counted;
  return !!counted && (counted.countsRow?.(row as Record<string, unknown>) ?? true);
}
