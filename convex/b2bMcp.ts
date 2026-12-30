import { ConvexError, v } from 'convex/values';
import { mutation, query } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { getActiveB2bMemberships, institutionalReaderMembership, isOrganizationActive } from './lib/organizationAuth';
import { insertAuditRow } from './lib/mcpAudit';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_ORGANIZATIONS = 25;
const MAX_CURSOR_LENGTH = 2048;

interface VisibleCohortsCursor {
  organizationId: string;
  cohortCursor: string | null;
}

/** A whole page size in 1..MAX_LIMIT; a missing, NaN or infinite limit takes the default. */
function boundedLimit(limit: number | undefined): number {
  const requested = limit !== undefined && Number.isFinite(limit) ? Math.trunc(limit) : DEFAULT_LIMIT;
  return Math.min(Math.max(1, requested), MAX_LIMIT);
}

function parseVisibleCohortsCursor(cursor: string): VisibleCohortsCursor {
  if (cursor.length > MAX_CURSOR_LENGTH) throw new ConvexError('Invalid cohort cursor');
  try {
    const parsed = JSON.parse(cursor) as Partial<VisibleCohortsCursor>;
    if (
      typeof parsed.organizationId !== 'string' ||
      (parsed.cohortCursor !== null && typeof parsed.cohortCursor !== 'string')
    ) {
      throw new Error('Invalid cursor shape');
    }
    return { organizationId: parsed.organizationId, cohortCursor: parsed.cohortCursor };
  } catch {
    throw new ConvexError('Invalid cohort cursor');
  }
}

function visibleCohortsCursor(organizationId: Id<'organizations'>, cohortCursor: string | null): string {
  return JSON.stringify({ organizationId, cohortCursor } satisfies VisibleCohortsCursor);
}

async function requireCoordinatorAccess(
  ctx: QueryCtx | MutationCtx,
  cohortId: Id<'cohorts'>,
): Promise<{
  coordinatorUserId: Id<'users'>;
  cohort: Doc<'cohorts'>;
  organization: Doc<'organizations'>;
}> {
  const coordinatorUserId = await requireAuthenticatedUser(ctx);
  const cohort = await ctx.db.get(cohortId);
  if (!cohort) throw new ConvexError('Cohort not found');

  const organization = await ctx.db.get(cohort.organizationId);
  if (!organization || !isOrganizationActive(organization)) {
    throw new ConvexError('Organization is not active');
  }

  const reader = await institutionalReaderMembership(ctx, cohort.organizationId, coordinatorUserId, 'active');
  if (!reader.ok) throw new ConvexError('Not authorized for this cohort');

  return { coordinatorUserId, cohort, organization };
}

async function getAcceptedStudentName(
  ctx: QueryCtx | MutationCtx,
  enrollment: Doc<'cohortEnrollments'>,
): Promise<string | undefined> {
  if (!enrollment.userId) return undefined;
  const memberships = await ctx.db
    .query('organizationMemberships')
    .withIndex('by_organization_user', (q) =>
      q.eq('organizationId', enrollment.organizationId).eq('userId', enrollment.userId),
    )
    .collect();
  const accepted = memberships.filter(
    (membership) =>
      membership.status === 'active' &&
      membership.role === 'student' &&
      membership.acceptedAt !== undefined &&
      membership.email === enrollment.email,
  );
  if (accepted.length !== 1) return undefined;
  return (await ctx.db.get(enrollment.userId))?.name;
}

async function recordStudentRead(
  ctx: MutationCtx,
  args: {
    coordinatorUserId: Id<'users'>;
    organizationId: Id<'organizations'>;
    tool: string;
    filters: Record<string, string | number>;
    enrollments: Doc<'cohortEnrollments'>[];
  },
): Promise<void> {
  await insertAuditRow(ctx, {
    tool: args.tool,
    role: 'b2b',
    userId: args.coordinatorUserId,
    argsSummary: JSON.stringify(args.filters),
    organizationId: args.organizationId,
    studentUserIds: args.enrollments.flatMap((enrollment) => (enrollment.userId ? [enrollment.userId] : [])),
    enrollmentIds: args.enrollments.map((enrollment) => enrollment._id),
    isError: false,
  });
}

export const listVisibleCohorts = query({
  args: { limit: v.optional(v.number()), cursor: v.optional(v.string()) },
  handler: async (ctx, { limit, cursor }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const memberships = (await getActiveB2bMemberships(ctx, userId)).sort((a, b) =>
      a.organization._id.localeCompare(b.organization._id),
    );
    if (memberships.length === 0) throw new ConvexError('Active coordinator membership required');

    let organizationIndex = 0;
    let cohortCursor: string | null = null;
    if (cursor) {
      const parsed = parseVisibleCohortsCursor(cursor);
      organizationIndex = memberships.findIndex(({ organization }) => organization._id === parsed.organizationId);
      if (organizationIndex < 0) throw new ConvexError('Invalid cohort cursor');
      cohortCursor = parsed.cohortCursor;
    }

    const maxRows = boundedLimit(limit);

    // Convex allows a single `.paginate()` per function execution, so this
    // resolves ONE organization per call. Organizations with no cohorts are
    // skipped with a cheap `.first()` probe (bounded by MAX_ORGANIZATIONS) so a
    // coordinator in many empty organizations does not need one round trip per
    // organization. Callers follow `nextCursor` until it is null.
    let organizationsVisited = 0;
    if (cohortCursor === null) {
      while (organizationIndex < memberships.length && organizationsVisited < MAX_ORGANIZATIONS) {
        const candidate = memberships[organizationIndex].organization;
        const hasCohort = await ctx.db
          .query('cohorts')
          .withIndex('by_organization', (q) => q.eq('organizationId', candidate._id))
          .first();
        if (hasCohort) break;
        organizationIndex++;
        organizationsVisited++;
      }
    }

    if (organizationIndex >= memberships.length) return { cohorts: [], nextCursor: null };
    if (organizationsVisited >= MAX_ORGANIZATIONS) {
      // Read budget spent while skipping: resume from here on the next call.
      return {
        cohorts: [],
        nextCursor: visibleCohortsCursor(memberships[organizationIndex].organization._id, null),
      };
    }

    const { organization, membership } = memberships[organizationIndex];
    const page = await ctx.db
      .query('cohorts')
      .withIndex('by_organization', (q) => q.eq('organizationId', organization._id))
      .paginate({ cursor: cohortCursor, numItems: maxRows });
    const rows = page.page.map((cohort) => ({
      organization: {
        id: organization._id,
        name: organization.name,
        slug: organization.slug,
      },
      coordinatorRole: membership.role,
      cohort: {
        id: cohort._id,
        name: cohort.name,
        status: cohort.status,
        startsAt: cohort.startsAt,
        endsAt: cohort.endsAt,
      },
    }));

    if (!page.isDone) {
      return { cohorts: rows, nextCursor: visibleCohortsCursor(organization._id, page.continueCursor) };
    }
    const nextOrganization = memberships[organizationIndex + 1]?.organization;
    return {
      cohorts: rows,
      nextCursor: nextOrganization ? visibleCohortsCursor(nextOrganization._id, null) : null,
    };
  },
});

export const listStudentsForCohort = mutation({
  args: {
    cohortId: v.id('cohorts'),
    limit: v.optional(v.number()),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, { cohortId, limit, cursor }) => {
    const { coordinatorUserId, cohort, organization } = await requireCoordinatorAccess(ctx, cohortId);
    if (cursor && cursor.length > MAX_CURSOR_LENGTH) throw new ConvexError('Invalid student cursor');
    const maxRows = boundedLimit(limit);
    const page = await ctx.db
      .query('cohortEnrollments')
      .withIndex('by_cohort', (q) => q.eq('cohortId', cohortId))
      .paginate({ cursor: cursor ?? null, numItems: maxRows });
    const enrollments = page.page.filter((enrollment) => enrollment.organizationId === organization._id);

    const students = [];
    for (const enrollment of enrollments) {
      students.push({
        enrollmentId: enrollment._id,
        name: await getAcceptedStudentName(ctx, enrollment),
        email: enrollment.email,
        status: enrollment.status,
        enrolledAt: enrollment.enrolledAt,
        updatedAt: enrollment.updatedAt,
      });
    }

    await recordStudentRead(ctx, {
      coordinatorUserId,
      organizationId: organization._id,
      tool: 'list_cohort_students',
      filters: { cohortId, limit: maxRows, cursor: cursor ? 1 : 0 },
      enrollments,
    });

    return {
      organization: { id: organization._id, name: organization.name },
      cohort: { id: cohort._id, name: cohort.name, status: cohort.status },
      students,
      nextCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

export const getStudentProgress = mutation({
  args: { enrollmentId: v.id('cohortEnrollments') },
  handler: async (ctx, { enrollmentId }) => {
    const enrollment = await ctx.db.get(enrollmentId);
    if (!enrollment) throw new ConvexError('Enrollment not found');
    const { coordinatorUserId, cohort, organization } = await requireCoordinatorAccess(ctx, enrollment.cohortId);
    if (enrollment.organizationId !== organization._id || cohort.organizationId !== organization._id) {
      throw new ConvexError('Invalid cross-tenant enrollment');
    }

    await recordStudentRead(ctx, {
      coordinatorUserId,
      organizationId: organization._id,
      tool: 'get_student_progress',
      filters: { enrollmentId },
      enrollments: [enrollment],
    });

    return {
      organization: { id: organization._id, name: organization.name },
      cohort: { id: cohort._id, name: cohort.name, status: cohort.status },
      student: {
        enrollmentId: enrollment._id,
        name: await getAcceptedStudentName(ctx, enrollment),
        email: enrollment.email,
      },
      progress: {
        enrollmentStatus: enrollment.status,
        enrolledAt: enrollment.enrolledAt,
        updatedAt: enrollment.updatedAt,
        productProgress: {
          status: 'unavailable' as const,
          reason: 'progress_sharing_not_available_on_this_surface' as const,
        },
      },
    };
  },
});
