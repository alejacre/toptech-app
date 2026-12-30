import type { FunctionReturnType } from 'convex/server';
import { internal } from '../../convex/_generated/api';
import type { makeConvexTest } from '../unit/_convex-test-setup';

type Page = FunctionReturnType<typeof internal.jobSearchReminders.followUpCandidates>;

/** Every follow-up email candidate at `now`, walking the scan's pages as `runFollowUps` does. */
export async function allFollowUpCandidates(
  t: Pick<ReturnType<typeof makeConvexTest>, 'query'>,
  now: number,
): Promise<Page['candidates']> {
  const out: Page['candidates'] = [];
  let page: Page['next'] | undefined;
  while (page !== null) {
    const result: Page = await t.query(internal.jobSearchReminders.followUpCandidates, {
      now,
      ...(page ? { page } : {}),
    });
    out.push(...result.candidates);
    page = result.next;
  }
  return out;
}
