import { describe, expect, it } from 'vitest';
import { share } from '@/lib/admin/stats-window';

describe('share', () => {
  it('is the whole percentage of the base', () => {
    expect(share(1, 3)).toBe('33%');
    expect(share(0, 4)).toBe('0%');
  });

  it('is empty when there is nothing on either side, so a row of zeros stays quiet', () => {
    expect(share(0, 0)).toBe('');
  });

  it('is an em dash when there are items but no base to compare with', () => {
    expect(share(4, 0)).toBe('—');
  });
});
