import type Stripe from 'stripe';
import { BILLING_PRICES } from '@/lib/constants/billing';
import { formatEur } from '@/lib/utils/format-price';

/** Stripe custom field keys must be alphanumeric. */
export const IMMEDIATE_START_FIELD_KEY = 'immediatestart';

type CheckoutLocale = 'es' | 'en' | 'fr' | 'it';
export type ImmediateStartPlanCode = 'pro_3m_150' | 'followup_monthly_1999';

const PLAN_PRICE_EUR: Record<ImmediateStartPlanCode, number> = {
  pro_3m_150: BILLING_PRICES.proOneOffEur,
  followup_monthly_1999: BILLING_PRICES.followupMonthlyEur,
};

interface Copy {
  /** Stripe: up to 50 characters. */
  label: string;
  /** Stripe: up to 100 characters. The request and the acknowledgement of art. 103 a). */
  option: string;
  oneOff: (price: string) => string;
  /** One-off with a link code already applied: the price shown is after the discount. */
  oneOffWithCode: (price: string) => string;
  /** A code applied whose figure is unknown here (Stripe's summary above shows it). */
  withCode: string;
  /** One-off with that code: no figure, since the list price would be wrong. */
  oneOffNoFigure: string;
  /** A 100 % code: never «0 €». */
  oneOffFree: string;
  monthly: (price: string) => string;
  /** No plan on sale includes sessions: always everything back. */
  withdrawal: string;
  terms: string;
}

/**
 * Spanish consumer law (TRLGDCU arts. 98.8, 103 a), 108.4): the buyer has 14 days to withdraw,
 * and the service may only start inside that window at the buyer's express request, with the
 * acknowledgement that the right is lost once the service is fully provided. Stripe Checkout asks
 * for both in one required field, so they are recorded on the paid session itself; the summary
 * above the pay button gives the price, whether it renews and how to withdraw.
 */
const COPY: Record<CheckoutLocale, Copy> = {
  es: {
    label: 'Inicio del servicio',
    option: 'Pido empezar ya y sé que pierdo el desistimiento cuando el servicio se preste del todo',
    oneOff: (price) => `Pagas ${price} (IVA incluido) en un pago único: no se renueva.`,
    oneOffWithCode: (price) =>
      `Pagas ${price} (IVA incluido, con tu código de descuento) en un pago único: no se renueva.`,
    withCode: 'Tu código de descuento ya está aplicado: el importe final está en el resumen.',
    oneOffNoFigure: 'Es un pago único (IVA incluido): no se renueva.',
    oneOffFree: 'Gratis con tu código de descuento: no pagas nada y no se renueva.',
    monthly: (price) =>
      `Pagas ${price} al mes (IVA incluido): se renueva cada mes hasta que lo canceles en Plan y facturación, con «Gestionar suscripción».`,
    withdrawal: 'Tienes 14 días naturales desde la compra para desistir sin dar motivos y te devolvemos todo.',
    terms: 'Condiciones',
  },
  en: {
    label: 'Service start',
    option: 'I ask to start now and know I lose the right to withdraw once the service is fully provided',
    oneOff: (price) => `You pay ${price} (VAT included) as a one-time payment: it does not renew.`,
    oneOffWithCode: (price) =>
      `You pay ${price} (VAT included, with your discount code) as a one-time payment: it does not renew.`,
    withCode: 'Your discount code is already applied: the final amount is in the summary.',
    oneOffNoFigure: 'It is a one-time payment (VAT included): it does not renew.',
    oneOffFree: 'Free with your discount code: you pay nothing and it does not renew.',
    monthly: (price) =>
      `You pay ${price} a month (VAT included): it renews every month until you cancel it in Plan and billing, with “Manage subscription”.`,
    withdrawal:
      'You have 14 calendar days from purchase to withdraw without giving a reason, and we refund everything.',
    terms: 'Terms',
  },
  fr: {
    label: 'Début du service',
    option: 'Je demande à commencer et sais perdre la rétractation une fois le service entièrement fourni',
    oneOff: (price) => `Tu paies ${price} (TVA incluse) en un paiement unique : il ne se renouvelle pas.`,
    oneOffWithCode: (price) =>
      `Tu paies ${price} (TVA incluse, avec ton code de réduction) en un paiement unique : il ne se renouvelle pas.`,
    withCode: 'Ton code de réduction est déjà appliqué : le montant final figure dans le récapitulatif.',
    oneOffNoFigure: "C'est un paiement unique (TVA incluse) : il ne se renouvelle pas.",
    oneOffFree: 'Gratuit avec ton code de réduction : tu ne paies rien et il ne se renouvelle pas.',
    monthly: (price) =>
      `Tu paies ${price} par mois (TVA incluse) : il se renouvelle chaque mois jusqu'à ce que tu l'annules dans Offre et facturation, avec « Gérer l'abonnement ».`,
    withdrawal:
      "Tu as 14 jours calendaires après l'achat pour te rétracter sans donner de motif, et on te rembourse tout.",
    terms: 'Conditions',
  },
  it: {
    label: 'Inizio del servizio',
    option: 'Chiedo di iniziare subito e so che perdo il recesso a servizio prestato completamente',
    oneOff: (price) => `Paghi ${price} (IVA inclusa) in un unico pagamento: non si rinnova.`,
    oneOffWithCode: (price) =>
      `Paghi ${price} (IVA inclusa, con il tuo codice sconto) in un unico pagamento: non si rinnova.`,
    withCode: "Il tuo codice sconto è già applicato: l'importo finale è nel riepilogo.",
    oneOffNoFigure: 'È un pagamento unico (IVA inclusa): non si rinnova.',
    oneOffFree: 'Gratis con il tuo codice sconto: non paghi nulla e non si rinnova.',
    monthly: (price) =>
      `Paghi ${price} al mese (IVA inclusa): si rinnova ogni mese finché non lo annulli in Piano e fatturazione, con «Gestisci abbonamento».`,
    withdrawal:
      "Hai 14 giorni di calendario dall'acquisto per recedere senza indicare il motivo, e ti rimborsiamo tutto.",
    terms: 'Condizioni',
  },
};

/** Required "start now" field and the plan summary shown above Stripe's pay button. */
export function immediateStartCheckoutParams({
  locale,
  planCode,
  origin,
  promotionApplied = false,
  amountDueCents,
}: {
  locale: string;
  planCode: ImmediateStartPlanCode;
  /** Base URL of the site the buyer came from, for the terms link. */
  origin: string;
  /** A link's promotion code is pre-applied on this session. */
  promotionApplied?: boolean;
  /** What the buyer pays after that code (minor units), when the server could work it out. */
  amountDueCents?: number;
}): Pick<Stripe.Checkout.SessionCreateParams, 'custom_fields' | 'custom_text'> {
  const lang = (locale in COPY ? locale : 'es') as CheckoutLocale;
  const copy = COPY[lang];
  const price = formatEur(PLAN_PRICE_EUR[planCode], lang);
  const discounted = promotionApplied || amountDueCents !== undefined;
  let billing: string;
  if (planCode === 'followup_monthly_1999') {
    // A code on a subscription may last only some months: the summary shows it, the list price renews.
    billing = discounted ? `${copy.withCode} ${copy.monthly(price)}` : copy.monthly(price);
  } else if (amountDueCents === 0) {
    billing = copy.oneOffFree;
  } else if (amountDueCents !== undefined) {
    billing = copy.oneOffWithCode(formatEur(amountDueCents / 100, lang));
  } else {
    billing = discounted ? `${copy.withCode} ${copy.oneOffNoFigure}` : copy.oneOff(price);
  }
  // Stripe renders Markdown links in custom text.
  const termsUrl = `${origin.replace(/\/+$/, '')}/${lang}/terms`;
  return {
    custom_fields: [
      {
        key: IMMEDIATE_START_FIELD_KEY,
        label: { type: 'custom', custom: copy.label },
        type: 'dropdown',
        dropdown: { options: [{ label: copy.option, value: 'requested' }] },
        optional: false,
      },
    ],
    custom_text: {
      submit: {
        message: `${billing} ${copy.withdrawal} [${copy.terms}](${termsUrl})`,
      },
    },
  };
}
