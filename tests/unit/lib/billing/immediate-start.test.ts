// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { immediateStartCheckoutParams } from '@/lib/billing/immediate-start';

const ORIGIN = 'https://www.toptech.es';
const LOCALES = ['es', 'en', 'fr', 'it'] as const;
const PLANS = ['pro_3m_150', 'followup_monthly_1999'] as const;

function params(locale: string, planCode: (typeof PLANS)[number]) {
  const result = immediateStartCheckoutParams({ locale, planCode, origin: ORIGIN });
  const field = result.custom_fields?.[0];
  const option = field?.dropdown?.options[0];
  const submit = result.custom_text?.submit;
  return { field, option, submit: submit ? submit.message : '' };
}

/**
 * TRLGDCU arts. 98.8 and 103 a): the express request to start inside the
 * withdrawal period must carry the buyer's acknowledgement that the right is
 * lost once the service is fully provided; the summary above the pay button
 * gives the price, the renewal and the 14 days.
 */
describe('immediateStartCheckoutParams', () => {
  it.each(LOCALES)('the %s start option also acknowledges losing the right, within Stripe limits', (locale) => {
    const { field, option } = params(locale, 'pro_3m_150');
    expect(field?.key).toBe('immediatestart');
    expect(field?.optional).toBe(false);
    expect(option?.value).toBe('requested');
    // Stripe: field label up to 50 characters, dropdown option label up to 100.
    expect(field?.label.custom.length).toBeLessThanOrEqual(50);
    expect(option?.label.length).toBeLessThanOrEqual(100);
  });

  it('words the acknowledgement in each language', () => {
    expect(params('es', 'pro_3m_150').option?.label).toMatch(/pierdo el desistimiento/);
    expect(params('en', 'pro_3m_150').option?.label).toMatch(/lose the right to withdraw/);
    expect(params('fr', 'pro_3m_150').option?.label).toMatch(/rétractation/);
    expect(params('it', 'pro_3m_150').option?.label).toMatch(/recesso/);
  });

  it.each(LOCALES.flatMap((locale) => PLANS.map((plan) => [locale, plan] as const)))(
    'the %s summary for %s links the terms and fits Stripe’s 1200 characters',
    (locale, plan) => {
      const { submit } = params(locale, plan);
      expect(submit.length).toBeLessThanOrEqual(1200);
      expect(submit).toContain(`](${ORIGIN}/${locale}/terms)`);
      expect(submit).toContain('14');
    },
  );

  it('states the one-off price with VAT and that Pro does not renew', () => {
    expect(params('es', 'pro_3m_150').submit).toMatch(/150\s€ \(IVA incluido\)/);
    expect(params('es', 'pro_3m_150').submit).toMatch(/pago único/);
    expect(params('es', 'pro_3m_150').submit).toMatch(/no se renueva/);
    expect(params('en', 'pro_3m_150').submit).toMatch(/€150 \(VAT included\)/);
    expect(params('en', 'pro_3m_150').submit).toMatch(/does not renew/);
  });

  it('states that Follow-up renews monthly until cancelled from the plan page', () => {
    const es = params('es', 'followup_monthly_1999').submit;
    expect(es).toMatch(/19,99\s€ al mes \(IVA incluido\)/);
    expect(es).toMatch(/se renueva cada mes/);
    expect(es).toMatch(/Plan y facturación, con «Gestionar suscripción»/);
    expect(es).not.toMatch(/no se renueva/);
    expect(params('en', 'followup_monthly_1999').submit).toMatch(/renews every month/);
  });

  it('says how withdrawal works once the service has started', () => {
    expect(params('es', 'pro_3m_150').submit).toMatch(/14 días naturales/);
    // No plan on sale includes sessions (coaching ended): always everything back within the period.
    for (const plan of PLANS) {
      expect(params('es', plan).submit).toMatch(/te devolvemos todo/);
      expect(params('en', plan).submit).toMatch(/we refund everything/);
      for (const locale of LOCALES) {
        expect(params(locale, plan).submit).not.toMatch(/sesión|session|séance|sessione|120/);
      }
    }
    for (const locale of ['es', 'en', 'fr', 'it']) {
      expect(params(locale, 'pro_3m_150').submit).not.toMatch(/proporcional|proportional|proportionnel|proporzional/);
    }
    expect(params('en', 'pro_3m_150').submit).toMatch(/14 calendar days/);
  });

  it('states the discounted amount when a link code is pre-applied, in every locale', () => {
    const withCode = (locale: string) => {
      const submit = immediateStartCheckoutParams({
        locale,
        planCode: 'pro_3m_150',
        origin: ORIGIN,
        amountDueCents: 9_900,
      }).custom_text?.submit;
      return submit ? submit.message : '';
    };
    expect(withCode('es')).toMatch(/Pagas 99\s€ \(IVA incluido, con tu código de descuento\) en un pago único/);
    expect(withCode('en')).toMatch(/You pay €99 \(VAT included, with your discount code\)/);
    expect(withCode('fr')).toMatch(/Tu paies 99\s€ \(TVA incluse, avec ton code de réduction\)/);
    expect(withCode('it')).toMatch(/Paghi 99\s€ \(IVA inclusa, con il tuo codice sconto\)/);
    for (const locale of LOCALES) expect(withCode(locale)).not.toMatch(/150/);
  });

  it('names no figure but says the code is applied when its amount is unknown, and on Follow-up', () => {
    const submit = (planCode: 'pro_3m_150' | 'followup_monthly_1999') => {
      const text = immediateStartCheckoutParams({ locale: 'es', planCode, origin: ORIGIN, promotionApplied: true })
        .custom_text?.submit;
      return text ? text.message : '';
    };
    expect(submit('pro_3m_150')).toMatch(
      /^Tu código de descuento ya está aplicado: el importe final está en el resumen\./,
    );
    expect(submit('pro_3m_150')).not.toMatch(/150/);
    expect(submit('followup_monthly_1999')).toMatch(/^Tu código de descuento ya está aplicado/);
  });

  it('says free, never «0 €», for a 100 % code, in every locale', () => {
    const free = (locale: string) => {
      const submit = immediateStartCheckoutParams({ locale, planCode: 'pro_3m_150', origin: ORIGIN, amountDueCents: 0 })
        .custom_text?.submit;
      return submit ? submit.message : '';
    };
    expect(free('es')).toMatch(/^Gratis con tu código de descuento: no pagas nada y no se renueva\./);
    expect(free('en')).toMatch(/^Free with your discount code/);
    expect(free('fr')).toMatch(/^Gratuit avec ton code de réduction/);
    expect(free('it')).toMatch(/^Gratis con il tuo codice sconto/);
    for (const locale of LOCALES) expect(free(locale)).not.toMatch(/\b0[\s,.]/);
  });

  it('keeps the list price without a code', () => {
    expect(params('es', 'pro_3m_150').submit).toMatch(/Pagas 150\s€ \(IVA incluido\) en un pago único/);
    expect(params('es', 'pro_3m_150').submit).not.toMatch(/código/);
  });

  it('falls back to Spanish for an unknown locale', () => {
    expect(params('de', 'pro_3m_150').submit).toMatch(/14 días naturales/);
  });
});
