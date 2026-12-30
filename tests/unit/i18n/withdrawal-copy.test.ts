// @vitest-environment node
import { describe, expect, it } from 'vitest';
import es from '../../../messages/es.json';
import en from '../../../messages/en.json';
import fr from '../../../messages/fr.json';
import it_ from '../../../messages/it.json';

/**
 * Right of withdrawal (TRLGDCU arts. 97, 98, 102-108, Anexo I): the terms
 * section, the short guarantee lines and the FAQ must say the same thing in
 * every locale, and only Follow-up renews.
 */
const LOCALES = { es, en, fr, it: it_ } as const;

const TITLE = {
  es: '7. Derecho de desistimiento',
  en: '7. Right of withdrawal',
  fr: '7. Droit de rétractation',
  it: '7. Diritto di recesso',
} as const;

/** Anexo I B markers of the model withdrawal form, per locale. */
const MODEL_FORM = {
  es: [
    'solo debe cumplimentar y enviar el presente formulario si desea desistir del contrato',
    'Táchese lo que no proceda',
  ],
  en: ['complete and return this form only if you wish to withdraw from the contract', 'Delete as appropriate'],
  fr: ['uniquement si vous souhaitez vous rétracter du contrat', 'Rayez la mention inutile'],
  it: ['solo se si desidera recedere dal contratto', 'Cancellare la dicitura inutile'],
} as const;

describe.each(Object.entries(LOCALES))('withdrawal copy (%s)', (locale, messages) => {
  const key = locale as keyof typeof LOCALES;
  const { pages, landing, metadata } = messages;
  const withdrawal = pages.terms.sections[6];

  it('titles the terms section as the right of withdrawal', () => {
    expect(withdrawal.title).toBe(TITLE[key]);
  });

  it('gives every element of Anexo I A, with the seller identity and the model form', () => {
    const content = withdrawal.content;
    expect(content).toContain('14');
    expect(content).toContain('{email}');
    expect(content).toContain('{name}');
    expect(content).toContain('{taxId}');
    expect(content).toContain('{address}');
    expect(content).toContain('120');
    expect(content).toContain('Follow-up');
    expect(content).toContain(pages.profile.billing.manage);
    for (const marker of MODEL_FORM[key]) expect(content).toContain(marker);
    // The in-app button and the place it lives are named as in the profile.
    expect(content).toContain(pages.profile.billing.withdrawal.button);
    expect(content).toContain(pages.profile.nav.plan);
  });

  it('says only Follow-up renews, never that there is nothing to cancel', () => {
    const renewal = [landing.faq.items[5].answer, pages.pricing.faq.categories.trust.items[1].answer];
    for (const answer of renewal) {
      expect(answer).toContain('Follow-up');
      expect(answer).toContain(pages.profile.billing.manage);
      expect(answer).toContain(pages.profile.nav.plan);
      expect(answer).not.toMatch(/nada que cancelar|nothing to cancel|rien à annuler|niente da disdire/i);
    }
    expect(metadata.pricing.description).toContain('Follow-up');
  });

  it('keeps the short guarantee lines consistent with the terms', () => {
    const lines = [
      pages.pricing.guarantee,
      pages.profile.checkoutSuccess.guarantee,
      landing.faq.items[4].answer,
      pages.pricing.faq.categories.trust.items[0].answer,
    ];
    for (const line of lines) {
      expect(line).toContain('14');
      expect(line).toContain('admin@toptech.es');
      expect(line).not.toMatch(/\{|\}/);
    }
  });

  it('carries the in-app withdrawal keys with their placeholders', () => {
    const w = pages.profile.billing.withdrawal;
    for (const value of Object.values(w)) expect(value.trim()).not.toBe('');
    expect(w.deadline).toContain('{date}');
    expect(w.alreadyRequested).toContain('{date}');
    expect(w.error).toContain('{email}');
  });
});

describe.each(Object.entries(LOCALES))('privacy policy (%s)', (_locale, messages) => {
  it('tells that the purchase confirmation and the start request are kept as proof', () => {
    const retention = messages.pages.privacy.sections.find((section) => section.id === 'retention')!.items;
    const spanish = es.pages.privacy.sections.find((section) => section.id === 'retention')!.items;
    expect(retention).toHaveLength(spanish.length);
    expect(spanish[5]).toMatch(/^Confirmación de compra y tu petición de empezar ya/);
    expect(retention[5]).toMatch(/Stripe|pago|payment|paiement|pagamento/i);
  });
});

describe('Spanish withdrawal copy', () => {
  it('names the in-app flow in plain words', () => {
    const w = es.pages.profile.billing.withdrawal;
    expect(w.title).toBe('Desistir del contrato');
    expect(w.button).toBe('Desistir del contrato aquí');
    expect(w.confirmButton).toBe('Confirmar desistimiento');
    expect(w.done).toBe('Hemos recibido tu desistimiento. Te hemos enviado un acuse de recibo por email.');
  });
});

/**
 * The refund rule for purchases from 24/11/2026: no plan on sale includes
 * sessions, so a withdrawal in time gets everything back. The terms keep the
 * old rule (120 € per session held) for purchases that included coaching.
 */
const FULL_REFUND = {
  es: /te devolvemos todo/i,
  en: /we refund everything/i,
  fr: /on te rembourse tout/i,
  it: /ti rimborsiamo tutto/i,
} as const;
const SESSION_WORDS = /sesi[oó]n|session|séance|sessione|120/i;
const LEGACY_RULE_PRESENT = {
  es: /, se aplica esta regla: si desistes antes de la sesión, te devolvemos su precio completo/,
  en: /, this rule applies: if you withdraw before the session, we refund its full price/,
  fr: /, cette règle s'applique : si tu te rétractes avant la séance, on te rembourse son prix total/,
  it: /, si applica questa regola: se recedi prima della sessione, ti rimborsiamo il suo prezzo completo/,
} as const;
const LEGACY_SESSION_PRICE = { es: '120\u00a0€', en: '€120', fr: '120\u00a0€', it: '120\u00a0€' } as const;

describe.each(Object.entries(LOCALES))('refund rule (%s)', (locale, messages) => {
  const key = locale as keyof typeof LOCALES;
  const { pages, landing } = messages;
  const texts = {
    terms: pages.terms.sections[6].content,
    pricingGuarantee: pages.pricing.guarantee,
    checkoutGuarantee: pages.profile.checkoutSuccess.guarantee,
    landingFaq: landing.faq.items[4].answer,
    pricingFaq: pages.pricing.faq.categories.trust.items[0].answer,
  };
  const shortLines = Object.entries(texts).filter(([name]) => name !== 'terms');

  it.each(Object.entries(texts))('%s promises everything back and no proportional days', (_name, text) => {
    expect(text).toMatch(FULL_REFUND[key]);
    expect(text).not.toMatch(/proporcional|proportional|proportionnel|proporzional|days of access|días de acceso/i);
  });

  it.each(shortLines)('%s no longer mentions sessions or their 120 €', (_name, text) => {
    expect(text).not.toMatch(SESSION_WORDS);
    expect(pages.profile.billing.withdrawal.confirmBody).not.toMatch(SESSION_WORDS);
  });

  it('words the in-app confirm step of an old purchase with held sessions by the old rule', () => {
    const held = pages.profile.billing.withdrawal.confirmBodyHeldSessions;
    expect(held).toContain('{count, plural,');
    expect(held).toContain(LEGACY_SESSION_PRICE[key]);
    expect(held).toContain('14');
  });

  it('keeps the 120 € per held session rule in the terms for older purchases with coaching', () => {
    const legacy = texts.terms.split('\n\n').find((paragraph) => paragraph.includes(LEGACY_SESSION_PRICE[key]));
    expect(legacy).toBeDefined();
    expect(legacy).toContain('2026');
    expect(legacy).toContain('Elite');
    // In the present: a buyer still inside the 14 days reads it as the rule that applies now.
    expect(legacy).toMatch(LEGACY_RULE_PRESENT[key]);
    // One colon introduces the rule (no «…): se aplica…: si…»).
    expect(legacy?.match(/:/g)).toHaveLength(1);
    expect(legacy).not.toMatch(/devolvíamos|desististe|we refunded|you withdrew|remboursait|rimborsavamo/);
  });

  it('keeps prices whole on narrow screens (no break between the amount and €)', () => {
    expect(texts.terms).not.toMatch(/\d €/);
    expect(pages.profile.billing.withdrawal.confirmBody).not.toMatch(
      /proporcional|proportional|proportionnel|proporzional/i,
    );
  });
});
