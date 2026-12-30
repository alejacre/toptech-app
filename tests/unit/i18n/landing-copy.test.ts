// @vitest-environment node
import { describe, expect, it } from 'vitest';
import es from '../../../messages/es.json';
import en from '../../../messages/en.json';
import fr from '../../../messages/fr.json';
import it_ from '../../../messages/it.json';
import { TESTIMONIALS_META } from '@/lib/constants/testimonials';
import { PROOF_TESTIMONIAL_INDICES, TRUST_TESTIMONIAL_INDICES } from '@/components/landing/shared/constants';

/**
 * Landing claims must stay anchored to real data: the trust line only names
 * companies of the testimonials whose avatars it shows, and proof excerpts are
 * verbatim slices of the recommendation they quote (never invented, never cut
 * mid-sentence with "…").
 */
const LOCALES = { es, en, fr, it: it_ } as const;

const TRUST_COMPANIES = TRUST_TESTIMONIAL_INDICES.map((i) => TESTIMONIALS_META[i].company);

describe.each(Object.entries(LOCALES))('landing copy (%s)', (_locale, messages) => {
  const { landing, pages } = messages;

  it('names exactly the companies behind the trust avatars', () => {
    for (const company of TRUST_COMPANIES) {
      expect(company).toBeTruthy();
      // "Accenture Song" is named as Accenture: the brand is the first word.
      expect(landing.hero.trust).toContain((company as string).split(' ')[0]);
    }
    const otherCompanies = TESTIMONIALS_META.filter(
      (_meta, i) => !(TRUST_TESTIMONIAL_INDICES as readonly number[]).includes(i),
    ).flatMap((meta) => (meta.company ? [meta.company] : []));
    for (const company of otherCompanies) {
      expect(landing.hero.trust).not.toContain(company);
    }
  });

  it('quotes proof excerpts verbatim from the full recommendation', () => {
    for (const i of PROOF_TESTIMONIAL_INDICES) {
      const testimonial = landing.social.testimonials[i] as { quote: string; excerpt?: string };
      expect(testimonial.excerpt, `testimonial ${i} needs an excerpt`).toBeTruthy();
      expect(testimonial.quote).toContain(testimonial.excerpt);
      expect(testimonial.excerpt).not.toMatch(/…|\.\.\./);
    }
  });

  it('asks about renewal, not cancellation, now that plans are one-off payments', () => {
    const landingQuestions = landing.faq.items.map((item) => item.question);
    const pricingQuestions = Object.values(pages.pricing.faq.categories).flatMap((category) =>
      category.items.map((item) => item.question),
    );
    for (const question of [...landingQuestions, ...pricingQuestions]) {
      expect(question).not.toMatch(/cancel|annul/i);
    }
  });

  it('keeps the landing FAQ short', () => {
    expect(landing.faq.items.length).toBeGreaterThanOrEqual(5);
    expect(landing.faq.items.length).toBeLessThanOrEqual(6);
  });

  it('never hard-codes a euro amount in price copy: the formatter fills {price}', () => {
    const priceCopy = [landing.hero.priceAnchor, pages.profile.billing.buyPro, pages.profile.billing.followup.cta];
    for (const copy of priceCopy) {
      expect(copy).toContain('{price}');
      expect(copy).not.toMatch(/\d\s?€|€\s?\d/);
    }
  });
});

describe('unverifiable claims', () => {
  it.each(['es', 'en', 'fr', 'it'])('%s pricing FAQ makes no unproven track-record claims', async (locale) => {
    const messages = (await import(`../../../messages/${locale}.json`)).default;
    const text = JSON.stringify(messages.pages.pricing.faq);
    expect(text).not.toMatch(/decenas|dozens|dizaines|decine|Google|Meta/);
  });

  it.each(['es', 'en', 'fr', 'it'])('%s resources page makes no unproven track-record claims', async (locale) => {
    const messages = (await import(`../../../messages/${locale}.json`)).default;
    const text = JSON.stringify(messages.tools.resources);
    expect(text).not.toMatch(/Google|Meta|\+50|50\+/);
  });
});
