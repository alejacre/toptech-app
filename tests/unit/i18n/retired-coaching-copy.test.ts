// @vitest-environment node
import { describe, expect, it } from 'vitest';
import es from '../../../messages/es.json';
import en from '../../../messages/en.json';
import fr from '../../../messages/fr.json';
import it_ from '../../../messages/it.json';

/** Coaching and the /oferta sales page ended on 24/11/2026: no copy may still promise them. */
const LOCALES = { es, en, fr, it: it_ } as const;

describe.each(Object.entries(LOCALES))('retired coaching copy (%s)', (_locale, messages) => {
  it('the diagnostic privacy notice no longer says it follows up an offer you requested', () => {
    const section = messages.pages.privacy.sections.find((s) => s.id === 'careerDiagnostic')!;
    // The contract basis line: the report only. (Marketing "offers" keep their own consent line.)
    const contractBasis = section.items.filter((item) => /6\.1\.b|6\(1\)\(b\)/.test(item));
    expect(contractBasis).toHaveLength(1);
    expect(contractBasis[0]).not.toMatch(/oferta|offer|offre|offerta/i);
  });
});

describe.each(Object.entries(LOCALES))('YouTube on the diagnostic result (%s)', (_locale, messages) => {
  it('the cookie and privacy pages name the diagnostic video too, still loaded only on play', () => {
    const youtube = messages.pages.cookies.types.flatMap((type) => type.cookies).find((c) => /YouTube/.test(c.name))!;
    const privacy = messages.pages.privacy.sections.flatMap((s) => s.items).find((item) => /YouTube/.test(item))!;
    for (const text of [youtube.purpose, privacy]) {
      expect(text).toMatch(/diagn/i);
    }
    expect(privacy).toMatch(/reproducir|play|lecture|play/i);
  });
});

describe.each(Object.entries(LOCALES))('Laura on the landing (%s)', (_locale, messages) => {
  it('presents her as an ex-Amazon recruiter, not a career coach (as the JSON-LD does)', () => {
    const { role, photoAlt } = messages.landing.about;
    for (const text of [role, photoAlt]) expect(text).not.toMatch(/coach/i);
    expect(role).toMatch(/Amazon/);
    expect(photoAlt).toMatch(/Amazon/);
  });
});
