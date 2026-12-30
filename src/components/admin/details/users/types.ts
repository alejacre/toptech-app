import type { FunctionArgs } from 'convex/server';
import type { api } from '../../../../../convex/_generated/api';
import { Id } from '../../../../../convex/_generated/dataModel';
import type { PlanTier } from '@/lib/constants/plans';

export type { PlanTier };

export type NewsletterStatus = 'active' | 'unsubscribed' | 'pending' | null;

export type StatusFilter = 'all' | 'subscribed' | 'unsubscribed' | 'blocked' | 'vip' | 'admin' | 'tester';
/** Picked from the sortable headers of the users table. */
export type SortOption = 'newest' | 'oldest' | 'email-asc' | 'email-desc';

/** Labels live in `admin.users.filters.<value>`. */
export const STATUS_FILTER_OPTIONS: StatusFilter[] = [
  'all',
  'subscribed',
  'unsubscribed',
  'blocked',
  'vip',
  'admin',
  'tester',
];

export const USERS_PER_PAGE = 15;

/**
 * Users each server batch asks for: `admin.getUsersWithCredits` caps numItems
 * at this (ADMIN_USERS_PAGE_MAX). A loaded batch that new sign-ups grew can
 * hold up to about twice this, plus 2, until the client splits it.
 */
export const USERS_LOAD_BATCH = 50;

/** Most matches `admin.searchUsersWithCredits` returns for one search (ADMIN_USER_SEARCH_MAX). */
export const USER_SEARCH_RESULTS_MAX = 50;

/** Most users one progress export takes; the server action enforces the same cap. */
export const MAX_PROGRESS_EXPORT_USERS = 25;

export type FeatureCredit = { used: number; limit: number | null };

export type UserWithCredits = {
  id: Id<'users'>;
  email: string;
  createdAt: number;
  newsletterStatus: NewsletterStatus;
  isBlocked: boolean;
  blockedReason?: string;
  isWhitelisted: boolean;
  isAdmin?: boolean;
  isTester?: boolean;
  testerActivatedAt?: number;
  planCode?: string;
  credits: Record<FeatureKey, FeatureCredit>;
  /** `credits.mockInterview.used` may be below the real minutes until the voice counter is seeded. */
  mockInterviewUsedIsLowerBound?: boolean;
  /** The admin's per-feature overrides (userLimits); a feature without one follows its plan. */
  limitOverrides?: Partial<Record<FeatureKey, number>>;
};

export function getSelectedUsers(users: UserWithCredits[], selectedIds: Set<string>): UserWithCredits[] {
  return users.filter((user) => selectedIds.has(user.id));
}

/** The `userLimits` fields `admin.updateUserLimits` accepts, e.g. `cvRoastLimit`. */
type EditableLimitField = Exclude<keyof FunctionArgs<typeof api.admin.updateUserLimits>, 'userId'>;

/** The features an admin can set a limit for: one per `updateUserLimits` field. */
export type FeatureKey = EditableLimitField extends infer Field
  ? Field extends `${infer Feature}Limit`
    ? Feature
    : never
  : never;

/**
 * The features the users view edits; labels live in `admin.users.features.<key>.{label,short}`.
 * Job Fit and Self Mapping have no admin labels yet (messages/*.json), so they
 * are set through the MCP `users_update_limits` tool until they get them.
 */
const EDITABLE_FEATURES = {
  cvRoast: true,
  salary: true,
  linkedin: true,
  mockInterview: true,
  coverLetter: true,
  resumeBuilder: true,
} satisfies Partial<Record<FeatureKey, true>>;
export type EditableFeature = keyof typeof EDITABLE_FEATURES;
export const FEATURE_KEYS = Object.keys(EDITABLE_FEATURES) as EditableFeature[];

/** The limits an admin changed: a number sets the override, null clears it; others are left alone. */
export type LimitValues = Partial<Record<EditableFeature, number | null>>;

/** Why the users table is empty; rendered by the component with the admin.users.empty.* keys. */
export type UsersEmptyState =
  { kind: 'search'; query: string } | { kind: 'filter'; filter: Exclude<StatusFilter, 'all'> } | { kind: 'none' };

/** Machine-readable reason a progress export was refused; rendered with admin.users.bulk.exportError.* */
/** Which admin action failed, for the users view error notice. */
export type UsersActionError = 'toggle' | 'limits' | 'bulk';

export type ProgressExportError = 'selectionRange' | 'failed';

export const matchesStatusFilter =
  (statusFilter: StatusFilter) =>
  (user: UserWithCredits): boolean => {
    switch (statusFilter) {
      case 'all':
        return true;
      case 'subscribed':
        return user.newsletterStatus === 'active';
      case 'unsubscribed':
        return user.newsletterStatus !== 'active';
      case 'blocked':
        return user.isBlocked;
      case 'vip':
        return user.isWhitelisted;
      case 'admin':
        return !!user.isAdmin;
      case 'tester':
        return !!user.isTester;
    }
  };

export const compareUsers =
  (sortOption: SortOption) =>
  (a: UserWithCredits, b: UserWithCredits): number => {
    switch (sortOption) {
      case 'newest':
        return b.createdAt - a.createdAt;
      case 'oldest':
        return a.createdAt - b.createdAt;
      case 'email-asc':
        return a.email.localeCompare(b.email);
      case 'email-desc':
        return b.email.localeCompare(a.email);
    }
  };
