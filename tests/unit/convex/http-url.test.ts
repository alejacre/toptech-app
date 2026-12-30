// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isHttpUrl } from '../../../convex/lib/utils';
import { PERSONAL_DEFAULTS, legacyKeyForType, typeForLegacyKey } from '../../../convex/lib/milestoneTracking';

describe('isHttpUrl', () => {
  it('accepts absolute http(s) URLs only, without credentials', () => {
    expect(isHttpUrl('https://example.com/cv')).toBe(true);
    expect(isHttpUrl('http://example.com')).toBe(true);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('ftp://example.com')).toBe(false);
    expect(isHttpUrl('https://user:pass@example.com')).toBe(false);
    expect(isHttpUrl('example.com')).toBe(false);
  });
});

describe('tracked milestones', () => {
  it('map each tracked type to its legacy key and back, in personal order', () => {
    expect(PERSONAL_DEFAULTS.map(({ key, type }) => [key, type])).toEqual([
      ['cv_updated', 'cv'],
      ['linkedin_updated', 'linkedin'],
    ]);
    expect(typeForLegacyKey(legacyKeyForType('linkedin')!)).toBe('linkedin');
    expect(legacyKeyForType('certification')).toBeUndefined();
  });
});
