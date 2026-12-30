// @vitest-environment node
import { describe, expect, it } from 'vitest';
import es from '../../../messages/es.json';
import en from '../../../messages/en.json';
import fr from '../../../messages/fr.json';
import it_ from '../../../messages/it.json';
import {
  buildPurchaseConfirmationEmail,
  PURCHASE_WITHDRAWAL_TERMS,
  PURCHASE_WITHDRAWAL_TERMS_LEGACY,
  PURCHASE_PLAN_NAMES,
} from '../../../convex/lib/purchaseConfirmationEmail';
import {
  PURCHASE_CONFIRMATION_LOCALES,
  PURCHASE_CONFIRMATION_PLAN_CODES,
  type PurchaseConfirmationLocale,
} from '../../../convex/lib/validators';

const MESSAGES = { es, en, fr, it: it_ } as const;
const PAID_AT = Date.UTC(2026, 10, 3, 12, 0, 0);
const APP_URL = 'https://www.toptech.es';
/** Intl separates the amount and the € with a no-break space. */
const plain = (value: string) => value.replace(/[\u00a0\u202f]/g, ' ');

function build(overrides: Partial<Parameters<typeof buildPurchaseConfirmationEmail>[0]> = {}) {
  return buildPurchaseConfirmationEmail({
    locale: 'es',
    planCode: 'pro_3m_150',
    name: 'Ana',
    amountTotal: 15_000,
    currency: 'eur',
    paidAt: PAID_AT,
    immediateStartRequested: true,
    contractVersion: 'tools-2026-11',
    appUrl: APP_URL,
    ...overrides,
  });
}

describe('purchase confirmation email by contract', () => {
  it('a tools-only purchase (new checkout) says tools only and everything back', () => {
    const text = plain(build().text);
    expect(text).toContain('Plan Pro (3 meses de las 6 herramientas)');
    expect(text).toContain('Si desistes dentro del plazo, te devolvemos todo.');
    expect(text).toContain(PURCHASE_WITHDRAWAL_TERMS.es.split('\n\n')[0]);
  });

  it.each(PURCHASE_CONFIRMATION_LOCALES)(
    'a purchase through the old checkout (no version, %s) keeps its old terms, with no booking link',
    (locale) => {
      const email = build({ locale, contractVersion: undefined });
      const text = plain(email.text);
      expect(text).toContain(plain(PURCHASE_WITHDRAWAL_TERMS_LEGACY[locale].split('\n\n')[0]));
      expect(text).toMatch(/120/);
      expect(text).toMatch(/Laura/);
      for (const body of [email.text, email.html]) {
        expect(body).not.toContain('/profile/sessions');
        expect(body).not.toMatch(/Reserva tu sesión|Book your session|Réserve ta séance|Prenota la tua sessione/);
      }
    },
  );

  it('keeps the old terms verbatim as accepted on mainline before coaching ended', () => {
    expect(PURCHASE_WITHDRAWAL_TERMS_LEGACY.es).toMatch(/^Si contratas como consumidor/);
    expect(PURCHASE_WITHDRAWAL_TERMS_LEGACY.es).toContain(
      'Vale para Pro, Elite, Follow-up y la sesión extra de coaching',
    );
  });
});

describe('purchase confirmation email', () => {
  it.each(PURCHASE_CONFIRMATION_LOCALES)('keeps the %s withdrawal terms identical to the terms page', (locale) => {
    expect(PURCHASE_WITHDRAWAL_TERMS[locale]).toBe(MESSAGES[locale].pages.terms.sections[6].content);
  });

  it.each(PURCHASE_CONFIRMATION_LOCALES)('names the plans in %s as the billing page does', (locale) => {
    for (const planCode of PURCHASE_CONFIRMATION_PLAN_CODES) {
      expect(PURCHASE_PLAN_NAMES[locale][planCode]).toBe(MESSAGES[locale].pages.profile.billing.planNames[planCode]);
    }
  });

  it.each(PURCHASE_CONFIRMATION_LOCALES)('carries the order, the terms and the model form in %s', (locale) => {
    const email = build({ locale });
    const prefix = locale === 'es' ? '' : `/${locale}`;
    for (const body of [email.text, email.html]) {
      expect(body).toContain(MESSAGES[locale].pages.profile.billing.planNames.pro_3m_150);
      expect(body).toContain('14');
      expect(body).toContain('admin@toptech.es');
      expect(body).toContain('Laura Pérez');
      expect(body).toContain('Calle Ejemplo 1, 28001 Madrid');
      expect(body).toContain('00000000T');
      expect(body).toContain(MESSAGES[locale].pages.profile.billing.withdrawal.button);
      expect(body).not.toContain('/profile/sessions');
      expect(body).toContain(`${APP_URL}${prefix}/profile/plan`);
      expect(body).toContain(`${APP_URL}${prefix}/terms`);
      expect(body).not.toContain('{email}');
      expect(body).not.toContain('{name}');
      expect(body).not.toContain('{address}');
      expect(body).not.toContain('{taxId}');
    }
    expect(email.html).toContain(`<html lang="${locale}">`);
    expect(email.text).toContain(new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(150));
    expect(email.text).toContain(new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(PAID_AT));
    // Withdrawal deadline: purchase date + 14 natural days.
    expect(email.text).toContain(
      new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(Date.UTC(2026, 10, 17, 12)),
    );
  });

  it.each([
    ['en', 'If you withdraw within the period, we refund everything.'],
    ['fr', 'Si tu te rétractes dans le délai, on te rembourse tout.'],
    ['it', 'Se recedi entro il periodo, ti rimborsiamo tutto.'],
  ] as const)('states the full-refund rule in the present in %s, with no session', (locale, sentence) => {
    const text = plain(build({ locale }).text);
    expect(text).toContain(sentence);
    // Only the terms paragraph for older purchases with coaching still names the 120 € per session.
    const withSessionPrice = text.split('\n').filter((line) => line.includes('120'));
    expect(withSessionPrice).toHaveLength(1);
    expect(withSessionPrice[0]).toMatch(/Elite.*2026/);
  });

  it('confirms the contract in Spanish: price with IVA, date and time, start request, deadline and how to withdraw', () => {
    const email = build();
    const text = plain(email.text);
    expect(text).toContain('Confirmación de tu contrato');
    expect(text).toContain('Precio (IVA incluido): 150,00 €');
    expect(text).toContain('Fecha y hora de compra: 3 de noviembre de 2026 a las 13:00');
    expect(text).toContain('pediste expresamente que el servicio empezara ya');
    expect(text).toContain('aceptaste perder el derecho a desistir');
    // One tense: the refund rule is stated in the present, as in the terms.
    expect(text).toContain('Si desistes dentro del plazo, te devolvemos todo.');
    expect(text).not.toContain('Reserva tu sesión');
    expect(text).not.toContain('Aceptaste que, si desistes');
    expect(text).toContain('Puedes desistir hasta el 17 de noviembre de 2026.');
    expect(text).toContain(`Desistir del contrato aquí: ${APP_URL}/profile/plan`);
    expect(text).toContain('Derecho de desistimiento');
    expect(text).toContain('Táchese lo que no proceda');
    expect(text).toContain('Presta el servicio: Laura Pérez, NIF 00000000T');
    expect(text).not.toContain('El plan Follow-up se renueva');
    expect(email.html).toContain(`href="${APP_URL}/profile/plan"`);
  });

  it('counts the deadline on the Madrid calendar, across a clock change', () => {
    // 23:30 in Madrid on 20 March 2027; clocks move forward on 28 March.
    const email = build({ paidAt: Date.UTC(2027, 2, 20, 22, 30) });
    expect(email.text).toContain('20 de marzo de 2027 a las 23:30');
    expect(email.text).toContain('Puedes desistir hasta el 3 de abril de 2027.');
  });

  it('reads in Spanish with tú, with the plan, amount and start request', () => {
    const email = build();
    expect(email.subject).toBe('Compra confirmada: Plan Pro');
    expect(email.text).toContain('Gracias por tu compra, Ana');
    expect(plain(email.text)).toContain('150,00 €');
    expect(email.text).toContain('3 de noviembre de 2026');
    expect(email.text).toContain('3 meses de las 6 herramientas');
    expect(email.text).not.toMatch(/sesión con Laura|Reservar sesión/);
    expect(email.text).toContain('Ya tienes acceso. Tu plan y tus usos están en tu perfil.');
    expect(email.text).toContain('Al pagar pediste expresamente que el servicio empezara ya');
    expect(email.text).toContain('puedes desistir del contrato en 14 días naturales');
    expect(email.text).toContain('A la atención de Laura Pérez');
  });

  it('points the follow-up plan to the plan page, like Pro', () => {
    const email = build({ planCode: 'followup_monthly_1999', amountTotal: 1_999 });
    expect(email.subject).toBe('Compra confirmada: Plan Follow-up');
    expect(plain(email.text)).toContain('19,99 €');
    expect(email.text).toContain(`${APP_URL}/profile/plan`);
    expect(email.text).not.toContain('/profile/sessions');
    expect(email.text).not.toContain('Reserva tu sesión');
    expect(email.text).toContain('puedes desistir del contrato en 14 días naturales');
    expect(plain(email.text)).toContain('El plan Follow-up se renueva cada mes por 19,99 € hasta que lo canceles');
    expect(email.text).toContain('Plan y facturación → Gestionar suscripción');
  });

  it.each(PURCHASE_CONFIRMATION_LOCALES)('tells in %s that only Follow-up renews and how to cancel it', (locale) => {
    const manage = MESSAGES[locale].pages.profile.billing.manage;
    expect(build({ locale, planCode: 'followup_monthly_1999', amountTotal: 1_999 }).text).toContain(manage);
    expect(build({ locale, planCode: 'pro_3m_150' }).text.split(manage)).toHaveLength(2);
  });

  it('leaves the amount out when the session carried none', () => {
    const email = build({ amountTotal: undefined, currency: undefined });
    expect(email.text).not.toContain('Precio (IVA incluido)');
    expect(email.html).not.toContain('Precio (IVA incluido)');
    expect(plain(email.text)).not.toContain('150,00 €');
  });

  it('shows the real amount paid, zero included, and falls back to Spanish for an unknown locale', () => {
    expect(plain(build({ amountTotal: 0 }).text)).toContain('0,00 €');
    const unknown = build({ locale: 'de' as PurchaseConfirmationLocale });
    expect(unknown.subject).toBe('Compra confirmada: Plan Pro');
    expect(unknown.text).toContain(`${APP_URL}/profile/plan`);
  });

  it('leaves out the start request line when it was not requested', () => {
    const email = build({ immediateStartRequested: false });
    expect(email.text).not.toContain('pediste expresamente que el servicio empezara ya');
    expect(email.html).not.toContain('pediste expresamente que el servicio empezara ya');
  });

  it('greets without a name when the account has none', () => {
    expect(build({ name: undefined }).text).toContain('Gracias por tu compra.');
  });

  it('is a complete HTML document that mail filters parse cleanly', () => {
    const email = build();
    expect(email.html.startsWith('<!doctype html>')).toBe(true);
    expect(email.html).toContain('<meta charset="utf-8">');
    expect(email.html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(email.html).toContain(`<title>${email.subject}</title>`);
    expect(email.html.endsWith('</html>')).toBe(true);
  });

  it('links only to the app domain, and the text part carries every link of the HTML', () => {
    const email = build();
    const hrefs = [...email.html.matchAll(/href="([^"]+)"/g)].map(([, href]) => href);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      expect(new URL(href).origin).toBe(APP_URL);
      expect(email.text).toContain(href);
    }
    expect(email.html).not.toMatch(/<img\b/);
  });

  it('escapes every interpolated value in the HTML', () => {
    const email = build({ name: '<script>alert("x")</script>', appUrl: 'https://x.test/"><img src=x>' });
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<img src=x>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.html).toContain('&quot;&gt;&lt;img src=x&gt;');
  });
});
