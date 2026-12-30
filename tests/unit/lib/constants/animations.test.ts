// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getStaggerProps, MAX_STAGGER_STEPS, STAGGER_DELAY } from '@/lib/constants/animations';

describe('getStaggerProps', () => {
  it('staggers the first items by index', () => {
    expect(getStaggerProps(3).transition.delay).toBeCloseTo(3 * STAGGER_DELAY);
  });

  it('caps the delay so the tail of a long list shows within a second', () => {
    expect(getStaggerProps(40).transition.delay).toBeCloseTo(MAX_STAGGER_STEPS * STAGGER_DELAY);
    expect(getStaggerProps(40, 0.05).transition.delay).toBeCloseTo(MAX_STAGGER_STEPS * 0.05);
  });
});
