import { isEnded, type JobApplicationStatus } from '../../../convex/lib/jobApplicationStatus';

export type JobStatus = JobApplicationStatus;

/**
 * Statuses shown in the UI. 'wishlist' (merged into 'saved') and 'interview'
 * (legacy) stay in JobStatus only so older rows still type-check.
 */
export const JOB_STATUSES: JobStatus[] = [
  'saved',
  'preparing',
  'applied',
  'interviewing',
  'offer',
  'rejected',
  'closed',
];

/** The ended statuses typed for the UI: 'rejected' and 'closed'. */
export const TERMINAL_STATUSES: ReadonlySet<JobStatus> = new Set(JOB_STATUSES.filter(isEnded));

/** Pipeline statuses (excludes the terminal ones) */
export const PIPELINE_STATUSES: JobStatus[] = JOB_STATUSES.filter((status) => !isEnded(status));

/** Map merged statuses to the one the UI shows: 'wishlist' as 'saved', legacy 'interview' as 'interviewing'. */
export function normalizeJobStatus(status: JobStatus): JobStatus {
  if (status === 'wishlist') return 'saved';
  return status === 'interview' ? 'interviewing' : status;
}

// Status styles map meaning to the semantic tones, never to new hues: not
// started is neutral, in progress is accent, interviews and offers are
// success, a rejection is danger, and an application the user closed is neutral. Within a tone, the later stage
// uses a stronger tint so every step of the pipeline stays distinguishable. The solid accent fill stays
// reserved for the primary button and selected controls, so no status uses it.
type StatusStyle = { badge: string; border: string };

const STATUS_STYLES: Record<JobStatus, StatusStyle> = {
  wishlist: { badge: 'bg-muted text-muted-foreground', border: 'border-border' },
  saved: { badge: 'bg-muted text-muted-foreground', border: 'border-border' },
  preparing: { badge: 'bg-accent/10 text-accent-link', border: 'border-accent/30' },
  applied: { badge: 'bg-accent/25 text-foreground', border: 'border-accent/60' },
  interview: { badge: 'bg-success/10 text-success', border: 'border-success/30' },
  interviewing: { badge: 'bg-success/10 text-success', border: 'border-success/30' },
  offer: { badge: 'bg-success text-success-foreground', border: 'border-success' },
  rejected: { badge: 'bg-destructive/10 text-destructive', border: 'border-destructive/30' },
  closed: { badge: 'bg-muted text-muted-foreground', border: 'border-border' },
};

function mapStatusStyles(format: (style: StatusStyle) => string): Record<JobStatus, string> {
  const entries = Object.entries(STATUS_STYLES).map(([status, style]) => [status, format(style)]);
  return Object.fromEntries(entries) as Record<JobStatus, string>;
}

/** Badge/pill colors for status indicators in list views and detail sheets */
export const STATUS_BADGE_COLORS = mapStatusStyles((style) => style.badge);

/** Extended badge colors with border (for detail sheet status buttons) */
export const STATUS_BADGE_COLORS_WITH_BORDER = mapStatusStyles((style) => `${style.badge} ${style.border}`);
