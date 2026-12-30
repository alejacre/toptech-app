// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../convex/auth', () => ({
  getAuthUserId: vi.fn(),
}));

vi.mock('../../../convex/lib/authHelpers', () => ({
  requireAuthenticatedUser: vi.fn(),
}));

vi.mock('../../../convex/lib/billingHelpers', async (importOriginal) => {
  const getUserEntitlements = vi.fn();
  return {
    // Real ceiling constants and counter; the plan lookups are mocked.
    ...(await importOriginal<typeof import('../../../convex/lib/billingHelpers')>()),
    getUserEntitlements,
    // The evaluation reads entitlements through here; no talk pass is held.
    loadUserEntitlements: vi.fn(async (...args: unknown[]) => ({
      entitlements: await getUserEntitlements(...args),
      passWindows: [],
    })),
    getFeatureUsageCount: vi.fn(),
    resolveFeatureLimitWithAdminOverride: vi.fn(),
  };
});

vi.mock('../../../convex/lib/utils', () => ({
  normalizeEmail: vi.fn((e: string) => e.toLowerCase().trim()),
  canonicalEmail: vi.fn((e: string) => {
    const lower = e.toLowerCase().trim();
    const [local, domain] = lower.split('@');
    if (!domain) return lower;
    return `${local.split('+')[0]}@${domain}`;
  }),
}));

import { validateAuthenticatedUser } from '../../../convex/lib/featureHelpers';
import { requireAuthenticatedUser } from '../../../convex/lib/authHelpers';
import {
  getUserEntitlements,
  getFeatureUsageCount,
  resolveFeatureLimitWithAdminOverride,
} from '../../../convex/lib/billingHelpers';
import { mockUser, mockUserLimits, mockWhitelistedEmail, DEFAULT_USER_ID } from '../../helpers/convex-mock-factory';

const mockRequireAuth = vi.mocked(requireAuthenticatedUser);
const mockGetEntitlements = vi.mocked(getUserEntitlements);
const mockGetUsageCount = vi.mocked(getFeatureUsageCount);
const mockResolveLimit = vi.mocked(resolveFeatureLimitWithAdminOverride);

/**
 * Creates a mock Convex context. db.query always returns null from first() by default.
 * Override ctx.db.query for tests that need specific query behavior (whitelisted, blocked).
 */
function createMockCtx(user: ReturnType<typeof mockUser> = mockUser()) {
  return {
    db: {
      get: vi.fn().mockImplementation(async (id: string) => {
        if (id === DEFAULT_USER_ID) return user;
        return null;
      }),
      query: vi.fn().mockReturnValue({
        withIndex: vi.fn().mockReturnValue({
          first: vi.fn().mockResolvedValue(null),
          collect: vi.fn().mockResolvedValue([]),
          [Symbol.asyncIterator]: async function* () {},
        }),
      }),
    },
  };
}

/**
 * Overrides ctx.db.query to return sequential values from first().
 * Used for tests that need different results for whitelistedEmails vs userLimits queries.
 */
function overrideQuerySequence(ctx: ReturnType<typeof createMockCtx>, results: unknown[]): void {
  let callCount = 0;
  ctx.db.query = vi.fn().mockImplementation(() => ({
    withIndex: vi.fn().mockReturnValue({
      first: vi.fn().mockImplementation(async () => {
        const result = results[callCount] ?? null;
        callCount++;
        return result;
      }),
      collect: vi.fn().mockResolvedValue([]),
      [Symbol.asyncIterator]: async function* () {},
    }),
  }));
}

function mockFreeEntitlements(overrides: Record<string, unknown> = {}): void {
  mockGetEntitlements.mockResolvedValue({
    planCode: 'free',
    status: 'none',
    modelTier: 'haiku',
    canUsePremium: false,
    featureLimit: 1,
    usageWindow: 'lifetime',
    ...overrides,
  } as never);
}

describe('validateAuthenticatedUser', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAuth.mockResolvedValue(DEFAULT_USER_ID as never);
  });

  it('throws "Not authenticated" when user is not logged in', async () => {
    mockRequireAuth.mockRejectedValue(new Error('Not authenticated'));
    const ctx = createMockCtx();
    await expect(validateAuthenticatedUser(ctx as never, 'cvRoasts')).rejects.toThrow('Not authenticated');
  });

  it('returns userId when user is whitelisted and under the internal ceiling', async () => {
    const ctx = createMockCtx(mockUser({ email: 'vip@example.com' }));
    overrideQuerySequence(ctx, [mockWhitelistedEmail({ email: 'vip@example.com' })]);

    const result = await validateAuthenticatedUser(ctx as never, 'cvRoasts');
    expect(result).toBe(DEFAULT_USER_ID);
    expect(mockGetEntitlements).not.toHaveBeenCalled();
  });

  it('throws when user is blocked', async () => {
    const ctx = createMockCtx(mockUser({ email: 'blocked@example.com' }));
    const limits = mockUserLimits({ isBlocked: true, blockedReason: 'Uso abusivo detectado' });
    overrideQuerySequence(ctx, [null, limits]);

    await expect(validateAuthenticatedUser(ctx as never, 'cvRoasts')).rejects.toThrow('Uso abusivo detectado');
  });

  it('throws default Spanish message when blocked without reason', async () => {
    const ctx = createMockCtx(mockUser({ email: 'blocked@example.com' }));
    const limits = mockUserLimits({ isBlocked: true, blockedReason: undefined });
    overrideQuerySequence(ctx, [null, limits]);

    await expect(validateAuthenticatedUser(ctx as never, 'cvRoasts')).rejects.toThrow(
      'Tu cuenta está bloqueada temporalmente.',
    );
  });

  it('returns userId when under limit', async () => {
    const ctx = createMockCtx(mockUser({ email: 'normal@example.com' }));
    mockFreeEntitlements();
    mockResolveLimit.mockReturnValue(3);
    mockGetUsageCount.mockResolvedValue(1);

    const result = await validateAuthenticatedUser(ctx as never, 'cvRoasts');
    expect(result).toBe(DEFAULT_USER_ID);
  });

  it('throws when at limit with plan-specific message', async () => {
    const ctx = createMockCtx(mockUser({ email: 'normal@example.com' }));
    mockFreeEntitlements();
    mockResolveLimit.mockReturnValue(1);
    mockGetUsageCount.mockResolvedValue(1);

    await expect(validateAuthenticatedUser(ctx as never, 'cvRoasts')).rejects.toThrow(
      'Has alcanzado tu límite de 1 uso para esta herramienta',
    );
  });

  it('returns userId when limit is Infinity (unlimited) and under the internal ceiling', async () => {
    const ctx = createMockCtx(mockUser({ email: 'admin@example.com', isAdmin: true }));
    mockGetEntitlements.mockResolvedValue({
      planCode: 'elite_6m_1500',
      status: 'active',
      modelTier: 'sonnet',
      canUsePremium: true,
      featureLimit: 12,
      usageWindow: 'unlimited',
    } as never);
    mockResolveLimit.mockReturnValue(Infinity);

    const result = await validateAuthenticatedUser(ctx as never, 'cvRoasts');
    expect(result).toBe(DEFAULT_USER_ID);
    expect(mockGetUsageCount).not.toHaveBeenCalled();
  });

  it('throws specific message for followup plan at limit', async () => {
    const ctx = createMockCtx(mockUser({ email: 'normal@example.com' }));
    mockGetEntitlements.mockResolvedValue({
      planCode: 'followup_monthly_1999',
      status: 'active',
      modelTier: 'haiku',
      canUsePremium: false,
      featureLimit: 12,
      usageWindow: 'monthly',
    } as never);
    mockResolveLimit.mockReturnValue(5);
    mockGetUsageCount.mockResolvedValue(5);

    await expect(validateAuthenticatedUser(ctx as never, 'salaryAnalyses')).rejects.toThrow(
      'Has alcanzado tu límite mensual del plan Follow-up',
    );
  });

  it('throws specific message for expired plan', async () => {
    const ctx = createMockCtx(mockUser({ email: 'normal@example.com' }));
    mockFreeEntitlements({ status: 'expired' });
    mockResolveLimit.mockReturnValue(1);
    mockGetUsageCount.mockResolvedValue(1);

    await expect(validateAuthenticatedUser(ctx as never, 'cvRoasts')).rejects.toThrow('Tu plan ha expirado');
  });

  it('throws "no disponible" when limit is 0 (feature not in free plan)', async () => {
    const ctx = createMockCtx(mockUser({ email: 'normal@example.com' }));
    mockFreeEntitlements();
    mockResolveLimit.mockReturnValue(0);
    mockGetUsageCount.mockResolvedValue(0);

    await expect(validateAuthenticatedUser(ctx as never, 'linkedinReviews')).rejects.toThrow(
      'no está disponible en el plan Gratis',
    );
  });
});
