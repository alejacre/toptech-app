/**
 * How long an unsubscribe link (newsletter or job-search reminders) keeps
 * working. People unsubscribe from old emails, so links must outlive the
 * inbox they sit in; the daily sweep deletes them after this.
 */
export const UNSUBSCRIBE_TOKEN_TTL_MS = 365 * 24 * 60 * 60 * 1000;
