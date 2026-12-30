// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { withoutViewParams } from '@/lib/view-params';

describe('withoutViewParams', () => {
  it('drops tabs and filters, so changing one is not a new pageview', () => {
    expect(withoutViewParams('jobId=j1&tab=tips&status=new')).toBe('jobId=j1');
    expect(withoutViewParams('tab=review')).toBe('');
  });

  it('keeps what names the page or its campaign', () => {
    expect(withoutViewParams('utm_source=linkedin&view=breakdown')).toBe('utm_source=linkedin&view=breakdown');
  });
});
