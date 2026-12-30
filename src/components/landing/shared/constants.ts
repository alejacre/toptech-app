/**
 * Tag sent with every landing CTA and section event so conversion of this
 * layout can be compared with the previous one in PostHog. Bump it when the
 * landing structure changes.
 */
export const LANDING_VERSION = 'v3';

/** Testimonials (indices into TESTIMONIALS_META) behind the hero trust line. */
export const TRUST_TESTIMONIAL_INDICES = [3, 2, 4] as const;

/** Testimonials quoted in the proof strip; each needs an `excerpt` in every locale. */
export const PROOF_TESTIMONIAL_INDICES = [4, 1, 3] as const;
