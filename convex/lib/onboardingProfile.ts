import { v, type ObjectType } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

/** The onboarding profile as the wizard saves it (summary, structured fields, the answers). */
export const onboardingProfileArgs = {
  summary: v.string(),
  structuredProfile: v.optional(
    v.object({
      sector: v.optional(v.string()),
      seniorityLevel: v.optional(v.string()),
      yearsOfExperience: v.optional(v.number()),
      primaryObjective: v.optional(v.string()),
      painPoints: v.optional(v.array(v.string())),
      jobSearchStatus: v.optional(v.string()),
      keySkills: v.optional(v.array(v.string())),
      targetRole: v.optional(v.string()),
      aspirations: v.optional(
        v.object({
          trackPreference: v.optional(v.string()),
          targetRole: v.optional(v.string()),
          targetSeniority: v.optional(v.string()),
        }),
      ),
      onboardingMode: v.optional(v.string()),
    }),
  ),
  rawResponses: v.array(
    v.object({
      question: v.string(),
      response: v.string(),
      responseMethod: v.string(),
    }),
  ),
};

/**
 * Create or replace the user's onboarding profile; returns its id. Stamps
 * `users.onboardedAt` once, so signup statistics read a field instead of the
 * (large) profile row.
 */
export async function writeOnboardingProfile(
  ctx: MutationCtx,
  userId: Id<'users'>,
  { summary, structuredProfile, rawResponses }: ObjectType<typeof onboardingProfileArgs>,
): Promise<Id<'userProfiles'>> {
  const existing = await ctx.db
    .query('userProfiles')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .first();

  const now = Date.now();
  const user = await ctx.db.get(userId);
  if (user && user.onboardedAt === undefined) await ctx.db.patch(userId, { onboardedAt: now });
  const profileData = {
    summary,
    structuredProfile,
    rawResponses,
    updatedAt: now,
  };

  if (existing) {
    await ctx.db.patch(existing._id, profileData);
    return existing._id;
  }

  return ctx.db.insert('userProfiles', {
    userId,
    ...profileData,
    createdAt: now,
  });
}

/** Drop the wizard's resumable draft, once the onboarding is done or skipped. */
export async function deleteOnboardingDraft(ctx: MutationCtx, userId: Id<'users'>): Promise<void> {
  const draft = await ctx.db
    .query('onboardingDrafts')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .first();
  if (draft) await ctx.db.delete(draft._id);
}
