import { action, internalMutation, internalQuery, mutation, query, type QueryCtx } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { makeFunctionReference, paginationOptsValidator } from 'convex/server';
import { requireAdmin } from './lib/authHelpers';
import {
  type PaidPlanCode,
  applyBlock,
  FEATURE_KEYS,
  FEATURE_LIMIT_FIELDS,
  featureTableMap,
  resolveSubscriptionExpiresAt,
  endPlan,
  entitlementsFrom,
  isLive,
  isLiveStatus,
  isOneOffPlan,
  limitByFeature,
  type FeatureLimitField,
} from './lib/billingHelpers';
import type { FeatureKey } from '../src/lib/constants/plan-limits';
import { DAY_MS, isPaidPlanCode } from '../src/lib/constants/plans';
import { heldLicenseWindows } from './lib/timedLicenses';
import { countKey, perUserCountPrefix } from './lib/tables';
import { isVoiceChargedSecondsSeeded, lifetimeVoiceSeconds } from './lib/voiceChargedSeconds';
import type { Doc, Id } from './_generated/dataModel';
import { validateEmail } from './lib/emailValidation';
import { getOrganizationOwnerId, isOrganizationActive } from './lib/organizationAuth';
import { provisionOrganization } from './lib/organizationProvisioning';
import { findUserByEmail } from './lib/userLookup';
import { isCompletedSignup } from './lib/authUserLink';
import { SIGNUP_SCAN_LIMIT } from './acquisition';
import { canonicalEmail, normalizeEmail } from './lib/utils';
import { isFullDiscount, summarizeStripePayload } from './lib/billingEventSummary';
import {
  PROGRESS_ACTIVITY_LIMIT,
  summarizeProgressActivity,
  type ProgressActivitySummary,
} from './lib/studentProgressAggregation';
import {
  loadStudentProgressReportRows,
  STUDENT_REPORT_MAX_DOCUMENTS,
  STUDENT_REPORT_MAX_USERS,
  type StudentProgressReportResult,
  type StudentReportUserSummary,
} from './lib/studentProgressReport';
import { paidPlanCodeValidator } from './lib/validators';
import { markWithdrawalRefunded, resolveRefundNotice } from './withdrawals';
import { exactDownloads } from './lib/resourceDownloadCounts';

interface TableCount {
  tableName: string;
  count: number;
}

interface ActivityItem {
  type: 'cv' | 'salary' | 'linkedin' | 'download';
  createdAt: number;
  data: Record<string, unknown>;
}

interface ParsedCheckoutDiscount {
  appUserId?: string;
  stripeCustomerId?: string;
  stripeCheckoutSessionId?: string;
  planCode?: PaidPlanCode;
  promotionCodeId?: string;
  couponId?: string;
  amountDiscount: number;
  isFullDiscount: boolean;
  currency?: string;
}

interface AdminProvisionSubscriptionArgs {
  userId: Id<'users'>;
  stripeCustomerId: string;
  stripeSubscriptionId?: string;
  stripeCheckoutSessionId?: string;
  planCode: PaidPlanCode;
  currentPeriodStart?: number;
  currentPeriodEnd?: number;
}

const ADMIN_ORGANIZATION_DEFAULT_LIMIT = 50;
const ADMIN_ORGANIZATION_MAX_LIMIT = 100;
const ADMIN_ORGANIZATION_COUNT_LIMIT = 100;
const STRIPE_CUSTOMER_ID_PATTERN = /^cus_[A-Za-z0-9]+$/;
const STRIPE_SUBSCRIPTION_ID_PATTERN = /^sub_[A-Za-z0-9]+$/;
const STRIPE_CHECKOUT_SESSION_ID_PATTERN = /^cs_[A-Za-z0-9_]+$/;

function assertStripeIdentifier(value: string, pattern: RegExp, label: string): void {
  if (value.trim() !== value || !pattern.test(value)) {
    throw new Error(`Invalid ${label}`);
  }
}

function assertOptionalTimestamp(value: number | undefined, label: string): void {
  if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0)) {
    throw new Error(`${label} must be a positive integer timestamp`);
  }
}

function subscriptionMatchesProvisionRequest(
  subscription: Doc<'billingSubscriptions'>,
  args: AdminProvisionSubscriptionArgs,
): boolean {
  return (
    subscription.userId === args.userId &&
    subscription.planCode === args.planCode &&
    subscription.stripeCustomerId === args.stripeCustomerId &&
    (args.stripeSubscriptionId === undefined || subscription.stripeSubscriptionId === args.stripeSubscriptionId) &&
    (args.stripeCheckoutSessionId === undefined ||
      subscription.stripeCheckoutSessionId === args.stripeCheckoutSessionId) &&
    (args.currentPeriodStart === undefined || subscription.currentPeriodStart === args.currentPeriodStart) &&
    (args.currentPeriodEnd === undefined || subscription.currentPeriodEnd === args.currentPeriodEnd)
  );
}

const authorizeStudentProgressReportRef = makeFunctionReference<'query', Record<string, never>, true>(
  'admin:authorizeStudentProgressReport',
);
const finalizeStudentProgressReportRef = makeFunctionReference<'mutation', { userIds: Id<'users'>[] }, null>(
  'admin:finalizeStudentProgressReport',
);

function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Build a map of tableName -> count from tableCounts records */
function buildCountsMap(tableCounts: TableCount[]): Record<string, number> {
  return Object.fromEntries(tableCounts.map((c) => [c.tableName, c.count]));
}

/**
 * The few global counters `keys` name, read by index: `tableCounts` also holds
 * one row per user and table, so collecting it for them outgrows a query's read limit.
 */
async function readCounts(ctx: QueryCtx, keys: readonly string[]): Promise<Record<string, number>> {
  const rows = await Promise.all(
    keys.map((key) =>
      ctx.db
        .query('tableCounts')
        .withIndex('by_tableName', (q) => q.eq('tableName', key))
        .first(),
    ),
  );
  return buildCountsMap(rows.filter((row) => row !== null));
}

/**
 * Checkout discount facts of a `checkout.session.completed` event: from the
 * stored summary, or from the raw body on events not yet stripped.
 */
function parseCheckoutDiscount(
  event: Pick<Doc<'billingEvents'>, 'summary' | 'rawPayload'>,
): ParsedCheckoutDiscount | null {
  const summary = event.summary ?? summarizeStripePayload(event.rawPayload);
  if (!summary) return null;

  const amountDiscount = Math.max(0, summary.amountDiscount ?? 0);
  const amountSubtotal = summary.amountSubtotal ?? 0;
  const amountTotal = summary.amountTotal ?? 0;
  const planCode = summary.planCode && isPaidPlanCode(summary.planCode) ? summary.planCode : undefined;

  return {
    appUserId: summary.appUserId,
    stripeCustomerId: summary.customerId,
    stripeCheckoutSessionId: summary.checkoutSessionId ?? summary.objectId,
    planCode,
    promotionCodeId: summary.promotionCodeId,
    couponId: summary.couponId,
    amountDiscount,
    isFullDiscount: isFullDiscount({ subtotal: amountSubtotal, total: amountTotal, discount: amountDiscount }),
    currency: summary.currency,
  };
}

function summarizeFeatureUsage(userIds: Set<string>, tableCounts: TableCount[]) {
  const totalsByUser = new Map([...userIds].map((userId) => [userId, 0]));
  const byFeature = Object.fromEntries(FEATURE_KEYS.map((feature) => [feature, { uses: 0, users: 0 }])) as Record<
    FeatureKey,
    { uses: number; users: number }
  >;

  for (const feature of FEATURE_KEYS) {
    const prefix = perUserCountPrefix(featureTableMap[feature]);
    for (const count of tableCounts) {
      if (!count.tableName.startsWith(prefix)) continue;
      const userId = count.tableName.slice(prefix.length);
      if (!userIds.has(userId)) continue;

      byFeature[feature].uses += count.count;
      if (count.count > 0) byFeature[feature].users += 1;
      totalsByUser.set(userId, (totalsByUser.get(userId) ?? 0) + count.count);
    }
  }

  const perUserTotals = [...totalsByUser.values()].sort((left, right) => left - right);
  const activeUsers = perUserTotals.filter((count) => count > 0).length;
  const totalUses = perUserTotals.reduce((sum, count) => sum + count, 0);
  const middle = Math.floor(perUserTotals.length / 2);
  const medianUsesPerUser =
    perUserTotals.length === 0
      ? 0
      : perUserTotals.length % 2 === 1
        ? perUserTotals[middle]
        : (perUserTotals[middle - 1] + perUserTotals[middle]) / 2;

  return {
    users: userIds.size,
    activeUsers,
    activationRatePct: userIds.size > 0 ? roundToOneDecimal((activeUsers / userIds.size) * 100) : 0,
    totalUses,
    averageUsesPerUser: userIds.size > 0 ? roundToOneDecimal(totalUses / userIds.size) : 0,
    averageUsesPerActiveUser: activeUsers > 0 ? roundToOneDecimal(totalUses / activeUsers) : 0,
    medianUsesPerUser,
    usageDistribution: {
      zero: perUserTotals.filter((count) => count === 0).length,
      one: perUserTotals.filter((count) => count === 1).length,
      twoToFive: perUserTotals.filter((count) => count >= 2 && count <= 5).length,
      sixOrMore: perUserTotals.filter((count) => count >= 6).length,
    },
    byFeature,
  };
}

function normalizeOrganizationLimit(limit?: number): number {
  if (limit === undefined || !Number.isFinite(limit)) return ADMIN_ORGANIZATION_DEFAULT_LIMIT;
  return Math.min(ADMIN_ORGANIZATION_MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

export const listOrganizations = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    await requireAdmin(ctx);
    const organizations = await ctx.db.query('organizations').order('desc').take(normalizeOrganizationLimit(limit));

    return Promise.all(
      organizations.map(async (organization) => {
        const ownerUserId = getOrganizationOwnerId(organization);
        const [owner, creator, memberships, cohorts] = await Promise.all([
          ctx.db.get(ownerUserId),
          ctx.db.get(organization.createdBy),
          ctx.db
            .query('organizationMemberships')
            .withIndex('by_organization_status', (q) => q.eq('organizationId', organization._id).eq('status', 'active'))
            .take(ADMIN_ORGANIZATION_COUNT_LIMIT + 1),
          ctx.db
            .query('cohorts')
            .withIndex('by_organization', (q) => q.eq('organizationId', organization._id))
            .take(ADMIN_ORGANIZATION_COUNT_LIMIT + 1),
        ]);

        return {
          id: organization._id,
          name: organization.name,
          slug: organization.slug,
          status: isOrganizationActive(organization) ? ('active' as const) : ('archived' as const),
          owner: {
            userId: ownerUserId,
            email: owner?.email ?? null,
            name: owner?.name ?? null,
          },
          createdBy: {
            userId: organization.createdBy,
            email: creator?.email ?? null,
          },
          activeMemberCount: Math.min(memberships.length, ADMIN_ORGANIZATION_COUNT_LIMIT),
          activeMemberCountTruncated: memberships.length > ADMIN_ORGANIZATION_COUNT_LIMIT,
          cohortCount: Math.min(cohorts.length, ADMIN_ORGANIZATION_COUNT_LIMIT),
          cohortCountTruncated: cohorts.length > ADMIN_ORGANIZATION_COUNT_LIMIT,
          createdAt: organization.createdAt,
          updatedAt: organization.updatedAt,
        };
      }),
    );
  },
});

export const createOrganization = mutation({
  args: {
    name: v.string(),
    slug: v.string(),
    ownerEmail: v.string(),
  },
  handler: async (ctx, args) => {
    const adminUserId = await requireAdmin(ctx);
    const ownerEmail = normalizeEmail(args.ownerEmail);
    const owner = await findUserByEmail(ctx, ownerEmail);
    if (!owner?.email) {
      if (!validateEmail(ownerEmail).ok) {
        throw new ConvexError('Invalid owner email');
      }
      throw new ConvexError('Owner must already have a TOPTECH account');
    }

    const provisioned = await provisionOrganization(ctx, {
      name: args.name,
      slug: args.slug,
      ownerUserId: owner._id,
      ownerEmail: owner.email,
      createdByUserId: adminUserId,
    });

    return {
      ...provisioned,
      ownerUserId: owner._id,
      ownerEmail: normalizeEmail(owner.email),
    };
  },
});

/** The admin menu badge reads "99+" above 99, so each count stops one past it. */
const NAV_BADGE_LIMIT = 100;

/**
 * Diagnostic leads waiting for a first contact, as the admin list shows them:
 * one row per email (its latest submission), counted when that row is `new`.
 */
async function countNewDiagnosticLeads(ctx: QueryCtx): Promise<number> {
  const fresh = await ctx.db
    .query('careerDiagnosticLeads')
    .withIndex('by_status', (q) => q.eq('status', 'new'))
    .order('desc')
    .take(NAV_BADGE_LIMIT);
  const emails = [...new Set(fresh.map((row) => row.email))];
  const latest = await Promise.all(
    emails.map((email) =>
      ctx.db
        .query('careerDiagnosticLeads')
        .withIndex('by_email', (q) => q.eq('email', email))
        .order('desc')
        .first(),
    ),
  );
  return latest.filter((row) => row?.status === 'new').length;
}

/**
 * Pending counts for the admin menu: new leads (diagnostic and enterprise),
 * withdrawals to refund (Usuarios) and new feedback. Index reads only, each capped at NAV_BADGE_LIMIT. Admin only.
 */
export const navBadges = query({
  args: {},
  returns: v.object({ leads: v.number(), users: v.number(), reports: v.number() }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const [diagnostic, enterprise, feedback, withdrawals] = await Promise.all([
      countNewDiagnosticLeads(ctx),
      ctx.db
        .query('enterpriseLeads')
        .withIndex('by_status', (q) => q.eq('status', 'new'))
        .take(NAV_BADGE_LIMIT),
      ctx.db
        .query('feedback')
        .withIndex('by_status', (q) => q.eq('status', 'new'))
        .take(NAV_BADGE_LIMIT),
      ctx.db
        .query('withdrawalRequests')
        .withIndex('by_status', (q) => q.eq('status', 'received'))
        .take(NAV_BADGE_LIMIT),
    ]);
    return {
      leads: Math.min(diagnostic + enterprise.length, NAV_BADGE_LIMIT),
      users: withdrawals.length,
      reports: feedback.length,
    };
  },
});

/**
 * Get detailed stats for admin dashboard.
 * Uses tableCounts for exact totals, limited queries for recent activity.
 */
export const getDetailedStats = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const countsMap = await readCounts(ctx, ['users', 'cvRoasts', 'salaryAnalyses', 'linkedinReviews']);

    // Only fetch limited data for recent activity and time-based filtering
    // Aggressively reduced limits to avoid 16MB read limit
    const RECENT_LIMIT = 20;
    const [
      resourceFiles,
      whitelistedEmails,
      newsletterSubscribers,
      recentCvRoasts,
      recentSalaryAnalyses,
      recentLinkedinReviews,
      recentDownloads,
      recentUsers,
    ] = await Promise.all([
      ctx.db.query('resourceFiles').take(100),
      ctx.db.query('whitelistedEmails').take(100),
      ctx.db.query('newsletterSubscribers').take(500),
      ctx.db.query('cvRoasts').order('desc').take(RECENT_LIMIT),
      ctx.db.query('salaryAnalyses').order('desc').take(RECENT_LIMIT),
      ctx.db.query('linkedinReviews').order('desc').take(RECENT_LIMIT),
      ctx.db.query('resourceDownloads').order('desc').take(50),
      ctx.db.query('users').order('desc').take(RECENT_LIMIT),
    ]);

    // Total downloads from the exact per-resource counters
    const totalDownloads = (await exactDownloads(ctx.db, resourceFiles)).reduce((sum, count) => sum + count, 0);

    // Newsletter stats
    const activeSubscribers = newsletterSubscribers.filter((s) => s.status === 'active').length;

    // Get recent activity (last 15 items across all types)
    const recentActivity: ActivityItem[] = [
      ...recentCvRoasts.slice(0, 10).map((r) => ({
        type: 'cv' as const,
        createdAt: r.createdAt,
        data: { brutalityLevel: r.brutalityLevel, score: r.analysis.overallScore },
      })),
      ...recentSalaryAnalyses.slice(0, 10).map((s) => ({
        type: 'salary' as const,
        createdAt: s.createdAt,
        data: { role: s.formData.role, location: s.formData.location },
      })),
      ...recentLinkedinReviews.slice(0, 10).map((l) => ({
        type: 'linkedin' as const,
        createdAt: l.createdAt,
        data: { score: l.analysis.overallScore },
      })),
      ...recentDownloads.slice(0, 10).map((d) => ({
        type: 'download' as const,
        createdAt: d.createdAt,
        data: { resourceId: d.resourceSlug, email: d.email },
      })),
    ]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 15);

    // Stats by time period (last 7 days, last 30 days)
    // Note: These counts are approximations from recent records only
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
    const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;

    const last7Days = {
      cvRoasts: recentCvRoasts.filter((r) => r.createdAt > sevenDaysAgo).length,
      salaryAnalyses: recentSalaryAnalyses.filter((s) => s.createdAt > sevenDaysAgo).length,
      linkedinReviews: recentLinkedinReviews.filter((l) => l.createdAt > sevenDaysAgo).length,
      users: recentUsers.filter((u) => (u.createdAt ?? 0) > sevenDaysAgo).length,
    };

    const last30Days = {
      cvRoasts: recentCvRoasts.filter((r) => r.createdAt > thirtyDaysAgo).length,
      salaryAnalyses: recentSalaryAnalyses.filter((s) => s.createdAt > thirtyDaysAgo).length,
      linkedinReviews: recentLinkedinReviews.filter((l) => l.createdAt > thirtyDaysAgo).length,
      users: recentUsers.filter((u) => (u.createdAt ?? 0) > thirtyDaysAgo).length,
    };

    return {
      counts: {
        users: countsMap['users'] ?? 0,
        cvRoasts: countsMap['cvRoasts'] ?? 0,
        salaryAnalyses: countsMap['salaryAnalyses'] ?? 0,
        linkedinReviews: countsMap['linkedinReviews'] ?? 0,
        totalDownloads,
        whitelistedEmails: whitelistedEmails.length,
        newsletterSubscribers: activeSubscribers,
      },
      last7Days,
      last30Days,
      recentActivity,
    };
  },
});

/**
 * Get analytics data for admin stats page.
 * Uses tableCounts for totals, limited queries for daily breakdown.
 */
export const getAnalytics = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const countsMap = await readCounts(ctx, [
      'users',
      'cvRoasts',
      'salaryAnalyses',
      'linkedinReviews',
      'resourceDownloads',
    ]);

    // Only fetch recent records for daily breakdown (last 14 days worth)
    const RECENT_LIMIT = 100;
    const [users, cvRoasts, salaryAnalyses, linkedinReviews, resourceDownloads] = await Promise.all([
      ctx.db.query('users').order('desc').take(RECENT_LIMIT),
      ctx.db.query('cvRoasts').order('desc').take(RECENT_LIMIT),
      ctx.db.query('salaryAnalyses').order('desc').take(RECENT_LIMIT),
      ctx.db.query('linkedinReviews').order('desc').take(RECENT_LIMIT),
      ctx.db.query('resourceDownloads').order('desc').take(RECENT_LIMIT),
    ]);

    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;

    // Helper to get start of day (UTC)
    const startOfDay = (timestamp: number) => {
      const date = new Date(timestamp);
      date.setUTCHours(0, 0, 0, 0);
      return date.getTime();
    };

    // Generate last 14 days
    const days: { date: string; timestamp: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const dayStart = startOfDay(now - i * dayMs);
      const date = new Date(dayStart);
      days.push({
        date: date.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }),
        timestamp: dayStart,
      });
    }

    // Pre-compute counts per day in single pass using Map
    const buildDayCounts = (items: { createdAt?: number }[]) => {
      const counts = new Map<number, number>();
      for (const item of items) {
        const dayStart = startOfDay(item.createdAt ?? 0);
        counts.set(dayStart, (counts.get(dayStart) || 0) + 1);
      }
      return counts;
    };

    const cvCounts = buildDayCounts(cvRoasts);
    const salaryCounts = buildDayCounts(salaryAnalyses);
    const linkedinCounts = buildDayCounts(linkedinReviews);
    const downloadCounts = buildDayCounts(resourceDownloads);
    const userCounts = buildDayCounts(users);

    // Build daily data using pre-computed maps
    const dailyData = days.map((day) => ({
      date: day.date,
      cv: cvCounts.get(day.timestamp) || 0,
      salary: salaryCounts.get(day.timestamp) || 0,
      linkedin: linkedinCounts.get(day.timestamp) || 0,
      downloads: downloadCounts.get(day.timestamp) || 0,
      users: userCounts.get(day.timestamp) || 0,
    }));

    // Week over week comparison (from recent records)
    const thisWeekStart = startOfDay(now - 6 * dayMs);
    const lastWeekStart = startOfDay(now - 13 * dayMs);
    const lastWeekEnd = thisWeekStart;

    function countInRange(items: { createdAt?: number }[], start: number, end: number): number {
      return items.filter((item) => {
        const created = item.createdAt ?? 0;
        return created >= start && created < end;
      }).length;
    }

    const thisWeek = {
      cv: countInRange(cvRoasts, thisWeekStart, now),
      salary: countInRange(salaryAnalyses, thisWeekStart, now),
      linkedin: countInRange(linkedinReviews, thisWeekStart, now),
      downloads: countInRange(resourceDownloads, thisWeekStart, now),
      users: countInRange(users, thisWeekStart, now),
    };

    const lastWeek = {
      cv: countInRange(cvRoasts, lastWeekStart, lastWeekEnd),
      salary: countInRange(salaryAnalyses, lastWeekStart, lastWeekEnd),
      linkedin: countInRange(linkedinReviews, lastWeekStart, lastWeekEnd),
      downloads: countInRange(resourceDownloads, lastWeekStart, lastWeekEnd),
      users: countInRange(users, lastWeekStart, lastWeekEnd),
    };

    // Calculate percentage changes
    function calcChange(current: number, previous: number): number {
      if (previous === 0) return current > 0 ? 100 : 0;
      return Math.round(((current - previous) / previous) * 100);
    }

    const weekOverWeek = {
      cv: { current: thisWeek.cv, previous: lastWeek.cv, change: calcChange(thisWeek.cv, lastWeek.cv) },
      salary: {
        current: thisWeek.salary,
        previous: lastWeek.salary,
        change: calcChange(thisWeek.salary, lastWeek.salary),
      },
      linkedin: {
        current: thisWeek.linkedin,
        previous: lastWeek.linkedin,
        change: calcChange(thisWeek.linkedin, lastWeek.linkedin),
      },
      downloads: {
        current: thisWeek.downloads,
        previous: lastWeek.downloads,
        change: calcChange(thisWeek.downloads, lastWeek.downloads),
      },
      users: { current: thisWeek.users, previous: lastWeek.users, change: calcChange(thisWeek.users, lastWeek.users) },
    };

    // Tool distribution (exact counts from aggregation table)
    const cvCount = countsMap['cvRoasts'] ?? 0;
    const salaryCount = countsMap['salaryAnalyses'] ?? 0;
    const linkedinCount = countsMap['linkedinReviews'] ?? 0;
    const totalTools = cvCount + salaryCount + linkedinCount;
    const toolDistribution = {
      cv: { count: cvCount, percent: totalTools > 0 ? Math.round((cvCount / totalTools) * 100) : 0 },
      salary: { count: salaryCount, percent: totalTools > 0 ? Math.round((salaryCount / totalTools) * 100) : 0 },
      linkedin: { count: linkedinCount, percent: totalTools > 0 ? Math.round((linkedinCount / totalTools) * 100) : 0 },
    };

    // Totals (exact counts from aggregation table)
    const totals = {
      users: countsMap['users'] ?? 0,
      toolUses: totalTools,
      downloads: countsMap['resourceDownloads'] ?? 0,
    };

    return {
      dailyData,
      weekOverWeek,
      toolDistribution,
      totals,
    };
  },
});

/**
 * Newest checkout events read per coupon report. Each can cost one
 * stripeCustomers lookup and carries its raw Stripe payload (a few KB), so
 * 500 keeps the report under Convex's per-query index-read and bytes-read
 * limits; past it the result says `truncated`: coupon counts are then a lower
 * bound and the without-coupon split and usage an upper bound.
 */
export const COUPON_CHECKOUT_SCAN_LIMIT = 500;

/**
 * Exact new-user acquisition split for a rolling lookback window.
 *
 * A user is attributed to a coupon when they were created during the window
 * and a processed checkout.session.completed event in the same window contains
 * a Stripe discount. Raw webhook payloads are parsed in-place but never returned,
 * keeping customer identifiers and other Stripe PII out of the response.
 */
export const getCouponAcquisitionStats = query({
  args: {
    days: v.optional(v.number()),
  },
  handler: async (ctx, { days: requestedDays }) => {
    await requireAdmin(ctx);

    const days = Math.min(90, Math.max(1, Math.floor(requestedDays ?? 7)));
    const endAt = Date.now();
    const startAt = endAt - days * DAY_MS;

    const [userRows, checkoutRows, tableCounts] = await Promise.all([
      // Bounded like acquisition.getStats: each row may cost an auth-account lookup.
      ctx.db
        .query('users')
        .withIndex('by_creation_time', (q) => q.gte('_creationTime', startAt))
        .order('desc')
        .take(SIGNUP_SCAN_LIMIT + 1),
      ctx.db
        .query('billingEvents')
        .withIndex('by_type_createdAt', (q) => q.eq('type', 'checkout.session.completed').gte('createdAt', startAt))
        .order('desc')
        .take(COUPON_CHECKOUT_SCAN_LIMIT + 1),
      // Per-user counters for up to SIGNUP_SCAN_LIMIT users: one index read each would
      // pass Convex's per-function range limit, so this reads the whole table (it grows
      // with all users; getUsersWithCredits avoids it by paging).
      ctx.db.query('tableCounts').collect(),
    ]);

    const users = userRows.slice(0, SIGNUP_SCAN_LIMIT);
    const checkoutEvents = checkoutRows.slice(0, COUPON_CHECKOUT_SCAN_LIMIT);
    const truncated = userRows.length > SIGNUP_SCAN_LIMIT || checkoutRows.length > COUPON_CHECKOUT_SCAN_LIMIT;

    // Finished sign-ups only: no pending OTP, no seeded row that never signed in.
    const newUsers: typeof users = [];
    for (const user of users) {
      if (!user.isAdmin && (await isCompletedSignup(ctx.db, user))) newUsers.push(user);
    }
    const newUserIds = new Set(newUsers.map((user) => user._id as string));
    const parsedCheckouts: ParsedCheckoutDiscount[] = [];
    let malformedEvents = 0;

    for (const event of checkoutEvents) {
      if (event.status !== 'processed') continue;
      const checkout = parseCheckoutDiscount(event);
      if (checkout) parsedCheckouts.push(checkout);
      else malformedEvents += 1;
    }

    const customerIds = new Set(
      parsedCheckouts.map((checkout) => checkout.stripeCustomerId).filter((id): id is string => typeof id === 'string'),
    );
    const stripeCustomers = await Promise.all(
      [...customerIds].map((stripeCustomerId) =>
        ctx.db
          .query('stripeCustomers')
          .withIndex('by_stripeCustomerId', (q) => q.eq('stripeCustomerId', stripeCustomerId))
          .first(),
      ),
    );
    const userIdByCustomer = new Map(
      stripeCustomers
        .filter((customer) => customer !== null)
        .map((customer) => [customer.stripeCustomerId, customer.userId as string]),
    );
    const couponUserIds = new Set<string>();
    const couponGroups = new Map<
      string,
      {
        promotionCodeId?: string;
        couponId?: string;
        userIds: Set<string>;
        redemptions: number;
        amountDiscount: number;
        currency?: string;
      }
    >();

    let linkedCheckouts = 0;
    let discountedCheckouts = 0;

    for (const checkout of parsedCheckouts) {
      const userId =
        (checkout.appUserId && newUserIds.has(checkout.appUserId) ? checkout.appUserId : undefined) ??
        (checkout.stripeCustomerId ? userIdByCustomer.get(checkout.stripeCustomerId) : undefined);

      if (!userId || !newUserIds.has(userId)) continue;
      linkedCheckouts += 1;

      const usedCoupon = checkout.amountDiscount > 0 || Boolean(checkout.promotionCodeId) || Boolean(checkout.couponId);
      if (!usedCoupon) continue;

      discountedCheckouts += 1;
      couponUserIds.add(userId);

      const key =
        checkout.promotionCodeId ??
        (checkout.couponId ? `coupon:${checkout.couponId}` : `discount:${checkout.currency ?? 'unknown'}`);
      const group = couponGroups.get(key) ?? {
        promotionCodeId: checkout.promotionCodeId,
        couponId: checkout.couponId,
        userIds: new Set<string>(),
        redemptions: 0,
        amountDiscount: 0,
        currency: checkout.currency,
      };
      group.userIds.add(userId);
      group.redemptions += 1;
      group.amountDiscount += checkout.amountDiscount;
      couponGroups.set(key, group);
    }

    const daily = new Map<string, { total: number; withCoupon: number; withoutCoupon: number }>();
    for (const user of newUsers) {
      const date = new Date(user._creationTime).toISOString().slice(0, 10);
      const bucket = daily.get(date) ?? { total: 0, withCoupon: 0, withoutCoupon: 0 };
      bucket.total += 1;
      if (couponUserIds.has(user._id as string)) bucket.withCoupon += 1;
      else bucket.withoutCoupon += 1;
      daily.set(date, bucket);
    }

    const total = newUsers.length;
    const withCoupon = couponUserIds.size;
    const withoutCouponUserIds = new Set(
      newUsers.map((user) => user._id as string).filter((userId) => !couponUserIds.has(userId)),
    );

    return {
      period: { days, startAt, endAt },
      newUsers: {
        total,
        withCoupon,
        withoutCoupon: total - withCoupon,
        couponSharePct: total > 0 ? Math.round((withCoupon / total) * 1000) / 10 : 0,
      },
      checkouts: {
        linkedToNewUsers: linkedCheckouts,
        discounted: discountedCheckouts,
        malformedEvents,
      },
      daily: [...daily.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([date, counts]) => ({ date, ...counts })),
      usage: {
        withCoupon: summarizeFeatureUsage(couponUserIds, tableCounts),
        withoutCoupon: summarizeFeatureUsage(withoutCouponUserIds, tableCounts),
      },
      coupons: [...couponGroups.values()]
        .map((group) => ({
          promotionCodeId: group.promotionCodeId,
          couponId: group.couponId,
          uniqueUsers: group.userIds.size,
          redemptions: group.redemptions,
          amountDiscount: group.amountDiscount,
          currency: group.currency,
        }))
        .sort((left, right) => right.uniqueUsers - left.uniqueUsers),
      truncated,
    };
  },
});

/**
 * ASR quality stats for the voice pipeline (#3): hosted-Whisper latency
 * percentiles and the fallback rate to Web Speech.
 *
 * Scans a bounded window of the most recent mockInterviews (no index on
 * responseMethod), then aggregates in a single pass — same shape as the other
 * admin analytics queries. Records bucket by transcriptSource; latency
 * percentiles are computed only over Whisper sessions that carry asrLatencyMs.
 */
export const getAsrStats = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    // Bounded scan to stay under the 16MB read limit, consistent with the
    // other analytics queries. Voice volume is low, so 500 recent records
    // comfortably covers the active window.
    const SCAN_LIMIT = 500;
    const recent = await ctx.db.query('mockInterviews').order('desc').take(SCAN_LIMIT);

    // Only voice responses participate in ASR stats.
    const voice = recent.filter((m) => m.responseMethod === 'voice');
    const whisper = voice.filter((m) => m.transcriptSource === 'whisper');
    const webspeech = voice.filter((m) => m.transcriptSource === 'webspeech');
    // Voice sessions with no transcriptSource predate the pipeline (#1).
    const untracked = voice.length - whisper.length - webspeech.length;

    const latencies = whisper
      .map((m) => m.asrLatencyMs)
      .filter((l): l is number => typeof l === 'number')
      .sort((a, b) => a - b);

    const percentile = (sorted: number[], p: number): number => {
      if (sorted.length === 0) return 0;
      const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
      return sorted[Math.max(0, idx)];
    };

    // Fallback rate = share of tracked voice sessions that degraded to Web Speech.
    const tracked = whisper.length + webspeech.length;
    const fallbackRate = tracked > 0 ? Math.round((webspeech.length / tracked) * 1000) / 10 : 0;

    return {
      scannedRecords: recent.length,
      voiceSessions: voice.length,
      whisperSessions: whisper.length,
      webspeechSessions: webspeech.length,
      untrackedSessions: untracked,
      fallbackRatePct: fallbackRate,
      latencyMs: {
        p50: percentile(latencies, 50),
        p99: percentile(latencies, 99),
        samples: latencies.length,
      },
    };
  },
});

export const authorizeStudentProgressReport = internalQuery({
  args: {},
  handler: async (ctx): Promise<true> => {
    await requireAdmin(ctx);
    return true;
  },
});

/**
 * Audited release of a staff progress read, mirroring
 * `organizationProgress.finalizeRead`: it re-verifies the admin identity
 * mid-read and writes the audit row in the same transaction, so the action
 * cannot release the report without a persisted trace and no client can skip
 * it. The MCP wrapper's own `runAudited` row records the tool surface and
 * error outcomes; this row is the authoritative who-read-which-students record
 * for every invocation path (dashboard, MCP, direct call).
 */
export const finalizeStudentProgressReport = internalMutation({
  args: { userIds: v.array(v.id('users')) },
  returns: v.null(),
  handler: async (ctx, { userIds }) => {
    const adminUserId = await requireAdmin(ctx);
    await ctx.db.insert('mcpAuditLog', {
      tool: 'admin.getStudentProgressReport',
      role: 'admin',
      userId: adminUserId,
      argsSummary: JSON.stringify({ userCount: userIds.length }).slice(0, 500),
      studentUserIds: userIds,
      isError: false,
      at: Date.now(),
    });
    return null;
  },
});

export const getStudentProgressReportUser = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }): Promise<StudentReportUserSummary | null> => {
    const user = await ctx.db.get(userId);
    if (!user) return null;

    const profile = await ctx.db
      .query('userProfiles')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();

    return {
      userId,
      email: user.email ?? null,
      accountCreatedAt: user.createdAt ?? null,
      skippedOnboarding: user.skippedOnboarding ?? false,
      profileCreatedAt: profile?.createdAt ?? null,
      profileUpdatedAt: profile?.updatedAt ?? null,
      hasProfile: profile !== null,
    };
  },
});

export const getStudentProgressReportActivity = internalQuery({
  args: {
    userId: v.id('users'),
    source: v.union(
      v.literal('cv'),
      v.literal('linkedin'),
      v.literal('jobs'),
      v.literal('salary'),
      v.literal('interview'),
      v.literal('coverLetter'),
      v.literal('resume'),
    ),
  },
  handler: async (ctx, { userId, source }): Promise<ProgressActivitySummary> => {
    const limit = PROGRESS_ACTIVITY_LIMIT + 1;

    switch (source) {
      case 'cv': {
        const rows = await ctx.db
          .query('cvRoasts')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .order('desc')
          .take(limit);
        return summarizeProgressActivity(source, rows);
      }
      case 'linkedin': {
        const rows = await ctx.db
          .query('linkedinReviews')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .order('desc')
          .take(limit);
        return summarizeProgressActivity(source, rows);
      }
      case 'jobs': {
        const [rows, latestUpdated] = await Promise.all([
          ctx.db
            .query('jobApplications')
            .withIndex('by_userId', (q) => q.eq('userId', userId))
            .order('desc')
            .take(limit),
          ctx.db
            .query('jobApplications')
            .withIndex('by_userId_updatedAt', (q) => q.eq('userId', userId))
            .order('desc')
            .first(),
        ]);
        return {
          ...summarizeProgressActivity(source, rows, rows),
          latestUpdatedAt: latestUpdated?.updatedAt ?? null,
        };
      }
      case 'salary': {
        const rows = await ctx.db
          .query('salaryAnalyses')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .order('desc')
          .take(limit);
        return summarizeProgressActivity(source, rows);
      }
      case 'interview': {
        const rows = await ctx.db
          .query('mockInterviews')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .order('desc')
          .take(limit);
        return summarizeProgressActivity(source, rows);
      }
      case 'coverLetter': {
        const rows = await ctx.db
          .query('coverLetters')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .order('desc')
          .take(limit);
        return summarizeProgressActivity(source, rows);
      }
      case 'resume': {
        const rows = await ctx.db
          .query('generatedResumes')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .order('desc')
          .take(limit);
        return summarizeProgressActivity(source, rows);
      }
    }
  },
});

/**
 * Compact progress export for an explicit admin-selected set of users.
 *
 * The action splits each activity source into an isolated query transaction.
 * Each transaction reads at most nine potentially large documents, while the
 * whole request has a fixed upper bound for 25 selected users. Only compact
 * summaries cross into the action; sensitive source content never leaves the
 * data layer. Missing observations remain null.
 */
// eslint-disable-next-line @convex-dev/require-access-control -- admin check runs in internal authorizeStudentProgressReport and again in finalizeStudentProgressReport
export const getStudentProgressReport = action({
  args: {
    userIds: v.array(v.id('users')),
  },
  handler: async (ctx, { userIds }): Promise<StudentProgressReportResult> => {
    const uniqueUserIds = [...new Map(userIds.map((id) => [id.toString(), id])).values()];
    if (uniqueUserIds.length === 0 || uniqueUserIds.length > STUDENT_REPORT_MAX_USERS) {
      throw new ConvexError(`Select between 1 and ${STUDENT_REPORT_MAX_USERS} users`);
    }

    await ctx.runQuery(authorizeStudentProgressReportRef, {});

    const rows = await loadStudentProgressReportRows(ctx, uniqueUserIds);

    // Re-authorizes mid-read and writes the audit row; a failure here withholds
    // the report, so no staff progress read is ever released without a trace.
    await ctx.runMutation(finalizeStudentProgressReportRef, { userIds: uniqueUserIds });

    return {
      requestedCount: uniqueUserIds.length,
      foundCount: rows.length,
      missingCount: uniqueUserIds.length - rows.length,
      maxUsers: STUDENT_REPORT_MAX_USERS,
      readBudget: {
        activityDocumentsPerSource: PROGRESS_ACTIVITY_LIMIT + 1,
        maxDocuments: STUDENT_REPORT_MAX_DOCUMENTS,
      },
      rows,
    };
  },
});

// Users per page of the admin users list. A row reads about 16 index ranges
// (subscriptions, limits, newsletter, allowlist, one counter per feature, the
// voice counter and open calls, talk-pass licences) and small documents: at
// most ADMIN_ROW_SUBSCRIPTIONS subscriptions, a few open calls (never the
// settled ones, whose transcripts make them large) and, for a Free plan, the
// bounded licence reads of heldLicenseWindows. 50 rows keep a page well inside
// Convex's range and read limits whatever the size of the user base.
export const ADMIN_USERS_PAGE_MAX = 50;
// Subscriptions read per row, as the other newest-first per-user reads in billingHelpers.
const ADMIN_ROW_SUBSCRIPTIONS = 50;

/** One per-user counter, by its exact key (never a scan of tableCounts). */
async function lifetimeCountOf(db: QueryCtx['db'], key: string): Promise<number> {
  const row = await db
    .query('tableCounts')
    .withIndex('by_tableName', (q) => q.eq('tableName', key))
    .first();
  return row?.count ?? 0;
}

/**
 * The admin list row for one user, every field read by that user's own indexes.
 * `voiceSeeded`: the lifetime voice counter holds every settled call
 * (`isVoiceChargedSecondsSeeded`); until then the row says its voice minutes
 * are a lower bound.
 */
async function userWithCredits(ctx: QueryCtx, u: Doc<'users'>, now: number, voiceSeeded: boolean) {
  const email = u.email ? normalizeEmail(u.email) : null;
  const allowlistKey = u.email ? canonicalEmail(u.email) : null;
  const [userSubs, limits, subscriber, allowlistEntry] = await Promise.all([
    // Newest first, as entitlementsFrom expects.
    ctx.db
      .query('billingSubscriptions')
      .withIndex('by_user', (q) => q.eq('userId', u._id))
      .order('desc')
      .take(ADMIN_ROW_SUBSCRIPTIONS),
    ctx.db
      .query('userLimits')
      .withIndex('by_user', (q) => q.eq('userId', u._id))
      .first(),
    email
      ? ctx.db
          .query('newsletterSubscribers')
          .withIndex('by_email', (q) => q.eq('email', email))
          .first()
      : null,
    allowlistKey
      ? ctx.db
          .query('whitelistedEmails')
          .withIndex('by_email', (q) => q.eq('email', allowlistKey))
          .first()
      : null,
  ]);
  const isWhitelisted = allowlistEntry !== null;
  const overrides = { isAdmin: u.isAdmin, isTester: u.isTester, testerActivatedAt: u.testerActivatedAt };
  let entitlements = entitlementsFrom(userSubs, overrides, null, now);
  // Talk-pass windows are read only when a pass could apply, as getUserEntitlements does.
  if (entitlements.planCode === 'free') {
    entitlements = entitlementsFrom(userSubs, overrides, await heldLicenseWindows(ctx.db, u._id, now), now);
  }
  const limitOf = limitByFeature({
    entitlements: applyBlock(entitlements, limits),
    userLimits: limits,
    allowlisted: isWhitelisted,
  });

  // Mock interview credits are voice minutes (lifetime, as the other counts).
  const [voice, ...usedByFeature] = await Promise.all([
    lifetimeVoiceSeconds(ctx.db, u._id, now, voiceSeeded),
    ...FEATURE_KEYS.map((feature) =>
      feature === 'mockInterview' ? 0 : lifetimeCountOf(ctx.db, countKey(featureTableMap[feature], u._id)),
    ),
  ]);
  const voiceMinutes = Math.ceil(voice.seconds / 60);
  const credits = Object.fromEntries(
    FEATURE_KEYS.map((feature, i) => [
      feature,
      { used: feature === 'mockInterview' ? voiceMinutes : usedByFeature[i], limit: limitOf[feature] },
    ]),
  ) as Record<FeatureKey, { used: number; limit: number | null }>;
  // What the admin set, so the editor changes only those and the rest keep following the plan.
  const limitOverrides = Object.fromEntries(
    FEATURE_KEYS.flatMap((feature) => {
      const override = limits?.[FEATURE_LIMIT_FIELDS[feature]];
      return typeof override === 'number' ? [[feature, override]] : [];
    }),
  ) as Partial<Record<FeatureKey, number>>;

  return {
    id: u._id,
    email: u.email ?? '',
    createdAt: u.createdAt ?? 0,
    newsletterStatus: subscriber?.status ?? null,
    isBlocked: limits?.isBlocked ?? false,
    blockedReason: limits?.blockedReason,
    isWhitelisted,
    isAdmin: u.isAdmin ?? false,
    isTester: u.isTester ?? false,
    testerActivatedAt: u.testerActivatedAt,
    planCode: entitlements.planCode,
    credits,
    /** `credits.mockInterview.used` may be below the real minutes (see `lifetimeVoiceSeconds`). */
    mockInterviewUsedIsLowerBound: voice.isLowerBound,
    limitOverrides,
  };
}

/**
 * Rows one users page may read before Convex cuts it. Convex marks a page
 * `SplitRecommended` once its rows read pass half of `maximumRowsRead`, and
 * usePaginatedQuery splits on that too; with numItems + 1, every full page on
 * a large table (numItems 10, 25, 26 and 50) came back
 * SplitRecommended and would have been halved down to single rows. Twice
 * numItems plus 2 keeps a full fresh page (numItems rows) under the half
 * (pageStatus null on dev for 10 and 50) and forces the split of a page grown
 * past about 2 x numItems rows, the client's own rule.
 */
function usersPageRowsRead(numItems: number): number {
  return numItems * 2 + 2;
}

/**
 * One page of users (newest first) with their credit usage, limits and block
 * status. The plan and each limit are what the server grants
 * (`entitlementsFrom`, `limitByFeature`); `used` is the user's lifetime count
 * from its own tableCounts keys, so no table is ever scanned. Every field of a
 * row comes from that user's own index reads, so a row is right for any user
 * however many accounts, subscriptions or subscribers exist. `numItems` is
 * capped at ADMIN_USERS_PAGE_MAX. A loaded page is re-run with the end it first
 * reached, and new sign-ups land inside page 1 (newest first), so a loaded page
 * grows: past half its row budget (`usersPageRowsRead`) it comes back
 * SplitRecommended, and at the budget it stops with `SplitRequired`; both carry
 * a `splitCursor` and the client splits the page. While it waits to split, a
 * page can hold up to about 2 x ADMIN_USERS_PAGE_MAX + 2 users.
 */
export const getUsersWithCredits = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const now = Date.now();
    const numItems = Math.min(Math.max(1, Math.floor(paginationOpts.numItems)), ADMIN_USERS_PAGE_MAX);
    const result = await ctx.db
      .query('users')
      .order('desc')
      // Every request, re-runs included: a fresh full page stays under the split
      // threshold, a grown one is split (see usersPageRowsRead).
      .paginate({ ...paginationOpts, numItems, maximumRowsRead: usersPageRowsRead(numItems) });
    const voiceSeeded = await isVoiceChargedSecondsSeeded(ctx.db);
    const page = await Promise.all(result.page.map((u) => userWithCredits(ctx, u, now, voiceSeeded)));
    return { ...result, page };
  },
});

// Most rows one admin user search returns, and the longest search it takes.
export const ADMIN_USER_SEARCH_MAX = 50;
const ADMIN_USER_SEARCH_MAX_LENGTH = 254;
// The highest UTF-16 code unit: index strings sort by code unit, so every
// string that starts with `prefix` sorts in [prefix, prefix + PREFIX_END).
const PREFIX_END = '\uffff';

/**
 * Admin users whose email starts with `search` (case-insensitive), across the
 * whole user base: at most ADMIN_USER_SEARCH_MAX rows in email order, each in
 * the getUsersWithCredits row shape. Three index ranges find them:
 * - `email` with the lower-cased search: addresses are stored lower-cased,
 *   +tags included;
 * - `by_canonicalEmailKey` with the lower-cased search, when it has no `+`
 *   (the key drops +tags): it is lower-cased on every backfilled row, so it
 *   reaches mixed-case legacy addresses;
 * - `email` with the search as typed, when its case differs: a mixed-case
 *   legacy address typed with its own case.
 * Still missed: a mixed-case legacy address searched in another case when
 * its row has no canonicalEmailKey yet (dataMaintenance.backfillCanonicalEmailKeys
 * fills it) or the search has a `+`. `hasMore` is conservative: true when more
 * users match than were returned or a range filled up (it may hold more).
 */
export const searchUsersWithCredits = query({
  args: { search: v.string() },
  handler: async (ctx, { search }) => {
    await requireAdmin(ctx);
    const typed = search.trim();
    const prefix = normalizeEmail(search);
    if (!prefix) return { users: [], hasMore: false };
    if (prefix.length > ADMIN_USER_SEARCH_MAX_LENGTH) throw new ConvexError('Search is too long');

    const take = ADMIN_USER_SEARCH_MAX + 1;
    const emailRange = (start: string) =>
      ctx.db
        .query('users')
        .withIndex('email', (q) => q.gte('email', start).lt('email', start + PREFIX_END))
        .take(take);
    const [byEmail, byTypedCase, byCanonical] = await Promise.all([
      emailRange(prefix),
      typed === prefix ? [] : emailRange(typed),
      prefix.includes('+')
        ? []
        : ctx.db
            .query('users')
            .withIndex('by_canonicalEmailKey', (q) =>
              q.gte('canonicalEmailKey', prefix).lt('canonicalEmailKey', prefix + PREFIX_END),
            )
            .take(take),
    ]);

    const matches = new Map<string, { user: Doc<'users'>; email: string }>();
    for (const user of [...byEmail, ...byTypedCase, ...byCanonical]) {
      const email = user.email ? normalizeEmail(user.email) : '';
      if (email.startsWith(prefix)) matches.set(user._id.toString(), { user, email });
    }
    // Code-unit order (the order the indexes use), so the same rows make the cut on every call.
    const sorted = [...matches.values()]
      .sort((a, b) => (a.email < b.email ? -1 : a.email > b.email ? 1 : 0))
      .map(({ user }) => user);
    const now = Date.now();
    const voiceSeeded = await isVoiceChargedSecondsSeeded(ctx.db);
    const users = await Promise.all(
      sorted.slice(0, ADMIN_USER_SEARCH_MAX).map((u) => userWithCredits(ctx, u, now, voiceSeeded)),
    );
    return {
      users,
      hasMore:
        sorted.length > ADMIN_USER_SEARCH_MAX || [byEmail, byTypedCase, byCanonical].some((r) => r.length === take),
    };
  },
});

/**
 * Update user limits (admin action): one optional field per feature
 * (`FEATURE_LIMIT_FIELDS`). A number sets the override, null resets it to the
 * plan limit, an omitted field is left unchanged.
 */
const optionalLimit = v.optional(v.union(v.number(), v.null()));
const limitArgs = Object.fromEntries(
  Object.values(FEATURE_LIMIT_FIELDS).map((field) => [field, optionalLimit]),
) as Record<FeatureLimitField, typeof optionalLimit>;

export const updateUserLimits = mutation({
  args: {
    userId: v.id('users'),
    ...limitArgs,
  },
  handler: async (ctx, { userId, ...limitArgs }) => {
    await requireAdmin(ctx);
    const user = await ctx.db.get(userId);
    if (!user) {
      throw new Error('User not found');
    }

    const existing = await ctx.db
      .query('userLimits')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();

    // null clears the override (stored as absent); an omitted field is left as it is.
    const patch: Record<string, number | undefined> = {};
    for (const [key, val] of Object.entries(limitArgs)) {
      if (val === null) patch[key] = undefined;
      else if (val !== undefined) {
        if (!Number.isSafeInteger(val) || val < 0) {
          throw new Error(`${key} must be a whole number of 0 or more, or null to clear it.`);
        }
        patch[key] = val;
      }
    }

    if (existing) {
      await ctx.db.patch(existing._id, {
        ...patch,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert('userLimits', {
        userId,
        ...patch,
        isBlocked: false,
        updatedAt: Date.now(),
      });
    }

    return { success: true };
  },
});

/**
 * Toggle user block status (admin action).
 */
export const setUserBlocked = mutation({
  args: {
    userId: v.id('users'),
    isBlocked: v.boolean(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { userId, isBlocked, reason }) => {
    await requireAdmin(ctx);
    const user = await ctx.db.get(userId);
    if (!user) {
      throw new Error('User not found');
    }

    // Get existing limits record
    const existing = await ctx.db
      .query('userLimits')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        isBlocked,
        blockedReason: isBlocked ? reason : undefined,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert('userLimits', {
        userId,
        isBlocked,
        blockedReason: isBlocked ? reason : undefined,
        updatedAt: Date.now(),
      });
    }

    return { success: true, isBlocked };
  },
});

/**
 * Diagnostic query for a single user's billing state.
 * Returns user row, stripeCustomers, billingSubscriptions, userLimits,
 * and recent billingEvents that reference any of the user's Stripe customer IDs.
 */
export const getUserBillingDiagnostics = query({
  args: {
    email: v.optional(v.string()),
    userId: v.optional(v.id('users')),
  },
  handler: async (ctx, { email, userId }) => {
    await requireAdmin(ctx);
    if (!email && !userId) {
      throw new Error('Provide email or userId');
    }

    const user = userId
      ? await ctx.db.get(userId)
      : await ctx.db
          .query('users')
          .withIndex('email', (q) => q.eq('email', email!))
          .first();

    if (!user) {
      return { found: false, email, userId };
    }

    const [customers, subscriptions, limits, recentEvents] = await Promise.all([
      ctx.db
        .query('stripeCustomers')
        .withIndex('by_user', (q) => q.eq('userId', user._id))
        .collect(),
      ctx.db
        .query('billingSubscriptions')
        .withIndex('by_user', (q) => q.eq('userId', user._id))
        .collect(),
      ctx.db
        .query('userLimits')
        .withIndex('by_user', (q) => q.eq('userId', user._id))
        .first(),
      ctx.db.query('billingEvents').order('desc').take(500),
    ]);

    const customerIds = new Set(customers.map((c) => c.stripeCustomerId));
    const subscriptionIds = new Set(
      subscriptions.map((s) => s.stripeSubscriptionId).filter((id): id is string => Boolean(id)),
    );
    const sessionIds = new Set(
      subscriptions.map((s) => s.stripeCheckoutSessionId).filter((id): id is string => Boolean(id)),
    );

    const matchedEvents = recentEvents
      .filter((ev) => {
        const summary = ev.summary;
        if (summary) {
          return (
            (!!summary.customerId && customerIds.has(summary.customerId)) ||
            (!!summary.subscriptionId && subscriptionIds.has(summary.subscriptionId)) ||
            (!!summary.checkoutSessionId && sessionIds.has(summary.checkoutSessionId))
          );
        }
        const payload = ev.rawPayload ?? '';
        if (!payload) return false;
        for (const id of customerIds) if (payload.includes(id)) return true;
        for (const id of subscriptionIds) if (payload.includes(id)) return true;
        for (const id of sessionIds) if (payload.includes(id)) return true;
        if (user.email && payload.includes(user.email)) return true;
        return false;
      })
      .slice(0, 20)
      .map((ev) => ({
        _id: ev._id,
        stripeEventId: ev.stripeEventId,
        type: ev.type,
        status: ev.status,
        error: ev.error,
        createdAt: ev.createdAt,
        processedAt: ev.processedAt,
        summary: ev.summary,
        rawPayloadPreview: ev.rawPayload?.slice(0, 500),
      }));

    return {
      found: true,
      user: {
        _id: user._id,
        email: user.email,
        createdAt: user.createdAt,
        isAdmin: user.isAdmin ?? false,
        isTester: user.isTester ?? false,
        testerActivatedAt: user.testerActivatedAt,
      },
      stripeCustomers: customers,
      billingSubscriptions: subscriptions,
      userLimits: limits,
      recentEvents: matchedEvents,
      eventsScanned: recentEvents.length,
    };
  },
});

// Callers run requireAdmin first, at the top of their handler.
async function loadRefundableSubscription(
  ctx: QueryCtx,
  subscriptionId: Id<'billingSubscriptions'>,
  {
    allowCanceled = false,
    acceptStripeRefunded = false,
    noticeAt,
    now,
  }: { allowCanceled?: boolean; acceptStripeRefunded?: boolean; noticeAt?: number; now: number },
) {
  const subscription = await ctx.db.get(subscriptionId);
  if (!subscription) {
    throw new Error('Subscription not found');
  }
  if (!isLiveStatus(subscription.status) && !(allowCanceled && subscription.status === 'canceled')) {
    throw new Error(`Subscription is not active (status: ${subscription.status}).`);
  }
  // Counted from the withdrawal notice, not from this click (TRLGDCU arts. 104, 107).
  const notice = await resolveRefundNotice(ctx.db, subscription, { noticeAt, now, acceptStripeRefunded });
  return { subscription, ...notice };
}

const refundArgs = {
  subscriptionId: v.id('billingSubscriptions'),
  /** When an email withdrawal arrived (ms); ignored once the app recorded a request. */
  noticeAt: v.optional(v.number()),
};

/**
 * Step 1 of the admin "cancel with refund" (src/lib/billing/cancel-with-refund.ts):
 * check the purchase is refundable and return the Stripe ids to refund and
 * cancel. Convex holds no Stripe key, so the Stripe calls run in Next.js.
 * The notice (the app's withdrawal request, or `noticeAt` for one sent by
 * email) must fall in the 14-day withdrawal period; the refund is allowed
 * until 14 days after it.
 */
export const getRefundTarget = query({
  args: refundArgs,
  handler: async (ctx, { subscriptionId, noticeAt }) => {
    await requireAdmin(ctx);
    // A retry after a partial first attempt finds the row the refund webhook
    // already canceled; Stripe treats the repeat refund and cancel as no-ops.
    const { subscription, request } = await loadRefundableSubscription(ctx, subscriptionId, {
      allowCanceled: true,
      // A refund the webhook recorded (e.g. in the Dashboard) can still be finished by the admin.
      acceptStripeRefunded: true,
      noticeAt,
      now: Date.now(),
    });
    return {
      stripeSubscriptionId: subscription.stripeSubscriptionId,
      stripeCheckoutSessionId: subscription.stripeCheckoutSessionId,
      // Tags the Stripe refund; absent for a notice by email (recorded after the refund).
      ...(request && { withdrawalRequestId: request._id }),
      // Already refunded in Stripe (recorded by the webhook): finish without refunding again.
      ...(request?.status === 'refunded' &&
        request.refundSource === 'stripe' && {
          stripeRefund: { refundId: request.refundId, amountCents: request.refundAmountCents ?? 0 },
        }),
    };
  },
});

/**
 * Step 2 of the admin "cancel with refund": revoke the plan in Convex once
 * Stripe has refunded the payment (in full or in part) and canceled the
 * subscription, and record the withdrawal as refunded. A partial refund
 * revokes the plan too: the contract ends with the withdrawal.
 */
export const adminCancelWithRefund = mutation({
  args: {
    ...refundArgs,
    /** What Stripe refunded, in minor units. */
    refundAmountCents: v.optional(v.number()),
    refundId: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { subscriptionId, noticeAt, refundAmountCents, refundId, note }) => {
    const adminId = await requireAdmin(ctx);
    if (refundAmountCents !== undefined && (!Number.isInteger(refundAmountCents) || refundAmountCents < 0)) {
      throw new Error('refundAmountCents must be a whole number of cents, 0 or more.');
    }
    const nowMs = Date.now();
    // The refund and cancel webhooks often revoke the row before this runs;
    // an already-canceled row is the expected end state, not an error.
    const {
      subscription,
      request,
      noticeAt: notice,
    } = await loadRefundableSubscription(ctx, subscriptionId, {
      allowCanceled: true,
      // The refund webhook may have marked the request while Stripe was refunding.
      acceptStripeRefunded: true,
      noticeAt,
      now: nowMs,
    });

    await endPlan(ctx.db, subscription, nowMs);

    await markWithdrawalRefunded(ctx, subscription, {
      request,
      noticeAt: notice,
      adminId,
      source: noticeAt === undefined ? 'admin' : 'email',
      refundAmountCents,
      refundId,
      note,
      now: nowMs,
    });

    return { success: true };
  },
});

/**
 * Soft-resolve two overlapping one-off entitlements without deleting billing
 * evidence or changing Stripe. The retained row must already be valid access
 * for the same user and plan.
 */
export const resolveDuplicateOneOffEntitlement = internalMutation({
  args: {
    keepSubscriptionId: v.id('billingSubscriptions'),
    cancelSubscriptionId: v.id('billingSubscriptions'),
  },
  handler: async (ctx, { keepSubscriptionId, cancelSubscriptionId }) => {
    if (keepSubscriptionId === cancelSubscriptionId) throw new Error('Subscriptions must be different');

    const [keep, cancel] = await Promise.all([ctx.db.get(keepSubscriptionId), ctx.db.get(cancelSubscriptionId)]);
    if (!keep || !cancel) throw new Error('Subscription not found');
    if (keep.userId !== cancel.userId || keep.planCode !== cancel.planCode) {
      throw new Error('Subscriptions must belong to the same user and plan');
    }
    if (!isOneOffPlan(keep.planCode)) throw new Error('Only one-off entitlements can be resolved');

    const now = Date.now();
    if (!isLive(keep, now) || !isLiveStatus(cancel.status)) {
      throw new Error('Both subscriptions must be active');
    }

    await endPlan(ctx.db, cancel, now);

    if (cancel.stripeCheckoutSessionId) {
      const redemption = await ctx.db
        .query('voucherRedemptions')
        .withIndex('by_session', (q) => q.eq('stripeCheckoutSessionId', cancel.stripeCheckoutSessionId!))
        .first();
      if (redemption) {
        await ctx.db.patch(redemption._id, { status: 'superseded', resolvedAt: now });
      }
    }

    await ctx.db.insert('billingEvents', {
      stripeEventId: `admin-resolve:${cancelSubscriptionId}:${now}`,
      type: 'billing.integrity.resolved_duplicate_entitlement',
      status: 'processed',
      error: `Canceled duplicate ${cancelSubscriptionId}; kept ${keepSubscriptionId}`,
      createdAt: now,
      processedAt: now,
    });

    return { success: true, kept: keepSubscriptionId, canceled: cancelSubscriptionId };
  },
});

/**
 * One-time, dry-run-by-default backfill from verified Stripe checkout events
 * into the compact voucher ledger. Safe to rerun because checkout session IDs
 * are deduplicated.
 */
export const backfillVoucherRedemptions = internalMutation({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun = true }) => {
    const [events, customers, existingRedemptions] = await Promise.all([
      ctx.db
        .query('billingEvents')
        .withIndex('by_type_createdAt', (q) => q.eq('type', 'checkout.session.completed'))
        .collect(),
      ctx.db.query('stripeCustomers').collect(),
      ctx.db.query('voucherRedemptions').collect(),
    ]);
    const userByCustomer = new Map(customers.map((customer) => [customer.stripeCustomerId, customer.userId]));
    const existingSessions = new Set(existingRedemptions.map((row) => row.stripeCheckoutSessionId));
    const candidates: Array<{
      userId: Id<'users'>;
      planCode: PaidPlanCode;
      stripeEventId: string;
      stripeCheckoutSessionId: string;
      promotionCodeId?: string;
      amountDiscount: number;
      currency?: string;
      redeemedAt: number;
    }> = [];
    let malformed = 0;
    let unresolved = 0;

    for (const event of events) {
      const checkout = parseCheckoutDiscount(event);
      if (!checkout) {
        malformed += 1;
        continue;
      }
      if (!checkout.isFullDiscount) continue;
      if (!checkout.stripeCheckoutSessionId || !checkout.planCode) {
        unresolved += 1;
        continue;
      }
      if (existingSessions.has(checkout.stripeCheckoutSessionId)) continue;

      const userId = checkout.stripeCustomerId ? userByCustomer.get(checkout.stripeCustomerId) : undefined;
      if (!userId) {
        unresolved += 1;
        continue;
      }
      candidates.push({
        userId,
        planCode: checkout.planCode,
        stripeEventId: event.stripeEventId,
        stripeCheckoutSessionId: checkout.stripeCheckoutSessionId,
        promotionCodeId: checkout.promotionCodeId,
        amountDiscount: checkout.amountDiscount,
        currency: checkout.currency,
        redeemedAt: event.createdAt,
      });
      existingSessions.add(checkout.stripeCheckoutSessionId);
    }

    if (!dryRun) {
      for (const candidate of candidates) {
        await ctx.db.insert('voucherRedemptions', { ...candidate, status: 'confirmed' });
      }
    }

    return {
      dryRun,
      scanned: events.length,
      eligible: candidates.length,
      inserted: dryRun ? 0 : candidates.length,
      malformed,
      unresolved,
    };
  },
});

export const adminProvisionSubscription = mutation({
  args: {
    userId: v.id('users'),
    stripeCustomerId: v.string(),
    stripeSubscriptionId: v.optional(v.string()),
    stripeCheckoutSessionId: v.optional(v.string()),
    planCode: paidPlanCodeValidator,
    currentPeriodStart: v.optional(v.number()),
    currentPeriodEnd: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const user = await ctx.db.get(args.userId);
    if (!user) throw new Error('User not found');

    assertStripeIdentifier(args.stripeCustomerId, STRIPE_CUSTOMER_ID_PATTERN, 'Stripe customer ID');
    if (args.stripeSubscriptionId !== undefined) {
      assertStripeIdentifier(args.stripeSubscriptionId, STRIPE_SUBSCRIPTION_ID_PATTERN, 'Stripe subscription ID');
    }
    if (args.stripeCheckoutSessionId !== undefined) {
      assertStripeIdentifier(
        args.stripeCheckoutSessionId,
        STRIPE_CHECKOUT_SESSION_ID_PATTERN,
        'Stripe checkout session ID',
      );
    }
    assertOptionalTimestamp(args.currentPeriodStart, 'currentPeriodStart');
    assertOptionalTimestamp(args.currentPeriodEnd, 'currentPeriodEnd');
    if (
      args.currentPeriodStart !== undefined &&
      args.currentPeriodEnd !== undefined &&
      args.currentPeriodEnd <= args.currentPeriodStart
    ) {
      throw new Error('currentPeriodEnd must be later than currentPeriodStart');
    }

    const now = Date.now();
    const expiresAt = resolveSubscriptionExpiresAt(args.planCode, now, args.currentPeriodEnd);
    if (expiresAt !== undefined && expiresAt <= now) {
      throw new Error('One-off subscription expiry must be in the future');
    }

    const [customerRowsForUser, customerRowsForStripeId, userSubscriptions, rowsForSubscriptionId, rowsForSessionId] =
      await Promise.all([
        ctx.db
          .query('stripeCustomers')
          .withIndex('by_user', (q) => q.eq('userId', args.userId))
          .collect(),
        ctx.db
          .query('stripeCustomers')
          .withIndex('by_stripeCustomerId', (q) => q.eq('stripeCustomerId', args.stripeCustomerId))
          .collect(),
        ctx.db
          .query('billingSubscriptions')
          .withIndex('by_user', (q) => q.eq('userId', args.userId))
          .collect(),
        args.stripeSubscriptionId
          ? ctx.db
              .query('billingSubscriptions')
              .withIndex('by_stripeSubscriptionId', (q) => q.eq('stripeSubscriptionId', args.stripeSubscriptionId!))
              .collect()
          : Promise.resolve([]),
        args.stripeCheckoutSessionId
          ? ctx.db
              .query('billingSubscriptions')
              .withIndex('by_checkoutSessionId', (q) => q.eq('stripeCheckoutSessionId', args.stripeCheckoutSessionId!))
              .collect()
          : Promise.resolve([]),
      ]);

    if (customerRowsForUser.length > 1 || customerRowsForStripeId.length > 1) {
      throw new Error('Conflicting Stripe customer mappings require manual review');
    }
    if (customerRowsForUser[0] && customerRowsForUser[0].stripeCustomerId !== args.stripeCustomerId) {
      throw new Error('User is already linked to a different Stripe customer');
    }
    if (customerRowsForStripeId[0] && customerRowsForStripeId[0].userId !== args.userId) {
      throw new Error('Stripe customer is already linked to a different user');
    }
    if (rowsForSubscriptionId.length > 1 || rowsForSessionId.length > 1) {
      throw new Error('Duplicate Stripe subscription identifiers require manual review');
    }

    const identifierMatches = new Map<string, Doc<'billingSubscriptions'>>();
    for (const subscription of [...rowsForSubscriptionId, ...rowsForSessionId]) {
      identifierMatches.set(subscription._id.toString(), subscription);
    }
    if (identifierMatches.size > 1) {
      throw new Error('Stripe identifiers refer to different subscriptions');
    }

    let existingSubscription = [...identifierMatches.values()][0];
    if (existingSubscription && !subscriptionMatchesProvisionRequest(existingSubscription, args)) {
      throw new Error('Stripe identifier is already attached to a different subscription');
    }

    if (!existingSubscription && !args.stripeSubscriptionId && !args.stripeCheckoutSessionId) {
      const matchingRows = userSubscriptions.filter(
        (subscription) =>
          subscription.stripeSubscriptionId === undefined &&
          subscription.stripeCheckoutSessionId === undefined &&
          subscription.currentPeriodStart === args.currentPeriodStart &&
          subscription.currentPeriodEnd === args.currentPeriodEnd &&
          subscriptionMatchesProvisionRequest(subscription, args),
      );
      if (matchingRows.length > 1) {
        throw new Error('Duplicate manual subscription rows require review');
      }
      existingSubscription = matchingRows[0];
    }

    if (isOneOffPlan(args.planCode)) {
      const activeSamePlan = userSubscriptions.filter(
        (subscription) => subscription.planCode === args.planCode && isLive(subscription, now),
      );
      if (activeSamePlan.length > 1) {
        throw new Error('Multiple active one-off entitlements require manual resolution');
      }
      if (activeSamePlan.length === 1 && activeSamePlan[0]._id !== existingSubscription?._id) {
        throw new Error('An active one-off entitlement already exists for this plan');
      }
    }

    if (existingSubscription && existingSubscription.status !== 'active') {
      throw new Error('Existing subscription is not active; refusing to overwrite billing evidence');
    }

    if (customerRowsForUser.length === 0) {
      await ctx.db.insert('stripeCustomers', {
        userId: args.userId,
        stripeCustomerId: args.stripeCustomerId,
        email: user.email,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (existingSubscription) {
      return {
        provisioned: false,
        idempotent: true,
        userId: args.userId,
        subscriptionId: existingSubscription._id,
      };
    }

    const subscriptionId = await ctx.db.insert('billingSubscriptions', {
      userId: args.userId,
      planCode: args.planCode,
      status: 'active',
      stripeCustomerId: args.stripeCustomerId,
      stripeSubscriptionId: args.stripeSubscriptionId,
      stripeCheckoutSessionId: args.stripeCheckoutSessionId,
      currentPeriodStart: args.currentPeriodStart,
      currentPeriodEnd: args.currentPeriodEnd,
      expiresAt,
      lastStripeEventAt: now,
      createdAt: now,
      updatedAt: now,
    });

    return { provisioned: true, idempotent: false, userId: args.userId, subscriptionId };
  },
});
