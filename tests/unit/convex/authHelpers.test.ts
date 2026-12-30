// @vitest-environment node
/**
 * Tests for convex/lib/authHelpers.ts. These are the functions that gate
 * admin-only Convex mutations (e.g. `requireAdmin`). A regression here
 * could grant admin actions to any logged-in user — so we test them.
 *
 * We mock `getAuthUserId` (the auth boundary) and provide a fake `ctx.db.get`
 * so we don't need a real Convex runtime.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ConvexError } from 'convex/values';

const { mockGetAuthUserId } = vi.hoisted(() => ({
  mockGetAuthUserId: vi.fn(),
}));

vi.mock('../../../convex/auth', () => ({
  getAuthUserId: mockGetAuthUserId,
}));

import { requireAuthenticatedUser, requireAdmin } from '../../../convex/lib/authHelpers';
import type { Id } from '../../../convex/_generated/dataModel';

const USER_ID = 'user_test' as Id<'users'>;

/** Build a fake ctx with just what the helpers use (db.get). */
function makeCtx(userRecord: unknown): Parameters<typeof requireAdmin>[0] {
  return {
    db: {
      get: vi.fn().mockResolvedValue(userRecord),
    },
  } as unknown as Parameters<typeof requireAdmin>[0];
}

describe('requireAuthenticatedUser', () => {
  beforeEach(() => mockGetAuthUserId.mockReset());

  it('returns the userId when authenticated', async () => {
    mockGetAuthUserId.mockResolvedValue(USER_ID);
    await expect(requireAuthenticatedUser(makeCtx(null))).resolves.toBe(USER_ID);
  });

  it('throws a ConvexError when no user is authenticated', async () => {
    mockGetAuthUserId.mockResolvedValue(null);
    await expect(requireAuthenticatedUser(makeCtx(null))).rejects.toBeInstanceOf(ConvexError);
    await expect(requireAuthenticatedUser(makeCtx(null))).rejects.toMatchObject({
      data: 'Not authenticated',
    });
  });
});

describe('requireAdmin', () => {
  beforeEach(() => mockGetAuthUserId.mockReset());

  it('returns the userId when the user exists and isAdmin=true', async () => {
    mockGetAuthUserId.mockResolvedValue(USER_ID);
    const ctx = makeCtx({ _id: USER_ID, isAdmin: true });
    await expect(requireAdmin(ctx)).resolves.toBe(USER_ID);
  });

  it('throws Not authenticated when no user is logged in', async () => {
    mockGetAuthUserId.mockResolvedValue(null);
    await expect(requireAdmin(makeCtx(null))).rejects.toMatchObject({ data: 'Not authenticated' });
  });

  it('throws Not authorized when the user exists but isAdmin is false', async () => {
    mockGetAuthUserId.mockResolvedValue(USER_ID);
    const ctx = makeCtx({ _id: USER_ID, isAdmin: false });
    await expect(requireAdmin(ctx)).rejects.toMatchObject({ data: 'Not authorized' });
  });

  it('throws Not authorized when the user exists but isAdmin is missing', async () => {
    // Security-critical: a missing flag must be treated as "not admin", not
    // as "allow by default". This protects against forgotten schema migrations.
    mockGetAuthUserId.mockResolvedValue(USER_ID);
    const ctx = makeCtx({ _id: USER_ID });
    await expect(requireAdmin(ctx)).rejects.toMatchObject({ data: 'Not authorized' });
  });

  it('throws Not authorized when db.get returns null (user deleted but token still valid)', async () => {
    mockGetAuthUserId.mockResolvedValue(USER_ID);
    const ctx = makeCtx(null);
    await expect(requireAdmin(ctx)).rejects.toMatchObject({ data: 'Not authorized' });
  });
});
