// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { TESTIMONIALS_META } from '@/lib/constants/testimonials';

/**
 * Schema guard for testimonials metadata. The values themselves are static
 * and reviewed by humans, but this catches regressions in the shape
 * (e.g. empty name after a refactor, non-string image path).
 */
describe('TESTIMONIALS_META schema', () => {
  it('every testimonial has a non-empty name', () => {
    for (const [index, t] of TESTIMONIALS_META.entries()) {
      expect(typeof t.name, `testimonials[${index}].name`).toBe('string');
      expect(t.name.length, `testimonials[${index}].name empty`).toBeGreaterThan(0);
    }
  });

  it('image paths, when present, are non-empty strings', () => {
    for (const [index, t] of TESTIMONIALS_META.entries()) {
      expect(t.image, `testimonials[${index}].image`).toSatisfy(
        (image: unknown) => image === undefined || (typeof image === 'string' && image.length > 0),
      );
    }
  });
});
