import { makeFunctionReference, paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { action, internalMutation, internalQuery, mutation, query } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { requireAuthenticatedUser } from './lib/authHelpers';
import {
  hasActiveStudentMembership,
  institutionalReaderMembership,
  isOrganizationActive,
} from './lib/organizationAuth';
import { organizationProgressScopeValidator } from './lib/organizationProgressValidators';
import {
  getPrivacyState,
  getUnambiguousCurrentConsent,
  isConsentEffective,
  listCurrentConsentRows,
} from './lib/organizationProgressConsent';
import { requireOrganizationProgressFeatureEnabled } from './lib/organizationProgressFeature';
import {
  buildOrganizationProgressSummary,
  PERSONAL_MILESTONE_KEYS,
  summarizePersonalMilestones,
  type OrganizationMilestoneProgress,
  type OrganizationProgressUserSummary,
} from './lib/organizationProgressSummary';
import { PROGRESS_ACTIVITY_SOURCES, type ProgressActivityMap } from './lib/studentProgressAggregation';
import { getStudentProgressReportActivityRef } from './lib/studentProgressReport';
import {
  normalizeOrganizationProgressScopes,
  ORGANIZATION_PROGRESS_CONSENT_VERSION,
  ORGANIZATION_PROGRESS_PURPOSE,
  organizationProgressScopesEqual,
  type OrganizationProgressScope,
} from '../src/lib/constants/organization-progress';

type DbCtx = MutationCtx | QueryCtx;

const ELIGIBLE_COHORT_STATUSES = new Set(['active']);
const ELIGIBLE_ENROLLMENT_STATUSES = new Set(['active']);
const EXPORT_PAGE_SIZE = 100;

type ProgressReadArgs = {
  organizationId: Id<'organizations'>;
  cohortId: Id<'cohorts'>;
  studentUserId: Id<'users'>;
  scopes: OrganizationProgressScope[];
};

type OrganizationProgressReaderRole = 'org_admin' | 'coordinator';
/** Same signal name and semantics as `access.consentPolicy` in `cohorts.getProgressReport`. */
type OrganizationProgressConsentPolicy = 'org_admin_role_exempt' | 'coordinator_consent_required';

const authorizeReadRef = makeFunctionReference<
  'query',
  ProgressReadArgs,
  {
    scopes: OrganizationProgressScope[];
    readerRole: OrganizationProgressReaderRole;
    consentPolicy: OrganizationProgressConsentPolicy;
  }
>('organizationProgress:authorizeRead');
const getProgressReadUserRef = makeFunctionReference<'query', { userId: Id<'users'> }, OrganizationProgressUserSummary>(
  'organizationProgress:getProgressReadUser',
);
const getPersonalMilestoneProgressRef = makeFunctionReference<
  'query',
  { userId: Id<'users'> },
  OrganizationMilestoneProgress
>('organizationProgress:getPersonalMilestoneProgress');
const finalizeReadRef = makeFunctionReference<
  'mutation',
  ProgressReadArgs & { readerRole: OrganizationProgressReaderRole },
  {
    organizationId: Id<'organizations'>;
    cohortId: Id<'cohorts'>;
    policyVersion: string;
    scopes: OrganizationProgressScope[];
    access: {
      readerRole: OrganizationProgressReaderRole;
      consentPolicy: OrganizationProgressConsentPolicy;
    };
    readAt: number;
  }
>('organizationProgress:finalizeRead');

function boundedPagination(paginationOpts: { cursor: string | null; numItems: number }) {
  return {
    cursor: paginationOpts.cursor,
    numItems: Math.min(Math.max(1, paginationOpts.numItems), EXPORT_PAGE_SIZE),
  };
}

function toOrganizationReference(organization: Doc<'organizations'> | null) {
  return organization ? { id: organization._id, name: organization.name, slug: organization.slug } : null;
}

async function requireOrganization(ctx: DbCtx, organizationId: Id<'organizations'>): Promise<Doc<'organizations'>> {
  const organization = await ctx.db.get(organizationId);
  if (!organization) throw new ConvexError('Organization not found');
  return organization;
}

async function requireActiveStudentMembership(
  ctx: DbCtx,
  organizationId: Id<'organizations'>,
  userId: Id<'users'>,
): Promise<void> {
  if (!(await hasActiveStudentMembership(ctx, organizationId, userId, 'active'))) {
    throw new ConvexError('Active student membership required');
  }
}

function isEligibleEnrollment(enrollment: Doc<'cohortEnrollments'>, organizationId: Id<'organizations'>): boolean {
  return enrollment.organizationId === organizationId && ELIGIBLE_ENROLLMENT_STATUSES.has(enrollment.status);
}

function isEligibleCohort(cohort: Doc<'cohorts'> | null, organizationId: Id<'organizations'>): boolean {
  return Boolean(cohort && cohort.organizationId === organizationId && ELIGIBLE_COHORT_STATUSES.has(cohort.status));
}

async function hasEligibleStudentCohort(
  ctx: DbCtx,
  organizationId: Id<'organizations'>,
  userId: Id<'users'>,
): Promise<boolean> {
  const enrollments = await ctx.db
    .query('cohortEnrollments')
    .withIndex('by_organization_user', (q) => q.eq('organizationId', organizationId).eq('userId', userId))
    .collect();

  for (const enrollment of enrollments) {
    if (!isEligibleEnrollment(enrollment, organizationId)) continue;
    const cohort = await ctx.db.get(enrollment.cohortId);
    if (isEligibleCohort(cohort, organizationId)) return true;
  }

  return false;
}

async function requireEligibleStudentEnrollment(
  ctx: DbCtx,
  organizationId: Id<'organizations'>,
  cohortId: Id<'cohorts'>,
  studentUserId: Id<'users'>,
) {
  await requireActiveStudentMembership(ctx, organizationId, studentUserId);
  const cohort = await ctx.db.get(cohortId);
  if (!isEligibleCohort(cohort, organizationId)) {
    throw new ConvexError('Eligible cohort required');
  }

  const eligibleEnrollments = (
    await ctx.db
      .query('cohortEnrollments')
      .withIndex('by_cohort_user', (q) => q.eq('cohortId', cohortId).eq('userId', studentUserId))
      .collect()
  ).filter((enrollment) => isEligibleEnrollment(enrollment, organizationId));
  if (eligibleEnrollments.length !== 1) {
    throw new ConvexError('Eligible cohort enrollment required');
  }
}

async function requireInstitutionalReader(ctx: DbCtx, organizationId: Id<'organizations'>) {
  const userId = await requireAuthenticatedUser(ctx);
  const organization = await requireOrganization(ctx, organizationId);
  if (!isOrganizationActive(organization)) throw new ConvexError('Organization is archived');

  const reader = await institutionalReaderMembership(ctx, organizationId, userId, 'active');
  if (!reader.ok) {
    throw new ConvexError(
      reader.reason === 'role' ? 'Institutional reader role required' : 'Active organization membership required',
    );
  }

  return { membership: reader.membership, readerRole: reader.role, readerUserId: userId };
}

/**
 * Access policy for the per-student institutional read. Mirrors the product
 * decision applied to `cohorts.getProgressReport`: an active `org_admin` of an
 * active organization is exempt from per-student consent
 * (`org_admin_role_exempt`), while a `coordinator` requires an effective
 * consent covering every requested scope (`coordinator_consent_required`).
 * Both roles keep the structural checks (active org, single active reader
 * membership, active student membership, active cohort, active enrollment)
 * and every successful read is audited.
 */
async function requireProgressReadAccess(ctx: DbCtx, args: ProgressReadArgs) {
  requireOrganizationProgressFeatureEnabled();
  const { membership, readerRole, readerUserId } = await requireInstitutionalReader(ctx, args.organizationId);
  await requireEligibleStudentEnrollment(ctx, args.organizationId, args.cohortId, args.studentUserId);

  const scopes = normalizeOrganizationProgressScopes(args.scopes);
  if (scopes.length === 0) throw new ConvexError('Select at least one progress scope');

  const consentPolicy: OrganizationProgressConsentPolicy =
    readerRole === 'org_admin' ? 'org_admin_role_exempt' : 'coordinator_consent_required';

  if (consentPolicy === 'coordinator_consent_required') {
    const [currentRows, privacyState] = await Promise.all([
      listCurrentConsentRows(ctx, args.studentUserId, args.organizationId),
      getPrivacyState(ctx, args.studentUserId),
    ]);
    const currentConsent = getUnambiguousCurrentConsent(currentRows);
    if (!currentConsent || !isConsentEffective(currentConsent, privacyState)) {
      throw new ConvexError('Current organization progress consent required');
    }
    const consentedScopes = new Set(normalizeOrganizationProgressScopes(currentConsent.scopes));
    if (scopes.some((scope) => !consentedScopes.has(scope))) {
      throw new ConvexError('Requested progress scope is not consented');
    }
  }

  return { membership, readerRole, readerUserId, scopes, consentPolicy };
}

async function revokeConsentRows(
  ctx: MutationCtx,
  rows: Doc<'organizationProgressConsents'>[],
  privacyState: Doc<'organizationProgressPrivacyState'> | null,
) {
  const activeRows = rows.filter((row) => isConsentEffective(row, privacyState));
  if (activeRows.length === 0) return 0;

  const now = Date.now();
  for (const row of activeRows) {
    await ctx.db.patch(row._id, {
      status: 'revoked',
      revokedAt: now,
      updatedAt: now,
    });
    await ctx.db.insert('organizationProgressConsentEvents', {
      consentId: row._id,
      userId: row.userId,
      organizationId: row.organizationId,
      policyVersion: row.policyVersion,
      action: 'revoked',
      scopes: row.scopes,
      at: now,
    });
  }
  return activeRows.length;
}

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    const [memberships, consents, privacyState] = await Promise.all([
      ctx.db
        .query('organizationMemberships')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect(),
      ctx.db
        .query('organizationProgressConsents')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect(),
      getPrivacyState(ctx, userId),
    ]);

    const organizationIds = new Map<string, Id<'organizations'>>();
    for (const membership of memberships) {
      if (membership.role === 'student') {
        organizationIds.set(membership.organizationId.toString(), membership.organizationId);
      }
    }
    for (const consent of consents) {
      organizationIds.set(consent.organizationId.toString(), consent.organizationId);
    }

    const rows = [];
    for (const organizationId of organizationIds.values()) {
      const organization = await ctx.db.get(organizationId);
      if (!organization) continue;

      const activeStudentMemberships = memberships.filter(
        (membership) =>
          membership.organizationId === organizationId &&
          membership.role === 'student' &&
          membership.status === 'active',
      );
      const organizationConsents = consents.filter((consent) => consent.organizationId === organizationId);
      const currentConsents = organizationConsents.filter(
        (consent) => consent.policyVersion === ORGANIZATION_PROGRESS_CONSENT_VERSION,
      );
      const currentConsent = currentConsents.length === 1 ? currentConsents[0] : null;
      const hasRevocableConsent = organizationConsents.some((consent) => isConsentEffective(consent, privacyState));
      const hasPriorVersionGrant = organizationConsents.some(
        (consent) =>
          consent.policyVersion !== ORGANIZATION_PROGRESS_CONSENT_VERSION && isConsentEffective(consent, privacyState),
      );
      const canCheckCohort =
        isOrganizationActive(organization) && activeStudentMemberships.length === 1 && currentConsents.length <= 1;
      const hasEligibleCohort = canCheckCohort ? await hasEligibleStudentCohort(ctx, organizationId, userId) : false;

      rows.push({
        organization: {
          id: organization._id,
          name: organization.name,
          slug: organization.slug,
          status: isOrganizationActive(organization) ? ('active' as const) : ('archived' as const),
        },
        consent: currentConsent
          ? {
              status: isConsentEffective(currentConsent, privacyState) ? ('granted' as const) : ('revoked' as const),
              scopes: normalizeOrganizationProgressScopes(currentConsent.scopes),
              policyVersion: currentConsent.policyVersion,
              grantedAt: currentConsent.grantedAt,
              revokedAt:
                currentConsent.revokedAt ??
                (currentConsent.grantedAt <= (privacyState?.revokedAllAt ?? 0)
                  ? privacyState?.revokedAllAt
                  : undefined),
              updatedAt: Math.max(currentConsent.updatedAt, privacyState?.revokedAllAt ?? 0),
            }
          : null,
        currentPolicyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
        requiresReconsent: currentConsent === null && hasPriorVersionGrant,
        hasRevocableConsent,
        canGrant: canCheckCohort && hasEligibleCohort,
      });
    }

    return rows.sort((left, right) => left.organization.name.localeCompare(right.organization.name));
  },
});

export const grant = mutation({
  args: {
    organizationId: v.id('organizations'),
    scopes: v.array(organizationProgressScopeValidator),
  },
  handler: async (ctx, { organizationId, scopes: requestedScopes }) => {
    const userId = await requireAuthenticatedUser(ctx);
    requireOrganizationProgressFeatureEnabled();
    const organization = await requireOrganization(ctx, organizationId);
    if (!isOrganizationActive(organization)) throw new ConvexError('Organization is archived');
    await requireActiveStudentMembership(ctx, organizationId, userId);
    if (!(await hasEligibleStudentCohort(ctx, organizationId, userId))) {
      throw new ConvexError('Eligible cohort enrollment required');
    }

    const scopes = normalizeOrganizationProgressScopes(requestedScopes);
    if (scopes.length === 0) throw new ConvexError('Select at least one progress scope');

    const [currentRows, privacyState] = await Promise.all([
      listCurrentConsentRows(ctx, userId, organizationId),
      getPrivacyState(ctx, userId),
    ]);
    const existing = getUnambiguousCurrentConsent(currentRows);
    const wasEffective = existing ? isConsentEffective(existing, privacyState) : false;
    if (existing && wasEffective && organizationProgressScopesEqual(existing.scopes, scopes)) {
      return {
        consentId: existing._id,
        changed: false,
        policyVersion: existing.policyVersion,
        scopes,
      };
    }

    const now = Math.max(Date.now(), (privacyState?.revokedAllAt ?? 0) + 1);
    const consentId = existing
      ? existing._id
      : await ctx.db.insert('organizationProgressConsents', {
          userId,
          organizationId,
          policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
          scopes,
          status: 'granted',
          grantedAt: now,
          createdAt: now,
          updatedAt: now,
        });

    if (existing) {
      await ctx.db.patch(existing._id, {
        scopes,
        status: 'granted',
        grantedAt: now,
        revokedAt: undefined,
        updatedAt: now,
      });
    }
    await ctx.db.insert('organizationProgressConsentEvents', {
      consentId,
      userId,
      organizationId,
      policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      action: wasEffective ? 'updated' : 'granted',
      scopes,
      at: now,
    });

    return {
      consentId,
      changed: true,
      policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      scopes,
    };
  },
});

export const revoke = mutation({
  args: { organizationId: v.id('organizations') },
  handler: async (ctx, { organizationId }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const rows = await ctx.db
      .query('organizationProgressConsents')
      .withIndex('by_user_organization', (q) => q.eq('userId', userId).eq('organizationId', organizationId))
      .collect();
    const privacyState = await getPrivacyState(ctx, userId);
    const revokedCount = await revokeConsentRows(ctx, rows, privacyState);
    return { changed: revokedCount > 0, revokedCount };
  },
});

export const revokeAll = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    const privacyState = await getPrivacyState(ctx, userId);
    const latestGranted = await ctx.db
      .query('organizationProgressConsents')
      .withIndex('by_user_status_grantedAt', (q) => q.eq('userId', userId).eq('status', 'granted'))
      .order('desc')
      .first();
    if (!latestGranted || !isConsentEffective(latestGranted, privacyState)) {
      return { changed: false };
    }

    const revokedAllAt = Math.max(Date.now(), latestGranted.grantedAt + 1);
    if (privacyState) {
      await ctx.db.patch(privacyState._id, { revokedAllAt, updatedAt: revokedAllAt });
    } else {
      await ctx.db.insert('organizationProgressPrivacyState', {
        userId,
        revokedAllAt,
        updatedAt: revokedAllAt,
      });
    }
    await ctx.db.insert('organizationProgressConsentEvents', {
      userId,
      policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      action: 'revoked_all',
      scopes: [],
      at: revokedAllAt,
    });

    return { changed: true };
  },
});

export const authorizeRead = internalQuery({
  args: {
    organizationId: v.id('organizations'),
    cohortId: v.id('cohorts'),
    studentUserId: v.id('users'),
    scopes: v.array(organizationProgressScopeValidator),
  },
  handler: async (ctx, args) => {
    const { scopes, readerRole, consentPolicy } = await requireProgressReadAccess(ctx, args);
    return { scopes, readerRole, consentPolicy };
  },
});

export const getProgressReadUser = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }): Promise<OrganizationProgressUserSummary> => {
    const [user, profile] = await Promise.all([
      ctx.db.get(userId),
      ctx.db
        .query('userProfiles')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first(),
    ]);

    return {
      hasProfile: profile !== null,
      skippedOnboarding: user?.skippedOnboarding ?? false,
      profileCreatedAt: profile?.createdAt ?? null,
      profileUpdatedAt: profile?.updatedAt ?? null,
    };
  },
});

export const getPersonalMilestoneProgress = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }): Promise<OrganizationMilestoneProgress> => {
    const rows = (
      await Promise.all(
        PERSONAL_MILESTONE_KEYS.map((key) =>
          ctx.db
            .query('userMilestones')
            .withIndex('by_user_key_scope_updatedAt', (q) =>
              q
                .eq('userId', userId)
                .eq('key', key)
                .eq('organizationId', undefined)
                .eq('cohortId', undefined)
                .eq('templateId', undefined),
            )
            .order('desc')
            .first(),
        ),
      )
    ).filter((row): row is NonNullable<typeof row> => row !== null);
    return summarizePersonalMilestones(rows);
  },
});

/**
 * Re-authorizes the whole read and records the audit row in one transaction.
 * If the reader role, a membership, the enrollment, or a coordinator consent
 * changed while progress rows were being loaded, this throws, the action
 * fails, the result is discarded, and no audit row is written.
 */
export const finalizeRead = internalMutation({
  args: {
    organizationId: v.id('organizations'),
    cohortId: v.id('cohorts'),
    studentUserId: v.id('users'),
    scopes: v.array(organizationProgressScopeValidator),
    readerRole: v.union(v.literal('org_admin'), v.literal('coordinator')),
  },
  handler: async (ctx, { readerRole: expectedReaderRole, ...args }) => {
    const { membership, readerRole, readerUserId, scopes, consentPolicy } = await requireProgressReadAccess(ctx, args);
    if (readerRole !== expectedReaderRole) throw new ConvexError('Reader role changed during read');
    const readAt = Date.now();
    await ctx.db.insert('organizationProgressReadAudit', {
      organizationId: args.organizationId,
      cohortId: args.cohortId,
      studentUserId: args.studentUserId,
      readerMembershipId: membership._id,
      readerUserId,
      readerMembershipAcceptedAt: membership.acceptedAt,
      readerRole,
      policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      scopes,
      at: readAt,
    });

    return {
      organizationId: args.organizationId,
      cohortId: args.cohortId,
      policyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      scopes,
      access: { readerRole, consentPolicy },
      readAt,
    };
  },
});

/**
 * Per-student institutional progress read. Access follows the same product
 * decision as `cohorts.getProgressReport`: an active `org_admin` of an active
 * organization reads without per-student consent (the response declares
 * `access.consentPolicy: org_admin_role_exempt`); a `coordinator` requires an
 * effective consent covering every requested scope. Authorization is derived
 * server-side at the start of the read and re-verified in `finalizeRead`
 * before the result is released, and every successful read is audited in
 * `organizationProgressReadAudit`.
 */
// eslint-disable-next-line @convex-dev/require-access-control -- access runs in internal authorizeRead (requireProgressReadAccess) and again in finalizeRead
export const readForOrganization = action({
  args: {
    organizationId: v.id('organizations'),
    cohortId: v.id('cohorts'),
    studentUserId: v.id('users'),
    scopes: v.array(organizationProgressScopeValidator),
  },
  handler: async (ctx, args) => {
    const { scopes, readerRole } = await ctx.runQuery(authorizeReadRef, args);
    const needsActivity = scopes.some((scope) =>
      ['journey_progress', 'tool_activity', 'application_progress'].includes(scope),
    );
    const [user, activityRows, milestoneProgress] = await Promise.all([
      needsActivity
        ? ctx.runQuery(getProgressReadUserRef, { userId: args.studentUserId })
        : Promise.resolve({
            hasProfile: false,
            skippedOnboarding: false,
            profileCreatedAt: null,
            profileUpdatedAt: null,
          }),
      needsActivity
        ? Promise.all(
            PROGRESS_ACTIVITY_SOURCES.map((source) =>
              ctx.runQuery(getStudentProgressReportActivityRef, { userId: args.studentUserId, source }),
            ),
          )
        : Promise.resolve(null),
      scopes.includes('milestone_progress')
        ? ctx.runQuery(getPersonalMilestoneProgressRef, { userId: args.studentUserId })
        : Promise.resolve(null),
    ]);
    const activities = activityRows
      ? (Object.fromEntries(activityRows.map((activity) => [activity.source, activity])) as ProgressActivityMap)
      : null;
    const progress = buildOrganizationProgressSummary({
      user,
      activities,
      milestoneProgress,
      scopes,
    });
    const finalized = await ctx.runMutation(finalizeReadRef, { ...args, scopes, readerRole });

    return { ...finalized, progress };
  },
});

export const getMyPrivacyExportMetadata = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    return {
      generatedAt: Date.now(),
      currentPolicyVersion: ORGANIZATION_PROGRESS_CONSENT_VERSION,
      purpose: ORGANIZATION_PROGRESS_PURPOSE,
      revokedAllAt: (await getPrivacyState(ctx, userId))?.revokedAllAt ?? null,
    };
  },
});

export const listMyConsentsPage = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const privacyState = await getPrivacyState(ctx, userId);
    const page = await ctx.db
      .query('organizationProgressConsents')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .paginate(boundedPagination(paginationOpts));

    return {
      ...page,
      page: await Promise.all(
        page.page.map(async (consent) => {
          const organization = await ctx.db.get(consent.organizationId);
          return {
            organization: toOrganizationReference(organization),
            policyVersion: consent.policyVersion,
            status: consent.status,
            effectiveStatus: isConsentEffective(consent, privacyState) ? ('granted' as const) : ('revoked' as const),
            scopes: normalizeOrganizationProgressScopes(consent.scopes),
            grantedAt: consent.grantedAt,
            revokedAt: consent.revokedAt,
            createdAt: consent.createdAt,
            updatedAt: consent.updatedAt,
          };
        }),
      ),
    };
  },
});

export const listMyConsentEventsPage = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const page = await ctx.db
      .query('organizationProgressConsentEvents')
      .withIndex('by_user_at', (q) => q.eq('userId', userId))
      .order('desc')
      .paginate(boundedPagination(paginationOpts));

    return {
      ...page,
      page: await Promise.all(
        page.page.map(async (event) => {
          const organization = event.organizationId ? await ctx.db.get(event.organizationId) : null;
          return {
            organization: toOrganizationReference(organization),
            policyVersion: event.policyVersion,
            action: event.action,
            scopes: normalizeOrganizationProgressScopes(event.scopes),
            at: event.at,
          };
        }),
      ),
    };
  },
});

export const listMyReadAuditPage = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const page = await ctx.db
      .query('organizationProgressReadAudit')
      .withIndex('by_student_at', (q) => q.eq('studentUserId', userId))
      .order('desc')
      .paginate(boundedPagination(paginationOpts));

    return {
      ...page,
      page: await Promise.all(
        page.page.map(async (audit) => {
          const [organization, cohort] = await Promise.all([
            ctx.db.get(audit.organizationId),
            ctx.db.get(audit.cohortId),
          ]);
          return {
            organization: toOrganizationReference(organization),
            cohort: cohort ? { id: cohort._id, name: cohort.name } : null,
            readerRole: audit.readerRole,
            policyVersion: audit.policyVersion,
            scopes: normalizeOrganizationProgressScopes(audit.scopes),
            at: audit.at,
          };
        }),
      ),
    };
  },
});
