import { mutation, query } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from './auth';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { sanitizeOnboardingDraft } from '../src/lib/onboarding/draft';
import { deleteOnboardingDraft, onboardingProfileArgs, writeOnboardingProfile } from './lib/onboardingProfile';
import { EDITABLE_PROFILE_FIELDS, isEditableProfileField, type ProfileValueKind } from './lib/profileFields';

export const getOnboardingStatus = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const [profile, user] = await Promise.all([
      ctx.db
        .query('userProfiles')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first(),
      ctx.db.get(userId),
    ]);

    return {
      hasProfile: profile !== null,
      skippedOnboarding: user?.skippedOnboarding ?? false,
    };
  },
});

export const skipOnboarding = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);

    await ctx.db.patch(userId, { skippedOnboarding: true });
    await deleteOnboardingDraft(ctx, userId);
  },
});

/** Resumable wizard progress for the signed-in user, or null. */
export const getDraft = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const draft = await ctx.db
      .query('onboardingDrafts')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (!draft) return null;

    return {
      mode: draft.mode,
      step: draft.step,
      quickModeAnswers: draft.quickModeAnswers,
      aspirationAnswers: draft.aspirationAnswers,
      currentQuickIndex: draft.currentQuickIndex,
      currentAspirationIndex: draft.currentAspirationIndex,
      updatedAt: draft.updatedAt,
    };
  },
});

/**
 * Upserts the wizard draft. The payload is re-validated server side against
 * the enumerated question ids and size limits; anything else is rejected so
 * free text can never be stored here.
 */
export const saveDraft = mutation({
  args: {
    mode: v.string(),
    step: v.string(),
    quickModeAnswers: v.record(v.string(), v.string()),
    aspirationAnswers: v.record(v.string(), v.string()),
    currentQuickIndex: v.number(),
    currentAspirationIndex: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);

    const draft = sanitizeOnboardingDraft(args);
    if (!draft) throw new Error('Invalid onboarding draft');

    const existing = await ctx.db
      .query('onboardingDrafts')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    const row = { ...draft, userId, updatedAt: Date.now() };

    if (existing) {
      await ctx.db.replace(existing._id, row);
    } else {
      await ctx.db.insert('onboardingDrafts', row);
    }
  },
});

export const clearDraft = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    await deleteOnboardingDraft(ctx, userId);
  },
});

export const getMyProfile = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    return ctx.db
      .query('userProfiles')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
  },
});

export const updateAspirations = mutation({
  args: {
    aspirations: v.object({
      trackPreference: v.optional(v.string()),
      targetRole: v.optional(v.string()),
      targetSeniority: v.optional(v.string()),
    }),
  },
  handler: async (ctx, { aspirations }) => {
    const userId = await requireAuthenticatedUser(ctx);

    const existing = await ctx.db
      .query('userProfiles')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();

    if (!existing) throw new Error('Profile not found');

    await ctx.db.patch(existing._id, {
      structuredProfile: {
        ...existing.structuredProfile,
        aspirations,
      },
      updatedAt: Date.now(),
    });
  },
});

const isKind: Record<ProfileValueKind, (value: unknown) => boolean> = {
  string: (value) => typeof value === 'string',
  number: (value) => typeof value === 'number' && Number.isFinite(value),
  strings: (value) => Array.isArray(value) && value.every((item) => typeof item === 'string'),
};

/** `base` with the value at `path` replaced, nested objects copied on the way down. */
function withValueAt(
  base: Record<string, unknown> | undefined,
  [key, ...rest]: readonly string[],
  value: unknown,
): Record<string, unknown> {
  const current = base ?? {};
  return {
    ...current,
    [key]: rest.length === 0 ? value : withValueAt(current[key] as Record<string, unknown>, rest, value),
  };
}

/** Patch a single profile field by dot-notation path (e.g. "structuredProfile.sector"). */
export const updateProfileField = mutation({
  args: {
    field: v.string(),
    // Kept `any` for the clients' contract; EDITABLE_PROFILE_FIELDS says each field's type.
    value: v.any(),
  },
  handler: async (ctx, { field, value }) => {
    const userId = await requireAuthenticatedUser(ctx);
    if (!isEditableProfileField(field)) throw new Error(`Field not allowed: ${field}`);
    if (!isKind[EDITABLE_PROFILE_FIELDS[field]](value)) throw new ConvexError(`Invalid value for ${field}`);

    const existing = await ctx.db
      .query('userProfiles')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (!existing) throw new Error('Profile not found');

    const [top, ...rest] = field.split('.');
    const patch =
      rest.length === 0
        ? { [top]: value }
        : {
            [top]: withValueAt(
              existing[top as 'structuredProfile'] as Record<string, unknown> | undefined,
              rest,
              value,
            ),
          };
    await ctx.db.patch(existing._id, { ...patch, updatedAt: Date.now() });
  },
});

export const upsertProfile = mutation({
  args: onboardingProfileArgs,
  handler: async (ctx, profile) => {
    const userId = await requireAuthenticatedUser(ctx);
    return writeOnboardingProfile(ctx, userId, profile);
  },
});
