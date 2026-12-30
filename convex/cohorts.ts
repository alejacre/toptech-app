import { ConvexError, v } from 'convex/values';
import { makeFunctionReference, paginationOptsValidator } from 'convex/server';
import { action, internalMutation, internalQuery, mutation, query } from './_generated/server';
import type { Id } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { consumeWindowRow } from './lib/rateLimit';
import {
  hasActiveStudentMembership,
  institutionalReaderMembership,
  isOrganizationActive,
  MEMBERSHIP_PROBE_ROWS,
  probeMembership,
  requireCohortAccess,
  requireOrganizationRole,
} from './lib/organizationAuth';
import { type B2bReaderRole } from './lib/organizationRules';
import { cohortStatusValidator, type CohortStatus } from './lib/organizationValidators';
import { hasEffectiveOrganizationProgressConsent } from './lib/organizationProgressConsent';
import { requireOrganizationProgressFeatureEnabled } from './lib/organizationProgressFeature';
import {
  ORGANIZATION_PROGRESS_CONSENT_VERSION,
  type OrganizationProgressScope,
} from '../src/lib/constants/organization-progress';
import {
  getStudentAttention,
  loadStudentProgressReportRows,
  STUDENT_REPORT_ACTIVITY_LIMIT,
  STUDENT_REPORT_DOCUMENTS_PER_STUDENT,
  STUDENT_REPORT_MAX_USERS,
  STUDENT_REPORT_QUERIES_PER_STUDENT,
  type StudentAttention,
  type StudentProgressReportRow,
} from './lib/studentProgressReport';

function cleanName(name: string): string {
  const value = name.trim();
  if (value.length < 2 || value.length > 120) {
    throw new ConvexError('Cohort name must be between 2 and 120 characters');
  }
  return value;
}

function assertDates(startsAt: number | undefined, endsAt: number | undefined): void {
  if (startsAt !== undefined && endsAt !== undefined && endsAt < startsAt) {
    throw new ConvexError('Cohort end date must be after its start date');
  }
}

export const create = mutation({
  args: {
    organizationId: v.id('organizations'),
    name: v.string(),
    startsAt: v.optional(v.number()),
    endsAt: v.optional(v.number()),
  },
  handler: async (ctx, { organizationId, name, startsAt, endsAt }) => {
    const { userId, organization } = await requireOrganizationRole(ctx, organizationId, ['org_admin']);
    if (!isOrganizationActive(organization)) throw new ConvexError('Organization is archived');
    assertDates(startsAt, endsAt);
    const now = Date.now();
    return ctx.db.insert('cohorts', {
      organizationId,
      name: cleanName(name),
      status: 'draft',
      startsAt,
      endsAt,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const getById = query({
  args: { cohortId: v.id('cohorts') },
  handler: async (ctx, { cohortId }) => {
    const { cohort } = await requireCohortAccess(ctx, cohortId);
    return cohort;
  },
});

export const listForOrganization = query({
  args: { organizationId: v.id('organizations') },
  handler: async (ctx, { organizationId }) => {
    const { userId, membership } = await requireOrganizationRole(ctx, organizationId, [
      'org_admin',
      'coordinator',
      'student',
    ]);
    if (membership.role !== 'student') {
      return ctx.db
        .query('cohorts')
        .withIndex('by_organization', (q) => q.eq('organizationId', organizationId))
        .collect();
    }

    const enrollments = await ctx.db
      .query('cohortEnrollments')
      .withIndex('by_organization_user', (q) => q.eq('organizationId', organizationId).eq('userId', userId))
      .collect();
    const visible = enrollments.filter((row) => ['active', 'completed'].includes(row.status));
    return Promise.all(visible.map((row) => ctx.db.get(row.cohortId))).then((rows) =>
      rows.filter((row): row is NonNullable<typeof row> => row !== null && row.organizationId === organizationId),
    );
  },
});

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    const enrollments = await ctx.db
      .query('cohortEnrollments')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();
    const visible = [];
    for (const enrollment of enrollments) {
      if (!['active', 'completed'].includes(enrollment.status)) continue;
      const cohort = await ctx.db.get(enrollment.cohortId);
      if (!cohort || cohort.organizationId !== enrollment.organizationId) continue;
      const memberships = await ctx.db
        .query('organizationMemberships')
        .withIndex('by_organization_user', (q) =>
          q.eq('organizationId', enrollment.organizationId).eq('userId', userId),
        )
        .collect();
      if (memberships.some((membership) => membership.status === 'active' && membership.role === 'student')) {
        visible.push({ enrollment, cohort });
      }
    }
    return visible;
  },
});

const COHORT_PROGRESS_MAX_PAGE_SIZE = STUDENT_REPORT_MAX_USERS;
const COHORT_PROGRESS_ENROLLMENT_BYTES_LIMIT = 256 * 1024;
const COHORT_PROGRESS_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const COHORT_PROGRESS_RATE_LIMIT_MAX_REQUESTS = 6;
const COHORT_PROGRESS_RATE_LIMIT_ENDPOINT = 'cohorts:getProgressReport';
/** Every identity/index ambiguity probe reads at most as many rows as a membership probe. */
const AMBIGUITY_PROBE_DOCUMENTS = MEMBERSHIP_PROBE_ROWS;
/** The rate-limit transaction also fails closed if its supposedly unique row is duplicated. */
const RATE_LIMIT_DOCUMENTS = 2;
/**
 * Scopes covered by every cohort progress row. Coordinators need an effective
 * student consent covering all of them; org_admins are role-exempt by product
 * decision. Milestone data is not part of this report.
 */
const COHORT_PROGRESS_REPORT_SCOPES = [
  'journey_progress',
  'tool_activity',
  'application_progress',
] as const satisfies readonly OrganizationProgressScope[];
/** Consent row page (up to 2 detects ambiguity) plus the privacy-state row. */
const CONSENT_DOCUMENTS_PER_STUDENT = 3;
/** Finalize re-derives caller: cohort + organization + up to 2 caller memberships. */
const FINALIZE_BASE_DOCUMENTS = 2 + AMBIGUITY_PROBE_DOCUMENTS;

type DbCtx = MutationCtx | QueryCtx;
type CohortProgressEnrollmentStatus = 'active' | 'completed';
type CohortProgressConsentPolicy = 'org_admin_role_exempt' | 'coordinator_consent_required';
type StudentMetricsCompleteness = 'withheld' | 'incomplete' | 'truncated' | 'complete' | 'empty';

type CohortProgressEnrollment = {
  enrollmentId: Id<'cohortEnrollments'>;
  userId: Id<'users'>;
  status: CohortProgressEnrollmentStatus;
  enrolledAt: number | null;
  progressAuthorized: boolean;
};

type CohortProgressScope = {
  organizationId: Id<'organizations'>;
  organizationName: string;
  cohortId: Id<'cohorts'>;
  cohortName: string;
  cohortStatus: CohortStatus;
  role: B2bReaderRole;
  enrollments: CohortProgressEnrollment[];
  scannedCount: number;
  excludedUnlinkedCount: number;
  excludedMembershipCount: number;
  consentRequiredCount: number;
  consentIneligibleCount: number;
  continueCursor: string;
  isDone: boolean;
  pageStatus: 'SplitRecommended' | 'SplitRequired' | null;
};

type CohortStudentProgressRow = StudentProgressReportRow & {
  enrollmentId: Id<'cohortEnrollments'>;
  enrollmentStatus: CohortProgressEnrollmentStatus;
  enrolledAt: number | null;
  attention: StudentAttention;
};

function getScannedStudentMetricsCompleteness(
  withheldCount: number,
  missingUsers: number,
  rows: CohortStudentProgressRow[],
): StudentMetricsCompleteness {
  if (withheldCount > 0) return 'withheld';
  if (missingUsers > 0) return 'incomplete';
  if (rows.some((row) => row.dataCompleteness === 'truncated')) return 'truncated';
  return 'complete';
}

function getReturnedStudentMetricsCompleteness(
  withheldCount: number,
  readRows: CohortStudentProgressRow[],
  returnedRows: CohortStudentProgressRow[],
): StudentMetricsCompleteness {
  if (returnedRows.length === 0) {
    return readRows.length === 0 && withheldCount > 0 ? 'withheld' : 'empty';
  }
  if (returnedRows.some((row) => row.dataCompleteness === 'truncated')) return 'truncated';
  return 'complete';
}

const resolveCohortProgressReportScopeRef = makeFunctionReference<
  'query',
  {
    cohortId: Id<'cohorts'>;
    enrollmentStatus: CohortProgressEnrollmentStatus;
    paginationOpts: {
      numItems: number;
      cursor: string | null;
      maximumRowsRead: number;
      maximumBytesRead: number;
    };
  },
  CohortProgressScope
>('cohorts:resolveCohortProgressReportScope');
const finalizeCohortProgressReportRef = makeFunctionReference<
  'mutation',
  {
    cohortId: Id<'cohorts'>;
    readerRole: B2bReaderRole;
    enrollmentStatus: CohortProgressEnrollmentStatus;
    studentUserIds: Id<'users'>[];
  },
  { readAt: number; auditedStudentReads: number }
>('cohorts:finalizeCohortProgressReport');
const checkCohortProgressReportRateLimitRef = makeFunctionReference<
  'mutation',
  { cohortId: Id<'cohorts'> },
  { allowed: boolean; remaining: number; resetTime: number }
>('cohorts:checkCohortProgressReportRateLimit');

/**
 * Derives the institutional reader for a cohort progress read. Mirrors the
 * `organizationProgress.requireInstitutionalReader` contract: active
 * organization, exactly one active membership, and an institutional role.
 * Callers never supply organization, role, or student identity.
 */
async function requireCohortInstitutionalReader(ctx: DbCtx, cohortId: Id<'cohorts'>) {
  const callerId = await requireAuthenticatedUser(ctx);
  const cohort = await ctx.db.get(cohortId);
  if (!cohort) throw new ConvexError('Cohort not found');
  const organization = await ctx.db.get(cohort.organizationId);
  if (!organization) throw new ConvexError('Organization not found');
  if (!isOrganizationActive(organization)) throw new ConvexError('Organization is archived');

  // Any second membership row, even an inactive one, is a state this read refuses.
  const reader = await institutionalReaderMembership(ctx, cohort.organizationId, callerId, 'all');
  if (!reader.ok) {
    throw new ConvexError(
      reader.reason === 'role' ? 'Insufficient organization role' : 'Not authorized for this cohort',
    );
  }

  return { callerId, cohort, organization, membership: reader.membership, role: reader.role };
}

/**
 * Atomically enforces a fixed per-reader + cohort window before any report
 * scope or progress documents are loaded. Identity and limits are server
 * derived; the public action supplies only the cohort resource it is reading.
 */
export const checkCohortProgressReportRateLimit = internalMutation({
  args: { cohortId: v.id('cohorts') },
  returns: v.object({
    allowed: v.boolean(),
    remaining: v.number(),
    resetTime: v.number(),
  }),
  handler: async (ctx, { cohortId }) => {
    requireOrganizationProgressFeatureEnabled();
    const readerId = await requireAuthenticatedUser(ctx);
    const readerKey = `reader:${readerId}`;
    const endpoint = `${COHORT_PROGRESS_RATE_LIMIT_ENDPOINT}:${cohortId}`;
    const rows = await ctx.db
      .query('ipRateLimits')
      .withIndex('by_ip_endpoint', (q) => q.eq('ip', readerKey).eq('endpoint', endpoint))
      .take(AMBIGUITY_PROBE_DOCUMENTS);
    if (rows.length > 1) {
      throw new ConvexError('Ambiguous cohort progress rate limit state');
    }

    const now = Date.now();
    const existing = rows[0];
    if (
      existing &&
      (!Number.isSafeInteger(existing.count) ||
        existing.count < 0 ||
        !Number.isFinite(existing.windowStart) ||
        existing.windowStart > now)
    ) {
      throw new ConvexError('Invalid cohort progress rate limit state');
    }

    return consumeWindowRow(ctx, existing ?? null, {
      key: readerKey,
      endpoint,
      limit: COHORT_PROGRESS_RATE_LIMIT_MAX_REQUESTS,
      windowMs: COHORT_PROGRESS_RATE_LIMIT_WINDOW_MS,
    });
  },
});

/**
 * A coordinator progress read follows the reviewed consent contract of
 * `organizationProgress.readForOrganization`: it only covers active cohorts
 * and active enrollments. Completed-enrollment pages stay structural for
 * coordinators and are counted as consent-ineligible.
 */
function isCoordinatorConsentEligiblePage(
  cohortStatus: CohortStatus,
  enrollmentStatus: CohortProgressEnrollmentStatus,
): boolean {
  return cohortStatus === 'active' && enrollmentStatus === 'active';
}

/**
 * Resolves the complete authorization and enrollment page for a cohort report.
 * The public action never accepts organization, role, or student IDs.
 */
export const resolveCohortProgressReportScope = internalQuery({
  args: {
    cohortId: v.id('cohorts'),
    enrollmentStatus: v.union(v.literal('active'), v.literal('completed')),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { cohortId, enrollmentStatus, paginationOpts }): Promise<CohortProgressScope> => {
    requireOrganizationProgressFeatureEnabled();
    const { cohort, organization, role } = await requireCohortInstitutionalReader(ctx, cohortId);

    const page = await ctx.db
      .query('cohortEnrollments')
      .withIndex('by_cohort_status', (q) => q.eq('cohortId', cohortId).eq('status', enrollmentStatus))
      .order('asc')
      .paginate(paginationOpts);
    if (page.pageStatus === 'SplitRequired') {
      throw new ConvexError('Cohort enrollment page exceeded the read limit');
    }

    const coordinatorConsentEligiblePage = isCoordinatorConsentEligiblePage(cohort.status, enrollmentStatus);
    const enrollments: CohortProgressEnrollment[] = [];
    const seenStudentUserIds = new Set<string>();
    let excludedUnlinkedCount = 0;
    let excludedMembershipCount = 0;
    let consentRequiredCount = 0;
    let consentIneligibleCount = 0;
    for (const enrollment of page.page) {
      if (enrollment.organizationId !== cohort.organizationId) {
        throw new ConvexError('Invalid cross-tenant enrollment');
      }
      if (!enrollment.userId) {
        excludedUnlinkedCount++;
        continue;
      }

      const studentUserKey = enrollment.userId.toString();
      if (seenStudentUserIds.has(studentUserKey)) {
        throw new ConvexError('Ambiguous cohort enrollment state');
      }
      seenStudentUserIds.add(studentUserKey);

      const studentProbe = await probeMembership(ctx, cohort.organizationId, enrollment.userId, 'all');
      if (studentProbe.state === 'ambiguous') {
        throw new ConvexError('Ambiguous student membership state');
      }
      if (studentProbe.state === 'none' || studentProbe.membership.status !== 'active') {
        excludedMembershipCount++;
        continue;
      }
      if (studentProbe.membership.role !== 'student') {
        throw new ConvexError('Invalid student membership state');
      }

      // org_admin is role-exempt from consent; coordinators are gated on a
      // server-resolved effective consent covering every report scope.
      let progressAuthorized = true;
      if (role === 'coordinator') {
        if (!coordinatorConsentEligiblePage) {
          progressAuthorized = false;
          consentIneligibleCount++;
        } else if (
          !(await hasEffectiveOrganizationProgressConsent(
            ctx,
            enrollment.userId,
            cohort.organizationId,
            COHORT_PROGRESS_REPORT_SCOPES,
          ))
        ) {
          progressAuthorized = false;
          consentRequiredCount++;
        }
      }

      enrollments.push({
        enrollmentId: enrollment._id,
        userId: enrollment.userId,
        status: enrollmentStatus,
        enrolledAt: enrollment.enrolledAt ?? null,
        progressAuthorized,
      });
    }

    return {
      organizationId: organization._id,
      organizationName: organization.name,
      cohortId: cohort._id,
      cohortName: cohort.name,
      cohortStatus: cohort.status,
      role,
      enrollments,
      scannedCount: page.page.length,
      excludedUnlinkedCount,
      excludedMembershipCount,
      consentRequiredCount,
      consentIneligibleCount,
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      pageStatus: page.pageStatus ?? null,
    };
  },
});

/**
 * Re-authorizes the read after progress rows were loaded and records the
 * institutional read audit in the same transaction. If the caller lost
 * authorization or a student consent was revoked while progress rows were
 * being read, this throws, the action fails, the result is discarded, and no
 * audit row is written.
 */
export const finalizeCohortProgressReport = internalMutation({
  args: {
    cohortId: v.id('cohorts'),
    readerRole: v.union(v.literal('org_admin'), v.literal('coordinator')),
    enrollmentStatus: v.union(v.literal('active'), v.literal('completed')),
    studentUserIds: v.array(v.id('users')),
  },
  handler: async (ctx, { cohortId, readerRole, enrollmentStatus, studentUserIds }) => {
    requireOrganizationProgressFeatureEnabled();
    if (studentUserIds.length === 0 || studentUserIds.length > COHORT_PROGRESS_MAX_PAGE_SIZE) {
      throw new ConvexError(`Finalize between 1 and ${COHORT_PROGRESS_MAX_PAGE_SIZE} student reads`);
    }
    const uniqueStudentUserIds = [...new Map(studentUserIds.map((id) => [id.toString(), id])).values()];

    const { callerId, cohort, membership, role } = await requireCohortInstitutionalReader(ctx, cohortId);
    if (role !== readerRole) throw new ConvexError('Reader role changed during read');
    if (role === 'coordinator' && !isCoordinatorConsentEligiblePage(cohort.status, enrollmentStatus)) {
      throw new ConvexError('Coordinator progress reads require an active cohort and active enrollments');
    }

    for (const studentUserId of uniqueStudentUserIds) {
      if (!(await hasActiveStudentMembership(ctx, cohort.organizationId, studentUserId, 'all'))) {
        throw new ConvexError('Student membership changed during read');
      }

      const enrollments = await ctx.db
        .query('cohortEnrollments')
        .withIndex('by_cohort_user', (q) => q.eq('cohortId', cohortId).eq('userId', studentUserId))
        .take(AMBIGUITY_PROBE_DOCUMENTS);
      if (
        enrollments.length !== 1 ||
        enrollments[0].organizationId !== cohort.organizationId ||
        enrollments[0].status !== enrollmentStatus
      ) {
        throw new ConvexError('Cohort enrollment changed during read');
      }

      if (
        role === 'coordinator' &&
        !(await hasEffectiveOrganizationProgressConsent(
          ctx,
          studentUserId,
          cohort.organizationId,
          COHORT_PROGRESS_REPORT_SCOPES,
        ))
      ) {
        throw new ConvexError('Student consent revoked during read');
      }
    }

    const readAt = Date.now();
    for (const studentUserId of uniqueStudentUserIds) {
      await ctx.db.insert('organizationProgressReadAudit', {
        organizationId: cohort.organizationId,
        cohortId,
        studentUserId,
        readerMembershipId: membership._id,
        readerUserId: callerId,
        readerMembershipAcceptedAt: membership.acceptedAt,
        readerRole: role,
        policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
        scopes: [...COHORT_PROGRESS_REPORT_SCOPES],
        at: readAt,
      });
    }

    return { readAt, auditedStudentReads: uniqueStudentUserIds.length };
  },
});

/**
 * Tenant-scoped student progress contract for future UI and MCP consumers.
 *
 * Organization, role, and students are derived from the authenticated caller
 * and cohort enrollments. Access to progress rows follows the product
 * decision on top of the persisted consent model:
 *
 * - an active `org_admin` of the organization is exempt from per-student
 *   consent and reads progress for the students of their cohorts;
 * - an active `coordinator` reads only students with an effective consent in
 *   `organizationProgressConsents` covering every report scope, re-verified
 *   server-side when the read starts and again before the result is released;
 * - every successful institutional progress read is recorded in
 *   `organizationProgressReadAudit`.
 */
// eslint-disable-next-line @convex-dev/require-access-control -- auth and cohort role run in internal checkCohortProgressReportRateLimit and resolveCohortProgressReportScope
export const getProgressReport = action({
  args: {
    cohortId: v.id('cohorts'),
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
    filters: v.optional(
      v.object({
        enrollmentStatus: v.optional(v.union(v.literal('active'), v.literal('completed'))),
        attention: v.optional(
          v.union(v.literal('all'), v.literal('needs_attention'), v.literal('on_track'), v.literal('unknown')),
        ),
        dataCompleteness: v.optional(v.union(v.literal('all'), v.literal('complete'), v.literal('truncated'))),
        inactiveBefore: v.optional(v.number()),
      }),
    ),
  },
  handler: async (ctx, { cohortId, cursor, limit: requestedLimit, filters }) => {
    const limit = requestedLimit ?? COHORT_PROGRESS_MAX_PAGE_SIZE;
    if (!Number.isInteger(limit) || limit < 1 || limit > COHORT_PROGRESS_MAX_PAGE_SIZE) {
      throw new ConvexError(`Request between 1 and ${COHORT_PROGRESS_MAX_PAGE_SIZE} students`);
    }
    const inactiveBefore = filters?.inactiveBefore ?? null;
    if (inactiveBefore !== null && (!Number.isFinite(inactiveBefore) || inactiveBefore < 0)) {
      throw new ConvexError('inactiveBefore must be a non-negative timestamp');
    }

    const enrollmentStatus = filters?.enrollmentStatus ?? 'active';
    const attentionFilter = filters?.attention ?? 'all';
    const completenessFilter = filters?.dataCompleteness ?? 'all';
    const rateLimit = await ctx.runMutation(checkCohortProgressReportRateLimitRef, { cohortId });
    if (!rateLimit.allowed) {
      throw new ConvexError('Cohort progress report rate limit exceeded');
    }
    const scope = await ctx.runQuery(resolveCohortProgressReportScopeRef, {
      cohortId,
      enrollmentStatus,
      paginationOpts: {
        cursor: cursor ?? null,
        numItems: limit,
        maximumRowsRead: limit + 1,
        maximumBytesRead: COHORT_PROGRESS_ENROLLMENT_BYTES_LIMIT,
      },
    });

    // Authorization was resolved server-side per enrollment: org_admin is
    // role-exempt; coordinator rows require effective student consent. No
    // request argument can assert consent or student identity.
    const authorizedEnrollments = scope.enrollments.filter((enrollment) => enrollment.progressAuthorized);
    const withheldCount = scope.enrollments.length - authorizedEnrollments.length;
    const authorizedUserIds = [
      ...new Map(authorizedEnrollments.map((enrollment) => [enrollment.userId.toString(), enrollment.userId])).values(),
    ];
    const progressRows =
      authorizedUserIds.length > 0 ? await loadStudentProgressReportRows(ctx, authorizedUserIds) : [];

    const progressByUserId = new Map(progressRows.map((row) => [row.userId.toString(), row]));
    const cohortRows: CohortStudentProgressRow[] = [];
    for (const enrollment of authorizedEnrollments) {
      const progress = progressByUserId.get(enrollment.userId.toString());
      if (!progress) continue;
      cohortRows.push({
        ...progress,
        enrollmentId: enrollment.enrollmentId,
        enrollmentStatus: enrollment.status,
        enrolledAt: enrollment.enrolledAt,
        attention: getStudentAttention(progress, inactiveBefore),
      });
    }

    const filteredRows = cohortRows.filter((row) => {
      if (attentionFilter !== 'all' && row.attention.status !== attentionFilter) return false;
      return completenessFilter === 'all' || row.dataCompleteness === completenessFilter;
    });

    // Re-authorize and write the read audit only for rows that will be
    // released. A failure here (disabled feature, revoked consent, membership
    // or role change) discards the whole result.
    const readUserIds = [...new Map(filteredRows.map((row) => [row.userId.toString(), row.userId])).values()];
    const finalized =
      readUserIds.length > 0
        ? await ctx.runMutation(finalizeCohortProgressReportRef, {
            cohortId,
            readerRole: scope.role,
            enrollmentStatus,
            studentUserIds: readUserIds,
          })
        : null;
    const missingUsers = authorizedUserIds.length - progressRows.length;

    const consentPolicy: CohortProgressConsentPolicy =
      scope.role === 'org_admin' ? 'org_admin_role_exempt' : 'coordinator_consent_required';
    const consentDocumentsPerStudent =
      scope.role === 'coordinator' && isCoordinatorConsentEligiblePage(scope.cohortStatus, enrollmentStatus)
        ? CONSENT_DOCUMENTS_PER_STUDENT
        : 0;
    const finalizeDocumentsPerStudent =
      AMBIGUITY_PROBE_DOCUMENTS +
      AMBIGUITY_PROBE_DOCUMENTS +
      (scope.role === 'coordinator' ? CONSENT_DOCUMENTS_PER_STUDENT : 0);
    const auditedStudentReads = finalized?.auditedStudentReads ?? 0;
    const maxEnrollmentRowsRead = limit + 1;
    const progressStudentCount = authorizedUserIds.length;
    const maxScopeDocuments =
      RATE_LIMIT_DOCUMENTS +
      2 +
      AMBIGUITY_PROBE_DOCUMENTS +
      maxEnrollmentRowsRead +
      AMBIGUITY_PROBE_DOCUMENTS * scope.scannedCount +
      consentDocumentsPerStudent * scope.enrollments.length;
    const maxProgressDocuments = progressStudentCount * STUDENT_REPORT_DOCUMENTS_PER_STUDENT;
    const maxFinalizeDocuments =
      auditedStudentReads > 0 ? FINALIZE_BASE_DOCUMENTS + auditedStudentReads * finalizeDocumentsPerStudent : 0;
    return {
      scope: {
        organizationId: scope.organizationId,
        organizationName: scope.organizationName,
        cohortId: scope.cohortId,
        cohortName: scope.cohortName,
        cohortStatus: scope.cohortStatus,
        role: scope.role,
      },
      filters: {
        enrollmentStatus,
        attention: attentionFilter,
        dataCompleteness: completenessFilter,
        inactiveBefore,
      },
      access: {
        readerRole: scope.role,
        consentPolicy,
        progressVisibility:
          withheldCount === 0
            ? ('full' as const)
            : authorizedEnrollments.length > 0
              ? ('partial' as const)
              : ('none' as const),
        metricScope: 'account_lifetime' as const,
        readAudit: auditedStudentReads > 0 ? ('recorded' as const) : ('no_progress_read' as const),
        auditedStudentReads,
      },
      page: {
        limit,
        filtering: 'post_scan' as const,
        scannedCount: scope.scannedCount,
        eligibleCount: scope.enrollments.length,
        returnedCount: filteredRows.length,
        continueCursor: scope.continueCursor,
        isDone: scope.isDone,
        pageStatus: scope.pageStatus,
      },
      exclusions: {
        unlinkedEnrollments: scope.excludedUnlinkedCount,
        inactiveStudentMemberships: scope.excludedMembershipCount,
        missingUsers,
        consentRequired: scope.consentRequiredCount,
        consentIneligible: scope.consentIneligibleCount,
      },
      dataCompleteness: {
        cohortPage: scope.isDone ? ('complete' as const) : ('partial' as const),
        scannedStudentMetrics: getScannedStudentMetricsCompleteness(withheldCount, missingUsers, cohortRows),
        returnedStudentMetrics: getReturnedStudentMetricsCompleteness(withheldCount, cohortRows, filteredRows),
      },
      readCeiling: {
        maxStudentsPerPage: COHORT_PROGRESS_MAX_PAGE_SIZE,
        maxEnrollmentRowsRead,
        maxEnrollmentPageBytes: COHORT_PROGRESS_ENROLLMENT_BYTES_LIMIT,
        activityDocumentsPerSource: STUDENT_REPORT_ACTIVITY_LIMIT + 1,
        progressDocumentsPerStudent: STUDENT_REPORT_DOCUMENTS_PER_STUDENT,
        consentDocumentsPerStudent,
        finalizeDocumentsPerStudent,
        progressStudents: progressStudentCount,
        queryTransactions:
          2 + progressStudentCount * STUDENT_REPORT_QUERIES_PER_STUDENT + (auditedStudentReads > 0 ? 1 : 0),
        maxScopeDocuments,
        maxProgressDocuments,
        maxFinalizeDocuments,
        maxDocuments: maxScopeDocuments + maxProgressDocuments + maxFinalizeDocuments,
      },
      rows: filteredRows,
    };
  },
});

export const update = mutation({
  args: {
    cohortId: v.id('cohorts'),
    name: v.optional(v.string()),
    status: v.optional(cohortStatusValidator),
    startsAt: v.optional(v.number()),
    endsAt: v.optional(v.number()),
  },
  handler: async (ctx, { cohortId, name, status, startsAt, endsAt }) => {
    const cohort = await ctx.db.get(cohortId);
    if (!cohort) throw new ConvexError('Cohort not found');
    const { organization } = await requireOrganizationRole(ctx, cohort.organizationId, ['org_admin']);
    // Same rule as cohorts.create: archived tenants are read-only.
    if (!isOrganizationActive(organization)) throw new ConvexError('Organization is archived');

    const nextStartsAt = startsAt ?? cohort.startsAt;
    const nextEndsAt = endsAt ?? cohort.endsAt;
    assertDates(nextStartsAt, nextEndsAt);
    const patch: {
      name?: string;
      status?: CohortStatus;
      startsAt?: number;
      endsAt?: number;
      updatedAt: number;
    } = { updatedAt: Date.now() };
    if (name !== undefined) patch.name = cleanName(name);
    if (status !== undefined) patch.status = status;
    if (startsAt !== undefined) patch.startsAt = startsAt;
    if (endsAt !== undefined) patch.endsAt = endsAt;
    await ctx.db.patch(cohortId, patch);
    return { success: true };
  },
});
