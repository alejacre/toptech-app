/**
 * Bounds of the daily follow-up email scan, shared by the paged query
 * (`jobSearchReminders.followUpCandidates`) and the action that walks it
 * (`sendJobSearchEmails.runFollowUps`).
 */
import { v } from 'convex/values';

/** The `isAwaitingAnswer` statuses, as the index values the scan walks in this order. */
export const FOLLOW_UP_STATUSES = ['applied', 'interview', 'interviewing'] as const;

/** Where the scan resumes: one awaiting status and the cursor within it. */
export const followUpPageValidator = v.object({
  status: v.union(...FOLLOW_UP_STATUSES.map((status) => v.literal(status))),
  cursor: v.union(v.string(), v.null()),
});

/** Applications read per page. */
export const FOLLOW_UP_PAGE_SIZE = 200;
/** Pages one action reads before it hands the rest of the scan to a continuation. */
export const MAX_FOLLOW_UP_PAGES = 100;
/** Follow-up emails per day; the rest wait for the next daily run. */
export const FOLLOW_UP_DAILY_CAP = 200;
