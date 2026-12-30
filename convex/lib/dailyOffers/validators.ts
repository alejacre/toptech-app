import { v, type Infer } from 'convex/values';

/** Daily offers shapes shared by the schema and the functions. */

export const atsProviderValidator = v.union(v.literal('greenhouse'), v.literal('lever'), v.literal('ashby'));

export const postingWorkModeValidator = v.union(v.literal('remote'), v.literal('hybrid'), v.literal('onsite'));

export const dailyOfferStatusValidator = v.union(v.literal('proposed'), v.literal('approved'), v.literal('discarded'));

/** Why the user discarded an offer. `company` keeps that employer out of later days. */
export const dailyOfferDiscardReasonValidator = v.union(
  v.literal('role'),
  v.literal('seniority'),
  v.literal('location'),
  v.literal('company'),
  v.literal('other'),
);

export const parsedPostingValidator = v.object({
  externalId: v.string(),
  title: v.string(),
  location: v.optional(v.string()),
  workMode: v.optional(postingWorkModeValidator),
  applyUrl: v.string(),
  postedAt: v.optional(v.number()),
  description: v.string(),
});

export type DailyOfferDiscardReason = Infer<typeof dailyOfferDiscardReasonValidator>;
