// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  resolveFeatureLimitWithAdminOverride,
  getUserEntitlements,
  getUserActiveSubscription,
  getFeatureUsageCount,
  BILLING_DEFAULT_FEATURE_LIMIT,
  TESTER_DURATION_MS,
  featureTableMap,
  billingMonthStart,
  type EntitlementResult,
} from '../../../convex/lib/billingHelpers';
import {
  FREE_PLAN_PER_FEATURE_LIMITS,
  BASIC_PLAN_PER_FEATURE_LIMITS,
  PRO_MONTHLY_PER_FEATURE_LIMITS,
  PREMIUM_PLAN_PER_FEATURE_LIMITS,
  ELITE_PLAN_PER_FEATURE_LIMITS,
  type FeatureKey,
} from '@/lib/constants/plan-limits';
import {
  mockDb,
  mockSubscription,
  mockUserLimits,
  mockFeatureRow,
  DEFAULT_USER_ID,
} from '../../helpers/convex-mock-factory';
import { PLAN_LIMITS_DISPLAY } from '@/lib/constants/billing';

const DAY_MS = 24 * 60 * 60 * 1000;
const NINETY_DAYS_MS = 90 * DAY_MS;
const ONE_EIGHTY_DAYS_MS = 180 * DAY_MS;

describe('Plan limit constants', () => {
  const ALL_FEATURES: FeatureKey[] = ['cvRoast', 'salary', 'linkedin', 'mockInterview', 'coverLetter', 'resumeBuilder'];

  it('FREE limits are defined for all features', () => {
    for (const key of ALL_FEATURES) {
      expect(FREE_PLAN_PER_FEATURE_LIMITS[key]).toBeGreaterThanOrEqual(0);
    }
  });

  it('the pricing page shows the free limits the server enforces', () => {
    for (const key of ALL_FEATURES) {
      expect(PLAN_LIMITS_DISPLAY.free[key as keyof typeof PLAN_LIMITS_DISPLAY.free], key).toBe(
        FREE_PLAN_PER_FEATURE_LIMITS[key],
      );
    }
  });

  it('BASIC limits are >= FREE limits for each feature', () => {
    for (const key of ALL_FEATURES) {
      expect(BASIC_PLAN_PER_FEATURE_LIMITS[key]).toBeGreaterThanOrEqual(FREE_PLAN_PER_FEATURE_LIMITS[key]);
    }
  });

  it('PREMIUM limits are >= BASIC limits for each feature', () => {
    for (const key of ALL_FEATURES) {
      expect(PREMIUM_PLAN_PER_FEATURE_LIMITS[key]).toBeGreaterThanOrEqual(BASIC_PLAN_PER_FEATURE_LIMITS[key]);
    }
  });

  it('featureTableMap covers all feature keys', () => {
    for (const key of ALL_FEATURES) {
      expect(featureTableMap[key]).toBeDefined();
    }
  });
});

describe('resolveFeatureLimitWithAdminOverride', () => {
  const baseEntitlements: EntitlementResult = {
    planCode: 'pro_3m_150',
    status: 'active',
    modelTier: 'sonnet',
    canUsePremium: true,
    featureLimit: BILLING_DEFAULT_FEATURE_LIMIT,
    usageWindow: 'subscription',
    perFeatureLimits: PREMIUM_PLAN_PER_FEATURE_LIMITS,
  };

  it('returns per-feature limit from entitlements when no admin override', () => {
    const result = resolveFeatureLimitWithAdminOverride(baseEntitlements, null, 'cvRoast');
    expect(result).toBe(PREMIUM_PLAN_PER_FEATURE_LIMITS.cvRoast);
  });

  it('returns admin override when userLimits has a number for the feature', () => {
    const limits = mockUserLimits({ cvRoastLimit: 99 });
    const result = resolveFeatureLimitWithAdminOverride(baseEntitlements, limits as never, 'cvRoast');
    expect(result).toBe(99);
  });

  it('falls back to per-feature limit when admin override is undefined', () => {
    const limits = mockUserLimits({ cvRoastLimit: undefined });
    const result = resolveFeatureLimitWithAdminOverride(baseEntitlements, limits as never, 'cvRoast');
    expect(result).toBe(PREMIUM_PLAN_PER_FEATURE_LIMITS.cvRoast);
  });

  it('falls back to featureLimit when no perFeatureLimits defined', () => {
    const noPerFeature: EntitlementResult = { ...baseEntitlements, perFeatureLimits: undefined };
    const result = resolveFeatureLimitWithAdminOverride(noPerFeature, null, 'cvRoast');
    expect(result).toBe(BILLING_DEFAULT_FEATURE_LIMIT);
  });

  it('applies override of 0 (blocks feature)', () => {
    const limits = mockUserLimits({ salaryLimit: 0 });
    const result = resolveFeatureLimitWithAdminOverride(baseEntitlements, limits as never, 'salary');
    expect(result).toBe(0);
  });

  it('applies override for each feature key independently', () => {
    const limits = mockUserLimits({ cvRoastLimit: 10, salaryLimit: 20 });
    expect(resolveFeatureLimitWithAdminOverride(baseEntitlements, limits as never, 'cvRoast')).toBe(10);
    expect(resolveFeatureLimitWithAdminOverride(baseEntitlements, limits as never, 'salary')).toBe(20);
    expect(resolveFeatureLimitWithAdminOverride(baseEntitlements, limits as never, 'linkedin')).toBe(
      PREMIUM_PLAN_PER_FEATURE_LIMITS.linkedin,
    );
  });
});

describe('getUserActiveSubscription', () => {
  const NOW = Date.now();

  it('returns null when no subscriptions exist', async () => {
    const db = mockDb({ billingSubscriptions: [] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result).toBeNull();
  });

  it('returns the only subscription even if not active', async () => {
    const sub = mockSubscription({ status: 'canceled', planCode: 'pro_3m_150' });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result).not.toBeNull();
    expect(result!.subscription.planCode).toBe('pro_3m_150');
  });

  it('prioritizes elite over pro when both active', async () => {
    const elite = mockSubscription({ _id: 'sub_elite' as never, planCode: 'elite_6m_1500', status: 'active' });
    const pro = mockSubscription({ _id: 'sub_pro' as never, planCode: 'pro_3m_150', status: 'active' });
    const db = mockDb({ billingSubscriptions: [pro, elite] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result!.subscription.planCode).toBe('elite_6m_1500');
  });

  it('prioritizes pro over followup when both active', async () => {
    const pro = mockSubscription({ _id: 'sub_pro' as never, planCode: 'pro_3m_150', status: 'active' });
    const followup = mockSubscription({ _id: 'sub_fol' as never, planCode: 'followup_monthly_1999', status: 'active' });
    const db = mockDb({ billingSubscriptions: [followup, pro] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result!.subscription.planCode).toBe('pro_3m_150');
  });

  it('prioritizes pro_3m over pro_monthly when both active', async () => {
    const pro3m = mockSubscription({
      _id: 'sub_3m' as never,
      planCode: 'pro_3m_150',
      status: 'active',
      expiresAt: NOW + 1000000,
    });
    const proMonthly = mockSubscription({ _id: 'sub_mo' as never, planCode: 'pro_monthly_4900', status: 'active' });
    const db = mockDb({ billingSubscriptions: [proMonthly, pro3m] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result!.subscription.planCode).toBe('pro_3m_150');
  });

  it('prioritizes pro_monthly over followup when both active', async () => {
    const proMonthly = mockSubscription({ _id: 'sub_mo' as never, planCode: 'pro_monthly_4900', status: 'active' });
    const followup = mockSubscription({ _id: 'sub_fol' as never, planCode: 'followup_monthly_1999', status: 'active' });
    const db = mockDb({ billingSubscriptions: [followup, proMonthly] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result!.subscription.planCode).toBe('pro_monthly_4900');
  });

  it('treats expired one-off as expired status', async () => {
    const expired = mockSubscription({
      planCode: 'pro_3m_150',
      status: 'active',
      expiresAt: NOW - 1000,
    });
    const db = mockDb({ billingSubscriptions: [expired] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result!.effectiveStatus).toBe('expired');
  });

  it('keeps one-off active when not expired', async () => {
    const active = mockSubscription({
      planCode: 'elite_6m_1500',
      status: 'active',
      expiresAt: NOW + 1000000,
    });
    const db = mockDb({ billingSubscriptions: [active] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result!.effectiveStatus).toBe('active');
  });

  it('skips expired elite and falls back to active pro', async () => {
    const expiredElite = mockSubscription({
      _id: 'sub_elite' as never,
      planCode: 'elite_6m_1500',
      status: 'active',
      expiresAt: NOW - 1000,
    });
    const activePro = mockSubscription({
      _id: 'sub_pro' as never,
      planCode: 'pro_3m_150',
      status: 'active',
      expiresAt: NOW + 1000000,
    });
    const db = mockDb({ billingSubscriptions: [expiredElite, activePro] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result!.subscription.planCode).toBe('pro_3m_150');
  });

  it('recognizes trialing as active', async () => {
    const trialing = mockSubscription({ planCode: 'followup_monthly_1999', status: 'trialing' });
    const db = mockDb({ billingSubscriptions: [trialing] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result!.effectiveStatus).toBe('trialing');
    expect(result!.subscription.planCode).toBe('followup_monthly_1999');
  });
});

describe('getUserEntitlements', () => {
  const NOW = Date.now();

  it('returns elite entitlements for admin users', async () => {
    const db = mockDb({ billingSubscriptions: [] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW, { isAdmin: true });
    expect(result.planCode).toBe('elite_6m_1500');
    expect(result.status).toBe('active');
    expect(result.modelTier).toBe('sonnet');
    expect(result.canUsePremium).toBe(true);
    expect(result.usageWindow).toBe('unlimited');
    // Display-only, but it is shown next to "Elite": the Elite table, not Premium's.
    expect(result.perFeatureLimits).toEqual(ELITE_PLAN_PER_FEATURE_LIMITS);
  });

  it('returns premium entitlements for active tester within 30 days', async () => {
    const db = mockDb({ billingSubscriptions: [] });
    const activatedAt = NOW - 10 * 24 * 60 * 60 * 1000; // 10 days ago
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW, {
      isTester: true,
      testerActivatedAt: activatedAt,
    });
    expect(result.planCode).toBe('elite_6m_1500');
    expect(result.status).toBe('active');
    expect(result.expiresAt).toBe(activatedAt + TESTER_DURATION_MS);
  });

  it('falls through to subscription for expired tester (>30 days)', async () => {
    const db = mockDb({ billingSubscriptions: [] });
    const activatedAt = NOW - 31 * 24 * 60 * 60 * 1000; // 31 days ago
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW, {
      isTester: true,
      testerActivatedAt: activatedAt,
    });
    expect(result.planCode).toBe('free');
    expect(result.status).toBe('none');
  });

  it('returns free tier when no subscription exists', async () => {
    const db = mockDb({ billingSubscriptions: [] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never);
    expect(result.planCode).toBe('free');
    expect(result.status).toBe('none');
    expect(result.modelTier).toBe('haiku');
    expect(result.canUsePremium).toBe(false);
    expect(result.featureLimit).toBe(1);
    expect(result.usageWindow).toBe('lifetime');
  });

  it('returns elite entitlements for active elite subscription', async () => {
    const expiresAt = NOW + 90 * 24 * 60 * 60 * 1000;
    const sub = mockSubscription({ planCode: 'elite_6m_1500', status: 'active', expiresAt });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW);
    expect(result.planCode).toBe('elite_6m_1500');
    expect(result.modelTier).toBe('sonnet');
    expect(result.usageWindow).toBe('subscription');
    expect(result.subscriptionStartAt).toBe(expiresAt - ONE_EIGHTY_DAYS_MS);
  });

  it('returns 90-day Elite entitlements for an active elite_3m_500 purchase', async () => {
    const expiresAt = NOW + 60 * 24 * 60 * 60 * 1000;
    const sub = mockSubscription({ planCode: 'elite_3m_500', status: 'active', expiresAt });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW);
    expect(result).toMatchObject({
      planCode: 'elite_3m_500',
      status: 'active',
      modelTier: 'sonnet',
      canUsePremium: true,
      usageWindow: 'subscription',
      subscriptionStartAt: expiresAt - NINETY_DAYS_MS,
      perFeatureLimits: ELITE_PLAN_PER_FEATURE_LIMITS,
      expiresAt,
    });
  });

  it('drops an elite_3m_500 purchase to free once it has expired', async () => {
    const sub = mockSubscription({ planCode: 'elite_3m_500', status: 'active', expiresAt: NOW });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW);
    expect(result).toMatchObject({ planCode: 'free', status: 'expired', modelTier: 'haiku' });
  });

  it('prefers an active elite_3m_500 over an active Pro purchase', async () => {
    const pro = mockSubscription({
      _id: 'sub_pro' as never,
      planCode: 'pro_3m_150',
      status: 'active',
      expiresAt: NOW + 1000,
    });
    const elite = mockSubscription({
      _id: 'sub_elite3' as never,
      planCode: 'elite_3m_500',
      status: 'active',
      expiresAt: NOW + 1000,
    });
    const db = mockDb({ billingSubscriptions: [pro, elite] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result!.subscription.planCode).toBe('elite_3m_500');
  });

  it('returns pro entitlements for active pro subscription', async () => {
    const expiresAt = NOW + 30 * 24 * 60 * 60 * 1000;
    const sub = mockSubscription({ planCode: 'pro_3m_150', status: 'active', expiresAt });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW);
    expect(result.planCode).toBe('pro_3m_150');
    expect(result.modelTier).toBe('sonnet');
    expect(result.usageWindow).toBe('subscription');
    expect(result.subscriptionStartAt).toBe(expiresAt - NINETY_DAYS_MS);
  });

  it('returns pro_monthly entitlements for active pro_monthly subscription', async () => {
    const sub = mockSubscription({ planCode: 'pro_monthly_4900', status: 'active' });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW);
    expect(result.planCode).toBe('pro_monthly_4900');
    expect(result.modelTier).toBe('sonnet');
    expect(result.canUsePremium).toBe(true);
    expect(result.usageWindow).toBe('monthly');
    expect(result.perFeatureLimits).toEqual(PRO_MONTHLY_PER_FEATURE_LIMITS);
  });

  it('returns expired entitlements for canceled pro_monthly subscription', async () => {
    const sub = mockSubscription({ planCode: 'pro_monthly_4900', status: 'canceled' });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW);
    expect(result.planCode).toBe('free');
    expect(result.status).toBe('canceled');
    expect(result.modelTier).toBe('haiku');
  });

  it('returns followup entitlements for active followup subscription', async () => {
    const sub = mockSubscription({ planCode: 'followup_monthly_1999', status: 'active' });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW);
    expect(result.planCode).toBe('followup_monthly_1999');
    expect(result.modelTier).toBe('haiku');
    expect(result.canUsePremium).toBe(false);
    expect(result.usageWindow).toBe('monthly');
    expect(result.perFeatureLimits).toEqual(BASIC_PLAN_PER_FEATURE_LIMITS);
  });

  it('returns expired/free entitlements for expired one-off', async () => {
    const sub = mockSubscription({
      planCode: 'pro_3m_150',
      status: 'active',
      expiresAt: NOW - 1000,
    });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW);
    expect(result.planCode).toBe('free');
    expect(result.modelTier).toBe('haiku');
    expect(result.usageWindow).toBe('lifetime');
  });

  it('returns free entitlements for canceled subscription', async () => {
    const sub = mockSubscription({ planCode: 'followup_monthly_1999', status: 'canceled' });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW);
    expect(result.planCode).toBe('free');
    expect(result.status).toBe('canceled');
  });

  it('maps active legacy basic plans to followup-equivalent entitlements', async () => {
    const sub = mockSubscription({ planCode: 'basic_monthly_19', status: 'active' });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW);
    // Legacy subscribers must keep paid entitlements, not silently drop to free
    expect(result.planCode).toBe('basic_monthly_19');
    expect(result.usageWindow).toBe('monthly');
    expect(result.modelTier).toBe('haiku');
  });

  it('maps active legacy premium_3m_oneoff to pro-equivalent entitlements', async () => {
    const sub = mockSubscription({ planCode: 'premium_3m_oneoff', status: 'active', expiresAt: NOW + 100000 });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW);
    expect(result.planCode).toBe('premium_3m_oneoff');
    expect(result.canUsePremium).toBe(true);
    expect(result.usageWindow).toBe('subscription');
  });

  it('treats expired legacy premium_3m_oneoff as expired (free entitlements)', async () => {
    const sub = mockSubscription({ planCode: 'premium_3m_oneoff', status: 'active', expiresAt: NOW - 1000 });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW);
    expect(result.planCode).toBe('free');
    expect(result.status).toBe('expired');
  });

  it('sets featureLimit to 0 when user is blocked', async () => {
    const sub = mockSubscription({ planCode: 'elite_6m_1500', status: 'active', expiresAt: NOW + 100000 });
    const limits = mockUserLimits({ isBlocked: true, blockedReason: 'abuse' });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, limits as never, NOW);
    expect(result.featureLimit).toBe(0);
  });

  it('blocks an account with no subscription rows too, feature by feature', async () => {
    const limits = mockUserLimits({ isBlocked: true, blockedReason: 'abuse' });
    const db = mockDb({ billingSubscriptions: [] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, limits as never, NOW);
    expect(result.planCode).toBe('free');
    expect(result.featureLimit).toBe(0);
    expect(Object.values(result.perFeatureLimits ?? {}).length).toBeGreaterThan(0);
    expect(Object.values(result.perFeatureLimits ?? {}).every((limit) => limit === 0)).toBe(true);
  });

  it('does not block when isBlocked is false', async () => {
    const sub = mockSubscription({ planCode: 'elite_6m_1500', status: 'active', expiresAt: NOW + 100000 });
    const limits = mockUserLimits({ isBlocked: false });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, limits as never, NOW);
    expect(result.featureLimit).toBe(BILLING_DEFAULT_FEATURE_LIMIT);
  });

  it('admin override takes priority over tester', async () => {
    const db = mockDb({ billingSubscriptions: [] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW, {
      isAdmin: true,
      isTester: true,
      testerActivatedAt: NOW - 10 * 24 * 60 * 60 * 1000,
    });
    expect(result.planCode).toBe('elite_6m_1500');
    expect(result.usageWindow).toBe('unlimited');
  });

  it('tester without testerActivatedAt falls through', async () => {
    const db = mockDb({ billingSubscriptions: [] });
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW, {
      isTester: true,
    });
    expect(result.planCode).toBe('free');
  });
});

describe('getFeatureUsageCount', () => {
  const NOW = Date.now();
  const ONE_DAY = 24 * 60 * 60 * 1000;

  it('returns 0 for unlimited window', async () => {
    const rows = [mockFeatureRow(), mockFeatureRow()];
    const db = mockDb({ cvRoasts: rows });
    const result = await getFeatureUsageCount(
      db as never,
      DEFAULT_USER_ID as never,
      'cvRoast',
      'unlimited',
      NOW,
      undefined,
      Infinity,
    );
    expect(result).toBe(0);
  });

  it('returns total count for lifetime window', async () => {
    const rows = [
      mockFeatureRow({ createdAt: NOW - 365 * ONE_DAY }),
      mockFeatureRow({ createdAt: NOW - 30 * ONE_DAY }),
      mockFeatureRow({ createdAt: NOW }),
    ];
    const db = mockDb({ cvRoasts: rows });
    const result = await getFeatureUsageCount(
      db as never,
      DEFAULT_USER_ID as never,
      'cvRoast',
      'lifetime',
      NOW,
      undefined,
      Infinity,
    );
    expect(result).toBe(3);
  });

  it('returns only current month rows for monthly window', async () => {
    const startOfMonth = new Date(new Date(NOW).getFullYear(), new Date(NOW).getMonth(), 1).getTime();
    const rows = [
      mockFeatureRow({ createdAt: startOfMonth - ONE_DAY }), // last month
      mockFeatureRow({ createdAt: startOfMonth + 1000 }), // this month
      mockFeatureRow({ createdAt: NOW }), // this month
    ];
    const db = mockDb({ salaryAnalyses: rows });
    const result = await getFeatureUsageCount(
      db as never,
      DEFAULT_USER_ID as never,
      'salary',
      'monthly',
      NOW,
      undefined,
      Infinity,
    );
    expect(result).toBe(2);
  });

  it('returns only rows since subscription start for subscription window', async () => {
    const subscriptionStart = NOW - 10 * ONE_DAY;
    const rows = [
      mockFeatureRow({ createdAt: subscriptionStart - ONE_DAY }), // before sub
      mockFeatureRow({ createdAt: subscriptionStart + 1000 }), // during sub
      mockFeatureRow({ createdAt: NOW }), // during sub
    ];
    const db = mockDb({ linkedinReviews: rows });
    const result = await getFeatureUsageCount(
      db as never,
      DEFAULT_USER_ID as never,
      'linkedin',
      'subscription',
      NOW,
      subscriptionStart,
      Infinity,
    );
    expect(result).toBe(2);
  });

  it('uses 0 as default subscriptionStartAt when not provided', async () => {
    const rows = [mockFeatureRow({ createdAt: 1000 })];
    const db = mockDb({ mockInterviews: rows });
    const result = await getFeatureUsageCount(
      db as never,
      DEFAULT_USER_ID as never,
      'mockInterview',
      'subscription',
      NOW,
      undefined,
      Infinity,
    );
    expect(result).toBe(1);
  });

  it('returns 0 when no rows exist', async () => {
    const db = mockDb({ cvRoasts: [] });
    const result = await getFeatureUsageCount(
      db as never,
      DEFAULT_USER_ID as never,
      'cvRoast',
      'lifetime',
      NOW,
      undefined,
      Infinity,
    );
    expect(result).toBe(0);
  });

  it('stops counting at the limit it is compared with', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => mockFeatureRow({ createdAt: NOW - i }));
    const db = mockDb({ cvRoasts: rows });
    const result = await getFeatureUsageCount(
      db as never,
      DEFAULT_USER_ID as never,
      'cvRoast',
      'lifetime',
      NOW,
      undefined,
      3,
    );
    expect(result).toBe(3);
  });

  it('maps feature keys to correct tables', () => {
    expect(featureTableMap.cvRoast).toBe('cvRoasts');
    expect(featureTableMap.salary).toBe('salaryAnalyses');
    expect(featureTableMap.linkedin).toBe('linkedinReviews');
    expect(featureTableMap.mockInterview).toBe('mockInterviews');
    expect(featureTableMap.coverLetter).toBe('coverLetters');
    expect(featureTableMap.resumeBuilder).toBe('resumeAssists');
  });
});

describe('edge cases: subscriptionStartAt = 0', () => {
  const NOW = Date.now();

  it('should count all rows when subscriptionStartAt is 0', async () => {
    const rows = [
      mockFeatureRow({ createdAt: 1000 }),
      mockFeatureRow({ createdAt: NOW - 1000 }),
      mockFeatureRow({ createdAt: NOW }),
    ];
    const db = mockDb({ cvRoasts: rows });
    const result = await getFeatureUsageCount(
      db as never,
      DEFAULT_USER_ID as never,
      'cvRoast',
      'subscription',
      NOW,
      0,
      Infinity,
    );
    expect(result).toBe(3);
  });

  it('should treat expiresAt = 0 as falsy (no expiry set) → active', async () => {
    const sub = mockSubscription({ planCode: 'pro_3m_150', status: 'active', expiresAt: 0 });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result!.effectiveStatus).toBe('active');
  });
});

describe('edge cases: boundary timestamps', () => {
  const NOW = Date.now();

  it('should treat expiresAt == NOW as expired', async () => {
    const sub = mockSubscription({ planCode: 'elite_6m_1500', status: 'active', expiresAt: NOW });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    // expiresAt <= now means expired in the source logic
    expect(result!.effectiveStatus).toBe('expired');
  });

  it('should treat expiresAt == NOW + 1 as active', async () => {
    const sub = mockSubscription({ planCode: 'elite_6m_1500', status: 'active', expiresAt: NOW + 1 });
    const db = mockDb({ billingSubscriptions: [sub] });
    const result = await getUserActiveSubscription(db as never, DEFAULT_USER_ID as never, NOW);
    expect(result!.effectiveStatus).toBe('active');
  });

  it('should handle tester at exact 30-day boundary', async () => {
    const db = mockDb({ billingSubscriptions: [] });
    const exactBoundary = NOW - TESTER_DURATION_MS;
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW, {
      isTester: true,
      testerActivatedAt: exactBoundary,
    });
    // At exact boundary: activatedAt + duration == NOW, means expired
    expect(result.planCode).toBe('free');
  });

  it('should handle tester 1ms before boundary as active', async () => {
    const db = mockDb({ billingSubscriptions: [] });
    const justBefore = NOW - TESTER_DURATION_MS + 1;
    const result = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, NOW, {
      isTester: true,
      testerActivatedAt: justBefore,
    });
    expect(result.planCode).toBe('elite_6m_1500');
  });
});

describe('monthly plans count usage per billing period', () => {
  async function usedAt(
    now: number,
    periodStart: number,
    cvRoasts: Array<ReturnType<typeof mockFeatureRow>>,
    sub = mockSubscription({
      planCode: 'pro_monthly_4900',
      status: 'active',
      createdAt: periodStart,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodStart + 30 * DAY_MS,
    }),
  ) {
    const db = mockDb({ billingSubscriptions: [sub], cvRoasts });
    const entitlements = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, now);
    expect(entitlements.usageWindow).toBe('monthly');
    return getFeatureUsageCount(
      db as never,
      DEFAULT_USER_ID as never,
      'cvRoast',
      entitlements.usageWindow,
      now,
      entitlements.subscriptionStartAt,
      Infinity,
    );
  }

  it('does not reset on the first of the calendar month', async () => {
    // Bought on 30 Nov; two uses that day still count at 01:00 Madrid on 1 Dec.
    const periodStart = Date.UTC(2026, 10, 30, 10);
    const used = await usedAt(Date.UTC(2026, 11, 1, 0, 30), periodStart, [
      mockFeatureRow({ createdAt: periodStart + 1000 }),
      mockFeatureRow({ createdAt: periodStart + 2000 }),
    ]);
    expect(used).toBe(2);
  });

  it('does not charge Free uses made earlier that month to the paid period', async () => {
    // A Free use on 5 Nov, then bought on 10 Nov: the paid month starts empty.
    const periodStart = Date.UTC(2026, 10, 10);
    const used = await usedAt(Date.UTC(2026, 10, 20), periodStart, [
      mockFeatureRow({ createdAt: Date.UTC(2026, 10, 5) }),
    ]);
    expect(used).toBe(0);
  });

  it('resets a yearly plan with a monthly allowance every billing month', async () => {
    // basic_yearly_180: billed on 10 Jan for the year; on 15 Mar the month began on 10 Mar.
    const periodStart = Date.UTC(2026, 0, 10);
    const sub = mockSubscription({
      planCode: 'basic_yearly_180',
      status: 'active',
      createdAt: periodStart,
      currentPeriodStart: periodStart,
      currentPeriodEnd: Date.UTC(2027, 0, 10),
    });
    const used = await usedAt(
      Date.UTC(2026, 2, 15),
      periodStart,
      [mockFeatureRow({ createdAt: Date.UTC(2026, 1, 20) }), mockFeatureRow({ createdAt: Date.UTC(2026, 2, 11) })],
      sub,
    );
    expect(used).toBe(1);
  });

  it('resets an admin-provisioned row without a period from its creation day', async () => {
    const createdAt = Date.UTC(2026, 5, 3);
    // Provisioned for six months: an end date, no period start.
    const sub = mockSubscription({
      planCode: 'pro_monthly_4900',
      status: 'active',
      createdAt,
      currentPeriodEnd: Date.UTC(2026, 11, 3),
    });
    const used = await usedAt(
      Date.UTC(2026, 7, 10),
      createdAt,
      [mockFeatureRow({ createdAt: Date.UTC(2026, 6, 20) }), mockFeatureRow({ createdAt: Date.UTC(2026, 7, 4) })],
      sub,
    );
    expect(used).toBe(1);
  });

  it('starts the next month while the renewal webhook is late', async () => {
    // Period 1-31 Oct, renewal event not in yet on 2 Nov (grace): November already counts alone.
    const periodStart = Date.UTC(2026, 9, 1);
    const used = await usedAt(Date.UTC(2026, 10, 2), periodStart, [
      mockFeatureRow({ createdAt: Date.UTC(2026, 9, 15) }),
      mockFeatureRow({ createdAt: Date.UTC(2026, 10, 1, 12) }),
    ]);
    expect(used).toBe(1);
  });
});

describe('monthly plans follow Stripe periods while they run', () => {
  it('keeps a short-month period whole: billed 28 Feb to 31 Mar, March uses still count on 29 Mar', async () => {
    const sub = mockSubscription({
      planCode: 'pro_monthly_4900',
      status: 'active',
      createdAt: Date.UTC(2026, 0, 31),
      currentPeriodStart: Date.UTC(2026, 1, 28),
      currentPeriodEnd: Date.UTC(2026, 2, 31),
    });
    const now = Date.UTC(2026, 2, 29);
    const db = mockDb({ billingSubscriptions: [sub], cvRoasts: [mockFeatureRow({ createdAt: Date.UTC(2026, 2, 1) })] });
    const entitlements = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, now);
    const used = await getFeatureUsageCount(
      db as never,
      DEFAULT_USER_ID as never,
      'cvRoast',
      entitlements.usageWindow,
      now,
      entitlements.subscriptionStartAt,
      Infinity,
    );
    expect(used).toBe(1);
  });
});

describe('a late renewal after a clamped period', () => {
  it('starts the next month at the period end, not a month after the clamped start', async () => {
    // Period 28 Feb - 31 Mar; the renewal event is still on its way on 1 Apr.
    const sub = mockSubscription({
      planCode: 'pro_monthly_4900',
      status: 'active',
      createdAt: Date.UTC(2026, 0, 31),
      currentPeriodStart: Date.UTC(2026, 1, 28),
      currentPeriodEnd: Date.UTC(2026, 2, 31),
    });
    const now = Date.UTC(2026, 3, 1);
    const db = mockDb({
      billingSubscriptions: [sub],
      cvRoasts: [mockFeatureRow({ createdAt: Date.UTC(2026, 2, 29) })],
    });
    const entitlements = await getUserEntitlements(db as never, DEFAULT_USER_ID as never, null, now);
    expect(entitlements.subscriptionStartAt).toBe(Date.UTC(2026, 2, 31));
  });
});

describe('billingMonthStart', () => {
  it('keeps the billing day and clamps it to short months', () => {
    const jan31 = Date.UTC(2026, 0, 31, 9);
    expect(billingMonthStart(jan31, Date.UTC(2026, 1, 28, 12))).toBe(Date.UTC(2026, 1, 28, 9));
    expect(billingMonthStart(jan31, Date.UTC(2026, 1, 28, 8))).toBe(jan31);
    expect(billingMonthStart(jan31, Date.UTC(2026, 2, 31, 9))).toBe(Date.UTC(2026, 2, 31, 9));
  });

  it('is the anchor itself before the first month ends', () => {
    const start = Date.UTC(2026, 10, 30, 10);
    expect(billingMonthStart(start, start)).toBe(start);
    expect(billingMonthStart(start, Date.UTC(2026, 11, 1))).toBe(start);
    expect(billingMonthStart(start, start - 1)).toBe(start);
  });
});
