import { v, type Infer } from 'convex/values';

/**
 * Proof of marketing consent stored on every `newsletterSubscribers` row.
 *
 * Bump the version whenever the consent wording changes in any locale
 * (`footer.newsletter.disclaimer`, `tools.resources.detail.newsletterOptIn`,
 * `auth.signup.marketingOptIn`), and keep the previous wording in
 * so each stored version can be shown later.
 */
export const MARKETING_CONSENT_VERSION = '2026-12-04';

/**
 * Where the address was given. `diagnostic` is the career diagnostic's own
 * opt-in box, whose wording has its own version
 * (`MARKETING_CONSENT_VERSION` in src/lib/career-diagnostic/copy.ts). `admin`
 * is an operator action, not the person's own consent; rows written before
 * this field existed have none.
 */
export const subscriptionSource = v.union(
  v.literal('footer'),
  v.literal('resource'),
  v.literal('signup'),
  v.literal('diagnostic'),
  v.literal('admin'),
);

export type SubscriptionSource = Infer<typeof subscriptionSource>;
