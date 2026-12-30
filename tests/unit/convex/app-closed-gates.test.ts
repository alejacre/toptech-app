// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dailyOffersEnabled } from '../../../convex/lib/dailyOffers/gate';
import { canSendJobSearchEmail, jobSearchEmailsEnabled } from '../../../convex/lib/jobSearchEmailGate';

const ON = { JOB_SEARCH_EMAILS_ENABLED: 'true', DAILY_OFFERS_ENABLED: 'true' };

describe('recurring jobs once the tools are closed', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    { closed: 'true', runs: false },
    { closed: 'false', runs: true },
  ])('with the switch on $closed, job emails and daily offers run: $runs', ({ closed, runs }) => {
    vi.stubEnv('NEXT_PUBLIC_APP_CLOSED', closed);
    expect(jobSearchEmailsEnabled(ON)).toBe(runs);
    expect(canSendJobSearchEmail('ana@example.com', ON)).toBe(runs);
    expect(dailyOffersEnabled(ON)).toBe(runs);
  });
});
