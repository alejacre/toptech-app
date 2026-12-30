// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Id } from '../../../convex/_generated/dataModel';
import { outcomeBadges } from '../../../convex/achievements';

describe('outcome badges', () => {
  it('counts a rejected application as sent, like the funnel does', () => {
    expect(outcomeBadges([{ _id: 'j1' as Id<'jobApplications'>, status: 'rejected' }], () => false)).toEqual([
      'first_applied',
    ]);
  });
});
