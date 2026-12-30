import { mutation, query, internalQuery } from './_generated/server';
import { v, ConvexError } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { ROLES, type Role } from '../src/lib/mcp/scopes';
import { canonicalEmail, normalizeEmail } from './lib/utils';
import { getAuthUserId } from './auth';
import { requireAdmin } from './lib/authHelpers';
import { canonicalEmailKeyFor, findUniqueUserByCanonicalEmail } from './lib/userLookup';
import { PROFILE_IMAGE_RULE, isResourceFile, requireFreshUpload } from './lib/uploadGuards';
import { consumeUserWindow } from './lib/userWindowCounter';
import { ACCOUNT_LIMITS } from './lib/accountLimits';
import { countRow } from './lib/tableCounts';

/** Avatar upload URLs per user per 24 h window. */
const PROFILE_IMAGE_UPLOADS_PER_DAY = 20;

/**
 * Get the currently authenticated user.
 */
const currentUserValidator = v.object({
  _id: v.id('users'),
  _creationTime: v.number(),
  email: v.optional(v.string()),
  name: v.optional(v.string()),
  image: v.optional(v.string()),
  phone: v.optional(v.string()),
  currentSalary: v.optional(v.number()),
  profileImageId: v.optional(v.id('_storage')),
  isAdmin: v.optional(v.boolean()),
  isTester: v.optional(v.boolean()),
  testerActivatedAt: v.optional(v.number()),
  skippedOnboarding: v.optional(v.boolean()),
  createdAt: v.optional(v.number()),
});

function projectCurrentUser(user: Doc<'users'>) {
  return {
    _id: user._id,
    _creationTime: user._creationTime,
    email: user.email,
    name: user.name,
    image: user.image,
    phone: user.phone,
    currentSalary: user.currentSalary,
    profileImageId: user.profileImageId,
    isAdmin: user.isAdmin,
    isTester: user.isTester,
    testerActivatedAt: user.testerActivatedAt,
    skippedOnboarding: user.skippedOnboarding,
    createdAt: user.createdAt,
  };
}

/**
 * The signed-in user's own profile. Explicit projection (not the raw document)
 * so a new schema field is never shipped to the browser by accident.
 */
export const currentUser = query({
  args: {},
  returns: v.union(v.null(), currentUserValidator),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    return user ? projectCurrentUser(user) : null;
  },
});

/**
 * Write `fields` on the user an admin names by email, creating a placeholder
 * row (email keys only) when none exists yet, so a role granted before the
 * person's first sign-in is already there when they link. `create: false`
 * skips the insert for a change that means nothing on a missing user.
 */
async function upsertPlaceholderUserByEmail(
  ctx: MutationCtx,
  email: string,
  fields: Partial<Pick<Doc<'users'>, 'isAdmin' | 'isTester' | 'testerActivatedAt' | 'mcpRole'>>,
  { create = true }: { create?: boolean } = {},
): Promise<{ success: true; created: boolean }> {
  const normalizedEmail = canonicalEmail(email);
  const existingUser = await findUniqueUserByCanonicalEmail(ctx, email);
  if (existingUser) {
    await ctx.db.patch(existingUser._id, {
      ...fields,
      normalizedEmail,
      canonicalEmailKey: canonicalEmailKeyFor(existingUser),
    });
    return { success: true, created: false };
  }
  if (!create) return { success: true, created: false };
  const storedEmail = normalizeEmail(email);
  await ctx.db.insert('users', {
    email: storedEmail,
    normalizedEmail,
    canonicalEmailKey: canonicalEmailKeyFor({ email: storedEmail }),
    createdAt: Date.now(),
    ...fields,
  });
  await countRow(ctx, 'users', 1);
  return { success: true, created: true };
}

/**
 * Set admin status for a user by email.
 */
export const setAdmin = mutation({
  args: { email: v.string(), isAdmin: v.boolean() },
  handler: async (ctx, { email, isAdmin }) => {
    await requireAdmin(ctx);
    return upsertPlaceholderUserByEmail(ctx, email, { isAdmin });
  },
});

/**
 * Set tester status for a user by email.
 * Testers get premium entitlements without admin powers.
 */
export const setTester = mutation({
  args: { email: v.string(), isTester: v.boolean() },
  handler: async (ctx, { email, isTester }) => {
    await requireAdmin(ctx);
    return upsertPlaceholderUserByEmail(ctx, email, {
      isTester,
      testerActivatedAt: isTester ? Date.now() : undefined,
    });
  },
});

/** The non-admin staff roles (src/lib/mcp/scopes.ts); `admin` is `isAdmin`. */
const staffMcpRoleValidator = v.union(
  ...ROLES.filter((role): role is Exclude<Role, 'admin'> => role !== 'admin').map((role) => v.literal(role)),
);

/**
 * Set (or clear, with null) a user's non-admin staff MCP role by email. It is
 * a label shown in the admin UI and the admin MCP: staff MCP access comes only
 * from the static per-role tokens (`MCP_*_API_KEY`; OAuth never grants a staff
 * role), so this grants nothing by itself.
 */
export const setMcpRole = mutation({
  args: { email: v.string(), role: v.union(staffMcpRoleValidator, v.null()) },
  handler: async (ctx, { email, role }) => {
    await requireAdmin(ctx);
    return upsertPlaceholderUserByEmail(ctx, email, { mcpRole: role ?? undefined }, { create: role !== null });
  },
});

/**
 * Get all admin users.
 */
export const getAdmins = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await ctx.db
      .query('users')
      .withIndex('by_isAdmin', (q) => q.eq('isAdmin', true))
      .collect();
  },
});

/**
 * Internal: Get admin emails for test sends.
 */
export const getAdminEmails = internalQuery({
  args: {},
  handler: async (ctx) => {
    const admins = await ctx.db
      .query('users')
      .withIndex('by_isAdmin', (q) => q.eq('isAdmin', true))
      .collect();
    return admins.map((u) => u.email).filter((e): e is string => !!e);
  },
});

/**
 * Update current user's profile (auth-based).
 */
export const updateProfile = mutation({
  args: {
    name: v.optional(v.string()),
    phone: v.optional(v.string()),
    currentSalary: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error('Not authenticated');
    }

    type ProfilePatch = {
      name?: string;
      phone?: string;
      currentSalary?: number;
    };

    const patch: ProfilePatch = {};
    // The profile form sends every field: a value already stored (saved before
    // these bounds existed) is not new input, so it never blocks saving the others.
    const current = await ctx.db.get(userId);
    const changed = <K extends keyof ProfilePatch>(key: K): boolean =>
      args[key] !== undefined && args[key] !== current?.[key];

    if (changed('name') && args.name !== undefined) {
      if (args.name.length > ACCOUNT_LIMITS.name) {
        throw new ConvexError(`The name takes up to ${ACCOUNT_LIMITS.name} characters`);
      }
      patch.name = args.name;
    }
    if (changed('phone') && args.phone !== undefined) {
      if (args.phone.length > ACCOUNT_LIMITS.phone) {
        throw new ConvexError(`The phone takes up to ${ACCOUNT_LIMITS.phone} characters`);
      }
      patch.phone = args.phone;
    }
    if (changed('currentSalary') && args.currentSalary !== undefined) {
      const salary = args.currentSalary;
      if (!Number.isFinite(salary) || salary < 0 || salary > ACCOUNT_LIMITS.currentSalary) {
        throw new ConvexError(`The current salary is a number from 0 to ${ACCOUNT_LIMITS.currentSalary}`);
      }
      patch.currentSalary = salary;
    }

    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(userId, patch);
    }

    return { success: true };
  },
});

/**
 * Generate an upload URL for profile image. Capped per user per day so the
 * URL cannot be farmed for unbounded storage.
 */
export const generateProfileImageUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error('Not authenticated');
    const allowed = await consumeUserWindow(ctx, {
      key: userId.toString(),
      endpoint: 'upload:profileImage',
      amount: 1,
      limit: PROFILE_IMAGE_UPLOADS_PER_DAY,
      windowMs: 24 * 60 * 60 * 1000,
    });
    if (!allowed) throw new ConvexError('Upload limit reached');
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Save the caller's freshly uploaded profile image and delete their previous
 * one. The blob must be a fresh raster-image upload of at most
 * 5 MB (`requireFreshUpload`), so a caller cannot adopt a blob the server
 * already holds (a resource file, someone else's image) and then have it
 * served to them or deleted on the next swap. The previous image is deleted
 * only when it is not a resource file, which also protects rows pointed at
 * one before this check existed.
 */
export const updateProfileImage = mutation({
  args: { storageId: v.id('_storage') },
  handler: async (ctx, { storageId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error('Not authenticated');

    const user = await ctx.db.get(userId);
    if (user?.profileImageId === storageId) return { success: true };

    await requireFreshUpload(ctx, storageId, PROFILE_IMAGE_RULE);

    const previous = user?.profileImageId;
    if (previous && !(await isResourceFile(ctx, previous)) && (await ctx.db.system.get(previous))) {
      await ctx.storage.delete(previous);
    }

    await ctx.db.patch(userId, { profileImageId: storageId });
    return { success: true };
  },
});

/**
 * Get the profile image URL for the current user.
 */
export const getProfileImageUrl = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user?.profileImageId) return null;
    return await ctx.storage.getUrl(user.profileImageId);
  },
});
