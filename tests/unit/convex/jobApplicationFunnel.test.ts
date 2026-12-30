// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { channelFunnel, lastInteraction } from '../../../convex/lib/jobApplicationFunnel';

type Job = Parameters<typeof channelFunnel>[0][number];

const job = (overrides: Partial<Job>): Job => ({ status: 'applied', appliedAt: 1, ...overrides }) as Job;

describe('channelFunnel', () => {
  it('counts sent, responses, interviews and offers per channel, with % advancing to interview', () => {
    const { rows, total } = channelFunnel([
      job({ channel: 'easy_apply' }),
      job({ channel: 'easy_apply' }),
      job({ channel: 'easy_apply', status: 'rejected' }),
      job({ channel: 'easy_apply', status: 'interviewing' }),
      job({ channel: 'referral', status: 'offer' }),
      job({ channel: 'referral', status: 'interviewing' }),
    ]);

    expect(rows).toEqual([
      { channel: 'easy_apply', sent: 4, responded: 2, interviewed: 1, offers: 0, advanceRate: 25 },
      { channel: 'referral', sent: 2, responded: 2, interviewed: 2, offers: 1, advanceRate: 100 },
    ]);
    expect(total).toEqual({ channel: 'all', sent: 6, responded: 4, interviewed: 3, offers: 1, advanceRate: 50 });
  });

  it('ignores saved and preparing applications, and groups the ones with no channel', () => {
    const { rows } = channelFunnel([
      job({ status: 'saved', appliedAt: undefined }),
      job({ status: 'preparing', appliedAt: undefined }),
      job({}),
    ]);
    expect(rows).toEqual([{ channel: 'none', sent: 1, responded: 0, interviewed: 0, offers: 0, advanceRate: 0 }]);
  });

  it('counts the furthest stage reached, not only the current status', () => {
    const { rows } = channelFunnel([
      job({
        channel: 'headhunter',
        status: 'rejected',
        statusHistory: [
          { status: 'applied', at: 1 },
          { status: 'interviewing', at: 2 },
          { status: 'rejected', at: 3 },
        ],
      }),
      job({ channel: 'headhunter', status: 'closed', interviewDates: [5] }),
    ]);
    expect(rows[0]).toMatchObject({ channel: 'headhunter', sent: 2, responded: 2, interviewed: 2 });
  });

  it('does not count a no the user gave as a response from the company', () => {
    const { rows } = channelFunnel([job({ channel: 'company_site', status: 'closed', closedBy: 'me' })]);
    expect(rows[0]).toMatchObject({ sent: 1, responded: 0 });
  });

  it('treats a referral flag with no channel as the referral channel', () => {
    const { rows } = channelFunnel([job({ referral: true })]);
    expect(rows[0].channel).toBe('referral');
  });
});

describe('lastInteraction', () => {
  it('is the latest of the recorded interaction, the follow-up and the date sent', () => {
    expect(lastInteraction(job({ appliedAt: 10, followedUpAt: 30, lastInteractionAt: 20 }))).toBe(30);
    expect(lastInteraction(job({ appliedAt: 10 }))).toBe(10);
    expect(lastInteraction(job({ status: 'saved', appliedAt: undefined }))).toBeUndefined();
  });
});
