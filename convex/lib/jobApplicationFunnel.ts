import type { Doc } from '../_generated/dataModel';
import { JOB_APPLICATION_CHANNELS } from './jobApplicationValidation';
import { hasInterviewed, wasSent } from './jobApplicationStatus';

type Job = Pick<
  Doc<'jobApplications'>,
  | 'status'
  | 'appliedAt'
  | 'statusHistory'
  | 'interviewDates'
  | 'interviewAt'
  | 'channel'
  | 'referral'
  | 'closedBy'
  | 'lastInteractionAt'
  | 'followedUpAt'
>;

export type FunnelChannel = (typeof JOB_APPLICATION_CHANNELS)[number] | 'none';

export interface FunnelRow<C = FunnelChannel> {
  channel: C;
  /** Applications sent (anything past preparing, or with a sent date). */
  sent: number;
  /** The company answered: an interview, an offer, or a no from them. */
  responded: number;
  /** Reached an interview at some point. */
  interviewed: number;
  offers: number;
  /** % of sent that reached an interview, rounded. */
  advanceRate: number;
}

/** Whether the application was sent, and the furthest stage it reached. */
function stages(job: Job) {
  const interviewed = hasInterviewed(job);
  const offer = job.status === 'offer' || (job.statusHistory ?? []).some((entry) => entry.status === 'offer');
  const responded = interviewed || job.status === 'rejected' || job.closedBy === 'company';
  return { sent: wasSent(job), responded, interviewed, offer };
}

function channelOf(job: Job): FunnelChannel {
  return job.channel ?? (job.referral ? 'referral' : 'none');
}

function row<C>(channel: C, jobs: Job[]): FunnelRow<C> {
  const all = jobs.map(stages).filter((s) => s.sent);
  const sent = all.length;
  const interviewed = all.filter((s) => s.interviewed).length;
  return {
    channel,
    sent,
    responded: all.filter((s) => s.responded).length,
    interviewed,
    offers: all.filter((s) => s.offer).length,
    advanceRate: sent === 0 ? 0 : Math.round((interviewed / sent) * 100),
  };
}

/**
 * The live tracker's funnel: per channel (most sent first) and in total, how
 * many applications were sent, got an answer, reached an interview and an
 * offer. Saved or preparing applications are not counted.
 */
export function channelFunnel(jobs: Job[]): { rows: FunnelRow[]; total: FunnelRow<'all'> } {
  const order: FunnelChannel[] = [...JOB_APPLICATION_CHANNELS, 'none'];
  const rows = order
    .map((channel) =>
      row(
        channel,
        jobs.filter((job) => channelOf(job) === channel),
      ),
    )
    .filter((r) => r.sent > 0)
    .sort((a, b) => b.sent - a.sent);
  return { rows, total: row('all' as const, jobs) };
}

/** Last time the user and the company were in touch, as far as the tracker knows. */
export function lastInteraction(
  job: Pick<Doc<'jobApplications'>, 'lastInteractionAt' | 'followedUpAt' | 'appliedAt'>,
): number | undefined {
  const dates = [job.lastInteractionAt, job.followedUpAt, job.appliedAt].filter((d): d is number => d !== undefined);
  return dates.length > 0 ? Math.max(...dates) : undefined;
}
