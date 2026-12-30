import type { DatabaseReader } from '../_generated/server';
import type { Doc, Id, TableNames } from '../_generated/dataModel';
import { normalizeEmail } from './utils';

/**
 * Inventory of every table for account erasure (GDPR art. 17) and data export
 * (art. 15/20). `accountData.ts` walks it in order; the inventory test fails when
 * a table, a `v.id('users')` field, an email field or a storage field is not
 * accounted for here, so a new table cannot silently escape delete or export.
 */

/** The account being erased or exported. Emails cover legacy and normalized forms. */
export interface AccountSubject {
  userId: Id<'users'>;
  emails: string[];
}

type FilterBuilder = {
  or(...conditions: unknown[]): unknown;
  eq(left: unknown, right: unknown): unknown;
  field(name: string): unknown;
};

type AnyQuery = {
  filter(predicate: (q: FilterBuilder) => unknown): AnyQuery;
  take(n: number): Promise<unknown[]>;
  paginate(opts: {
    numItems: number;
    cursor: string | null;
  }): Promise<{ page: unknown[]; isDone: boolean; continueCursor: string }>;
};

/** One way of finding the subject's rows in a table. */
export interface AccountSource {
  /** Field matched against the subject: the coverage test checks it exists. */
  field: string;
  by: 'userId' | 'email';
  find: (db: DatabaseReader, key: string, userId: Id<'users'>) => AnyQuery;
}

export type TablePolicy =
  | {
      /** Rows found by `sources` are exported and deleted with the account. */
      kind: 'erase';
      sources: AccountSource[];
      /** Storage fields (id or id array) whose blobs are exported and deleted with the row. */
      storageFields?: string[];
      /** Fields left out of the export: secrets, hashes, our prompts, other people's IDs. */
      omitFromExport?: string[];
      /**
       * Fields that may hold this user's ID on rows that belong to someone else
       * (the user as actor). Those rows are kept; once the user row is deleted
       * the value is an opaque ID of a deleted account. Value: why it is kept.
       */
      retainedRefs?: Record<string, string>;
      /** Email columns on rows found by userId: they always hold that user's own email. */
      emailOnOwnRow?: string[];
      /** Rows of a child table that must go with each deleted row. */
      cascade?: 'authSessions' | 'authAccounts';
      /** Smaller batches for large documents. */
      batchSize?: number;
    }
  | {
      /** Rows deleted through their parent row (`cascade`), never searched directly. */
      kind: 'cascade';
      parent: TableNames;
      reason: string;
    }
  | {
      /** Rows referencing the user are kept on purpose; nothing is exported. */
      kind: 'retain';
      retainedRefs: Record<string, string>;
      reason: string;
    }
  | {
      /** The table holds no data about an account. */
      kind: 'none';
      reason: string;
    };

const byIndex =
  (table: TableNames, index: string, field: string) =>
  (db: DatabaseReader, key: string): AnyQuery =>
    // Index names are checked by the inventory test against the real schema.
    (
      db.query(table) as unknown as {
        withIndex: (i: string, f: (q: { eq: (f: string, v: string) => unknown }) => unknown) => AnyQuery;
      }
    ).withIndex(index, (q) => q.eq(field, key));

const userSource = (table: TableNames, index: string, field = 'userId'): AccountSource => ({
  field,
  by: 'userId',
  find: byIndex(table, index, field),
});

/**
 * Rows matched by email. `unlinkedOnly` (tables that also carry a userId): a
 * row already linked to another account is that account's, even when the email
 * collides, so only unlinked rows or the subject's own match.
 */
const emailSource = (
  table: TableNames,
  index: string,
  field = 'email',
  { unlinkedOnly = false } = {},
): AccountSource => ({
  field,
  by: 'email',
  find: (db, key, userId) => {
    const query = byIndex(table, index, field)(db, key);
    return unlinkedOnly
      ? query.filter((q) => q.or(q.eq(q.field('userId'), undefined), q.eq(q.field('userId'), userId)))
      : query;
  },
});

const ACTOR_ID = 'Opaque ID of the acting account on a record owned by someone else (tenant or audit history).';

/**
 * Processing order. aiJobs go first so an in-flight job cannot persist a new
 * feature row after its job is gone; the users row goes last.
 */
export const ACCOUNT_DATA_POLICY = {
  // --- Sign-in and API access: revoked first, in the request transaction ---
  authSessions: { kind: 'erase', sources: [userSource('authSessions', 'userId')], cascade: 'authSessions' },
  authRefreshTokens: { kind: 'cascade', parent: 'authSessions', reason: 'Deleted with their session.' },
  authAccounts: {
    kind: 'erase',
    sources: [userSource('authAccounts', 'userIdAndProvider')],
    cascade: 'authAccounts',
    omitFromExport: ['secret'],
  },
  authVerificationCodes: { kind: 'cascade', parent: 'authAccounts', reason: 'Deleted with their account.' },
  authVerifiers: { kind: 'none', reason: 'Short-lived PKCE verifiers keyed by session, no account data.' },
  authRateLimits: {
    kind: 'erase',
    sources: [emailSource('authRateLimits', 'identifier', 'identifier')],
  },
  oauthTokens: {
    kind: 'erase',
    sources: [userSource('oauthTokens', 'by_user')],
    omitFromExport: ['accessTokenHash', 'refreshTokenHash', 'rotatedFrom'],
  },
  oauthAuthCodes: {
    kind: 'erase',
    sources: [userSource('oauthAuthCodes', 'by_user')],
    omitFromExport: ['codeHash', 'codeChallenge'],
  },
  oauthClients: { kind: 'none', reason: 'Registered MCP client apps, not linked to an account.' },
  oauthAuthRequests: { kind: 'none', reason: 'Pre-login authorize requests, not linked to an account.' },

  // --- AI pipeline (first, see above) ---
  aiJobs: {
    kind: 'erase',
    sources: [userSource('aiJobs', 'by_user')],
    storageFields: ['imageStorageIds'],
    omitFromExport: [
      'systemPrompt',
      'toolDefinition',
      'toolChoiceType',
      'toolChoiceName',
      'mcpContext',
      'persistContext',
    ],
    batchSize: 10,
  },
  aiUsageReservations: { kind: 'erase', sources: [userSource('aiUsageReservations', 'by_user_feature')] },

  // --- Career data ---
  cvRoasts: { kind: 'erase', sources: [userSource('cvRoasts', 'by_user')], storageFields: ['cvFileId'], batchSize: 50 },
  salaryAnalyses: { kind: 'erase', sources: [userSource('salaryAnalyses', 'by_user')] },
  linkedinReviews: { kind: 'erase', sources: [userSource('linkedinReviews', 'by_user')] },
  coverLetters: { kind: 'erase', sources: [userSource('coverLetters', 'by_user')], batchSize: 50 },
  generatedResumes: { kind: 'erase', sources: [userSource('generatedResumes', 'by_user')], batchSize: 50 },
  resumeDocuments: { kind: 'erase', sources: [userSource('resumeDocuments', 'by_user')], batchSize: 50 },
  resumeAssists: { kind: 'erase', sources: [userSource('resumeAssists', 'by_user_created')] },
  resumeMaterials: { kind: 'erase', sources: [userSource('resumeMaterials', 'by_user')], batchSize: 12 },
  mockInterviews: {
    kind: 'erase',
    sources: [userSource('mockInterviews', 'by_user')],
    storageFields: ['audioStorageId'],
    batchSize: 50,
  },
  voiceInterviewSessions: {
    kind: 'erase',
    sources: [userSource('voiceInterviewSessions', 'by_user_created')],
    batchSize: 50,
  },
  audioOwners: { kind: 'erase', sources: [userSource('audioOwners', 'by_user')], storageFields: ['storageId'] },
  jobApplications: { kind: 'erase', sources: [userSource('jobApplications', 'by_userId')] },
  // The job description and notes of each application (lib/jobApplicationDetails.ts).
  jobApplicationDetails: { kind: 'erase', sources: [userSource('jobApplicationDetails', 'by_userId')] },
  networkingContacts: { kind: 'erase', sources: [userSource('networkingContacts', 'by_user')] },
  jobFitResults: { kind: 'erase', sources: [userSource('jobFitResults', 'by_user_created')] },
  selfMaps: { kind: 'erase', sources: [userSource('selfMaps', 'by_user_created')] },
  targetRoles: { kind: 'erase', sources: [userSource('targetRoles', 'by_user')] },
  dailyOfferPicks: { kind: 'erase', sources: [userSource('dailyOfferPicks', 'by_user_day')] },
  onboardingDrafts: { kind: 'erase', sources: [userSource('onboardingDrafts', 'by_user')] },
  userProfiles: { kind: 'erase', sources: [userSource('userProfiles', 'by_user')] },
  jobSearchPreferences: {
    kind: 'erase',
    sources: [userSource('jobSearchPreferences', 'by_user')],
    // The address a reminder suppression came from: erased with the account's row.
    emailOnOwnRow: ['remindersSuppressedEmail'],
  },
  lauraCheckIns: { kind: 'erase', sources: [userSource('lauraCheckIns', 'by_user')] },
  coachingSessionRequests: {
    kind: 'erase',
    sources: [userSource('coachingSessionRequests', 'by_user')],
    retainedRefs: { completedBy: ACTOR_ID },
  },
  userAchievements: { kind: 'erase', sources: [userSource('userAchievements', 'by_user')] },
  userAcquisition: { kind: 'erase', sources: [userSource('userAcquisition', 'by_user')] },
  featureEvents: { kind: 'erase', sources: [userSource('featureEvents', 'by_user')] },
  userLimits: { kind: 'erase', sources: [userSource('userLimits', 'by_user')] },

  // --- Billing. Stripe keeps invoices and payments under the accounting duty
  // (Código de Comercio art. 30: 6 years); the app copies go. billingEvents
  // keep only pseudonymous IDs and amounts once rawPayload is stripped. ---
  stripeCustomers: { kind: 'erase', sources: [userSource('stripeCustomers', 'by_user')], emailOnOwnRow: ['email'] },
  billingSubscriptions: { kind: 'erase', sources: [userSource('billingSubscriptions', 'by_user')] },
  voucherRedemptions: { kind: 'erase', sources: [userSource('voucherRedemptions', 'by_user')] },
  purchaseConfirmations: {
    kind: 'retain',
    retainedRefs: {
      userId:
        'Opaque ID of the account that bought; kept with the billing records and points to no one once the account is deleted.',
    },
    reason:
      "Legal record of the purchase confirmation and the buyer's request to start right away (TRLGDCU art. 98.7-98.8): plan, locale, amount, dates and delivery status, no email address or name.",
  },
  withdrawalRequests: {
    kind: 'retain',
    retainedRefs: {
      userId:
        'Opaque ID of the account that withdrew; kept with the billing records and points to no one once the account is deleted.',
      resolvedBy: ACTOR_ID,
    },
    reason:
      'Legal record of a withdrawal and its refund (TRLGDCU arts. 102-108): plan, notice date, source, status, refund amount and acknowledgement delivery, no email address or name.',
  },
  timedLicenses: {
    kind: 'retain',
    retainedRefs: { createdBy: ACTOR_ID },
    reason: 'Talk licence made by an admin; holds no data about the people who redeem it.',
  },
  timedLicenseRedemptions: { kind: 'erase', sources: [userSource('timedLicenseRedemptions', 'by_user_endsAt')] },
  timedLicenseSeats: {
    kind: 'none',
    reason: 'Seat count of a talk licence; no data about the people who hold the seats.',
  },
  billingPaymentReversals: {
    kind: 'none',
    reason:
      'Refund and dispute marks keyed by pseudonymous Stripe IDs (session, PaymentIntent, subscription); no user or email field.',
  },
  billingEvents: {
    kind: 'retain',
    retainedRefs: {
      userId:
        'Opaque ID of the account an event was applied to; kept with the accounting ledger and points to no one once the account is deleted.',
    },
    reason:
      'Stripe event ledger kept for accounting and idempotency; personal data (rawPayload) is stripped after processing.',
  },

  // --- B2B: the user's own side goes; tenant records keep only an actor ID ---
  organizations: {
    kind: 'retain',
    retainedRefs: {
      createdBy: ACTOR_ID,
      ownerUserId: 'Only archived organizations: owners of an active one cannot delete their account.',
    },
    reason: 'Tenant record owned by the organization.',
  },
  organizationMemberships: {
    kind: 'erase',
    sources: [
      userSource('organizationMemberships', 'by_user'),
      emailSource('organizationMemberships', 'by_email_status', 'email', { unlinkedOnly: true }),
    ],
    omitFromExport: ['invitedBy', 'invitationEmailProviderId'],
    retainedRefs: { invitedBy: ACTOR_ID },
  },
  cohorts: {
    kind: 'retain',
    retainedRefs: { createdBy: ACTOR_ID },
    reason: 'Tenant record owned by the organization.',
  },
  cohortEnrollments: {
    kind: 'erase',
    sources: [
      userSource('cohortEnrollments', 'by_user'),
      emailSource('cohortEnrollments', 'by_email', 'email', { unlinkedOnly: true }),
    ],
    omitFromExport: ['invitedBy'],
    retainedRefs: { invitedBy: ACTOR_ID },
  },
  milestoneTemplates: {
    kind: 'retain',
    retainedRefs: { createdBy: ACTOR_ID, updatedBy: ACTOR_ID },
    reason: 'Tenant record owned by the organization.',
  },
  userMilestones: {
    kind: 'erase',
    sources: [userSource('userMilestones', 'by_user')],
    omitFromExport: ['updatedBy'],
    retainedRefs: { updatedBy: ACTOR_ID },
  },
  milestoneAuditEvents: {
    kind: 'erase',
    sources: [userSource('milestoneAuditEvents', 'by_user')],
    omitFromExport: ['actorUserId'],
    retainedRefs: { actorUserId: ACTOR_ID },
  },
  organizationProgressConsents: { kind: 'erase', sources: [userSource('organizationProgressConsents', 'by_user')] },
  organizationProgressPrivacyState: {
    kind: 'erase',
    sources: [userSource('organizationProgressPrivacyState', 'by_user')],
  },
  organizationProgressConsentEvents: {
    kind: 'erase',
    sources: [userSource('organizationProgressConsentEvents', 'by_user_at')],
  },
  organizationProgressReadAudit: {
    kind: 'erase',
    sources: [userSource('organizationProgressReadAudit', 'by_student_at', 'studentUserId')],
    // Same contract as organizationProgress.listMyReadAuditPage: no reader IDs.
    omitFromExport: ['readerMembershipId', 'readerUserId', 'readerMembershipAcceptedAt'],
    retainedRefs: { readerUserId: ACTOR_ID },
  },
  mcpAuditLog: {
    kind: 'retain',
    retainedRefs: {
      userId: ACTOR_ID,
      studentUserIds: 'Security audit of staff and B2B reads; IDs only, swept after 180 days.',
    },
    reason: 'Security audit trail with IDs only, deleted after 180 days (mcpAudit.cleanupOld).',
  },

  // --- Email-keyed rows ---
  newsletterSubscribers: { kind: 'erase', sources: [emailSource('newsletterSubscribers', 'by_email')] },
  newsletterConfirmTokens: {
    kind: 'erase',
    sources: [emailSource('newsletterConfirmTokens', 'by_email')],
    omitFromExport: ['token'],
  },
  newsletterUnsubscribeTokens: {
    kind: 'erase',
    // Job-search reminder tokens also carry the account they went to.
    sources: [
      userSource('newsletterUnsubscribeTokens', 'by_userId'),
      emailSource('newsletterUnsubscribeTokens', 'by_email', 'email', { unlinkedOnly: true }),
    ],
    omitFromExport: ['token'],
  },
  resourceDownloads: { kind: 'erase', sources: [emailSource('resourceDownloads', 'by_email')] },
  feedback: { kind: 'erase', sources: [emailSource('feedback', 'by_email')] },
  enterpriseLeads: { kind: 'erase', sources: [emailSource('enterpriseLeads', 'by_email')] },
  careerDiagnosticLeads: { kind: 'erase', sources: [emailSource('careerDiagnosticLeads', 'by_email')] },
  whitelistedEmails: { kind: 'erase', sources: [emailSource('whitelistedEmails', 'by_email')] },
  errorLogs: { kind: 'erase', sources: [userSource('errorLogs', 'by_user')] },

  // --- No account data ---
  resourceFiles: { kind: 'none', reason: 'Public downloadable resources.' },
  resourceDownloadCounts: { kind: 'none', reason: 'Download count per public resource; no data about who downloaded.' },
  newsletterEditions: { kind: 'none', reason: 'Editorial content.' },
  settings: { kind: 'none', reason: 'App configuration.' },
  newsletterAutomations: { kind: 'none', reason: 'App configuration (admin-set newsletter automations).' },
  opsHealth: { kind: 'none', reason: 'Operational health checks (Resend key status), no personal data.' },
  opsAlerts: { kind: 'none', reason: 'Ops alert dedupe keys (edition ids and states), no personal data.' },
  scheduledInactiveRuns: {
    kind: 'none',
    reason: 'Admin-scheduled inactive-rule runs: edition ids and state, no personal data.',
  },
  newsletterWebhookEvents: { kind: 'none', reason: 'Webhook dedupe keys: event type and Resend email id, no email.' },
  staff: { kind: 'none', reason: 'Landing-page testimonials managed by admins.' },
  tableCounts: { kind: 'none', reason: 'Aggregated counters; per-user keys are removed by the erasure.' },
  ipRateLimits: { kind: 'none', reason: 'IP windows swept hourly.' },
  funnelDailyCounts: { kind: 'none', reason: 'Anonymous per-day funnel counters; no user, email or IP.' },
  featureEventDailyCounts: {
    kind: 'none',
    reason: 'Anonymous per-day feature funnel counters; no user, email or IP.',
  },
  diagnosticFunnelDailyCounts: {
    kind: 'none',
    reason: 'Anonymous per-day diagnostic funnel counters by traffic source; no user, email, IP or answers.',
  },
  funnelPurchaseMarks: {
    kind: 'none',
    reason: 'Purchase dedupe keys (Stripe checkout session IDs only), swept after 90 days.',
  },
  aiSpendDaily: {
    kind: 'retain',
    retainedRefs: {
      userId:
        'Opaque ID on a per-day AI cost row (tokens and USD only); once the account is deleted it points to no one.',
    },
    reason: 'AI spend ledger for cost alerts; holds no content, email or career data.',
  },
  ttsCache: { kind: 'none', reason: 'Synthesized public interview questions.' },
  jobPostings: { kind: 'none', reason: 'Public job ads from employer ATS boards.' },
  jobPostingDetails: { kind: 'none', reason: 'Descriptions of public job ads.' },
  asrEvalSamples: { kind: 'none', reason: 'Admin ASR evaluation samples.' },

  // --- Last: the account row itself ---
  users: {
    kind: 'erase',
    sources: [],
    storageFields: ['profileImageId'],
  },
} satisfies Record<TableNames, TablePolicy>;

export type AccountTable = keyof typeof ACCOUNT_DATA_POLICY;

/**
 * Persisted cursor ordinals, not object insertion order. Append new tables;
 * never reorder or reuse a retired slot. Null slots retain their protocol ID
 * without a schema definition or query. The users row is handled last by the
 * walker even when new tables are appended after its original ordinal.
 */
export const ACCOUNT_TABLES: readonly (AccountTable | null)[] = [
  'authSessions',
  'authRefreshTokens',
  'authAccounts',
  'authVerificationCodes',
  'authVerifiers',
  'authRateLimits',
  'oauthTokens',
  'oauthAuthCodes',
  'oauthClients',
  'oauthAuthRequests',
  'aiJobs',
  'aiUsageReservations',
  'cvRoasts',
  'salaryAnalyses',
  'linkedinReviews',
  'coverLetters',
  'generatedResumes',
  'resumeDocuments',
  'resumeAssists',
  'resumeMaterials',
  'mockInterviews',
  'voiceInterviewSessions',
  'audioOwners',
  'jobApplications',
  'networkingContacts',
  'jobFitResults',
  'selfMaps',
  'targetRoles',
  'dailyOfferPicks',
  'onboardingDrafts',
  'userProfiles',
  'jobSearchPreferences',
  'lauraCheckIns',
  'coachingSessionRequests',
  'userAchievements',
  'userAcquisition',
  'featureEvents',
  'userLimits',
  'stripeCustomers',
  'billingSubscriptions',
  'voucherRedemptions',
  'billingPaymentReversals',
  'billingEvents',
  'organizations',
  'organizationMemberships',
  'cohorts',
  'cohortEnrollments',
  'milestoneTemplates',
  'userMilestones',
  'milestoneAuditEvents',
  'organizationProgressConsents',
  'organizationProgressPrivacyState',
  'organizationProgressConsentEvents',
  'organizationProgressReadAudit',
  'mcpAuditLog',
  'newsletterSubscribers',
  'newsletterConfirmTokens',
  'newsletterUnsubscribeTokens',
  'resourceDownloads',
  'feedback',
  'enterpriseLeads',
  'careerDiagnosticLeads',
  'whitelistedEmails',
  null,
  'errorLogs',
  null,
  'resourceFiles',
  'newsletterEditions',
  'settings',
  'staff',
  'tableCounts',
  'ipRateLimits',
  'funnelDailyCounts',
  'featureEventDailyCounts',
  'diagnosticFunnelDailyCounts',
  'funnelPurchaseMarks',
  'aiSpendDaily',
  'ttsCache',
  'jobPostings',
  'jobPostingDetails',
  'asrEvalSamples',
  'users',
  'timedLicenseRedemptions',
  'timedLicenses',
  'purchaseConfirmations',
  'withdrawalRequests',
  'newsletterAutomations',
  'newsletterWebhookEvents',
  'opsHealth',
  'scheduledInactiveRuns',
  'opsAlerts',
  'jobApplicationDetails',
  'timedLicenseSeats',
  'resourceDownloadCounts',
];

export function policyFor(table: AccountTable): TablePolicy {
  return ACCOUNT_DATA_POLICY[table] as TablePolicy;
}

/** Storage IDs held by `doc` in the policy's storage fields. */
export function storageIdsOf(policy: TablePolicy, doc: Record<string, unknown>): Id<'_storage'>[] {
  if (policy.kind !== 'erase') return [];
  return (policy.storageFields ?? []).flatMap((field) => {
    const value = doc[field];
    if (Array.isArray(value)) return value as Id<'_storage'>[];
    return typeof value === 'string' ? [value as Id<'_storage'>] : [];
  });
}

/** Export projection: drop secrets and other people's IDs. */
export function exportProjection(policy: TablePolicy, doc: Record<string, unknown>): Record<string, unknown> {
  if (policy.kind !== 'erase') return {};
  const omit = new Set([...(policy.omitFromExport ?? []), ...Object.keys(policy.retainedRefs ?? {})]);
  return Object.fromEntries(Object.entries(doc).filter(([key]) => !omit.has(key)));
}

export function subjectKeys(source: AccountSource, subject: AccountSubject): string[] {
  return source.by === 'userId' ? [subject.userId] : subject.emails;
}

export type AnyDoc = Doc<TableNames>;

/** The word that confirms a deletion besides the account email (any case). */
export const DELETE_CONFIRMATION_WORD = 'ELIMINAR';

/** Shared by the profile dialog and `accountData.deleteMyAccount`. */
export function confirmationMatches(confirmation: string, email: string | undefined): boolean {
  const typed = confirmation.trim();
  if (typed.toUpperCase() === DELETE_CONFIRMATION_WORD) return true;
  return !!email && typed.length > 0 && normalizeEmail(typed) === normalizeEmail(email);
}
