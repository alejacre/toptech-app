import { EMAIL_COLORS, EMAIL_FONTS } from '../../src/emails/constants';
import { DATA_CONTROLLER } from '../../src/lib/constants/legal';
import { escapeHtml } from './html';
import {
  toPurchaseConfirmationLocale,
  type PurchaseConfirmationArg,
  type PurchaseConfirmationLocale,
  type PurchaseConfirmationPlanCode,
} from './validators';

/**
 * Purchase confirmation on a durable medium (TRLGDCU art. 98.7): the contract
 * (plan, price, date and time), the buyer's express request to start right
 * away and its consequences (arts. 98.8, 103 a, 108.4), the withdrawal
 * deadline, how to withdraw, the full withdrawal terms with the model form
 * (Anexo I A and B) and the seller identity. Sent once per checkout session by
 * `purchaseConfirmationEmails.send`.
 */

/**
 * Copy of `pages.terms.sections[6].content` in messages/<locale>.json, with
 * its `{email}`, `{name}`, `{taxId}` and `{address}` params. Change both
 * together: a unit test fails when they differ.
 */
export const PURCHASE_WITHDRAWAL_TERMS: Record<PurchaseConfirmationLocale, string> = {
  es: 'Si contratas como consumidor, puedes desistir del contrato en 14 días naturales desde el día de la compra (el día del pago), sin dar motivos y sin ninguna penalización. Vale para Pro y Follow-up.\n\nPara desistir, avísanos de forma clara antes de que acabe el plazo: pulsa «Desistir del contrato aquí» en tu perfil (Plan y facturación), escríbenos a {email} o envíanos el modelo de formulario de abajo, que no es obligatorio. Llegas a tiempo si envías tu aviso antes de que terminen los 14 días. Si usas el botón, te enviamos un acuse de recibo por email.\n\nTe devolvemos todos los pagos recibidos sin demoras indebidas y, como máximo, en 14 días naturales desde que recibimos tu aviso, por el mismo medio de pago que usaste y sin ningún coste para ti.\n\nAl pagar nos pides expresamente que el servicio empiece ya, dentro del plazo de desistimiento. Si desistes dentro del plazo, te devolvemos todo. No puedes desistir de un contrato ya prestado por completo.\n\nCompras con sesiones de coaching (Pro y Elite comprados hasta noviembre de 2026 y la sesión extra de 120 €, que ya no vendemos), se aplica esta regla: si desistes antes de la sesión, te devolvemos su precio completo; si ya has hecho alguna, el importe menos 120 € por cada sesión realizada. Una sesión hecha ya no se puede desistir, porque al pagar pediste que empezara ya y aceptaste perder ese derecho cuando estuviera prestada por completo.\n\nRenovaciones: Pro es un pago único de 3 meses y no se renueva. Follow-up se renueva cada mes por 19,99 € hasta que lo canceles. Puedes cancelarlo cuando quieras en tu perfil: Plan y facturación → Gestionar suscripción. Deja de renovarse al final del mes ya pagado. Las renovaciones no abren un nuevo plazo de 14 días.\n\nModelo de formulario de desistimiento\n(solo debe cumplimentar y enviar el presente formulario si desea desistir del contrato)\n– A la atención de {name}, NIF {taxId}, {address}, {email}:\n– Por la presente le comunico/comunicamos (*) que desisto de mi/desistimos de nuestro (*) contrato de prestación del siguiente servicio (*):\n– Pedido el/recibido el (*):\n– Nombre del consumidor y usuario o de los consumidores y usuarios:\n– Domicilio del consumidor y usuario o de los consumidores y usuarios:\n– Firma del consumidor y usuario o de los consumidores y usuarios (solo si el presente formulario se presenta en papel):\n– Fecha:\n(*) Táchese lo que no proceda.',
  en: 'If you buy as a consumer, you can withdraw from the contract within 14 calendar days from the day of purchase (the day you pay), without giving any reason and without any penalty. This applies to Pro and Follow-up.\n\nTo withdraw, tell us clearly before the period ends: press “Withdraw from the contract here” in your profile (Plan and billing), write to {email} or send us the model form below, which is not required. You are on time if you send your notice before the 14 days are over. If you use the button, we email you an acknowledgement of receipt.\n\nWe refund all payments received without undue delay and at the latest within 14 calendar days of receiving your notice, using the same payment method you used and at no cost to you.\n\nBy paying you expressly ask for the service to start right away, within the withdrawal period. If you withdraw within the period, we refund everything. You cannot withdraw from a contract that has already been fully provided.\n\nPurchases with coaching sessions (Pro and Elite bought up to November 2026 and the extra €120 session, which we no longer sell), this rule applies: if you withdraw before the session, we refund its full price; if you have already had one, the amount minus €120 for each session held. A session already held can no longer be withdrawn from, because when paying you asked for it to start right away and accepted that you would lose that right once it had been fully provided.\n\nRenewals: Pro is a one-time payment for 3 months and does not renew. Follow-up renews every month at €19.99 until you cancel it. You can cancel it at any time in your profile: Plan and billing → Manage subscription. It stops renewing at the end of the month already paid. Renewals do not open a new 14-day period.\n\nModel withdrawal form\n(complete and return this form only if you wish to withdraw from the contract)\n– To {name}, tax ID (NIF) {taxId}, {address}, {email}:\n– I/We (*) hereby give notice that I/We (*) withdraw from my/our (*) contract for the provision of the following service (*):\n– Ordered on/received on (*):\n– Name of consumer(s):\n– Address of consumer(s):\n– Signature of consumer(s) (only if this form is notified on paper):\n– Date:\n(*) Delete as appropriate.',
  fr: "Si tu achètes en tant que consommateur, tu peux te rétracter du contrat dans un délai de 14 jours calendaires à compter du jour de l'achat (le jour du paiement), sans donner de motif et sans aucune pénalité. Cela vaut pour Pro et Follow-up.\n\nPour te rétracter, informe-nous clairement avant la fin du délai : clique sur « Me rétracter du contrat ici » dans ton profil (Offre et facturation), écris-nous à {email} ou envoie-nous le modèle de formulaire ci-dessous, qui n'est pas obligatoire. Tu es dans les délais si tu envoies ta demande avant la fin des 14 jours. Si tu utilises le bouton, on t'envoie un accusé de réception par email.\n\nOn te rembourse tous les paiements reçus sans retard excessif et au plus tard 14 jours calendaires après réception de ta demande, avec le même moyen de paiement que celui utilisé et sans aucun frais pour toi.\n\nEn payant, tu demandes expressément que le service commence tout de suite, pendant le délai de rétractation. Si tu te rétractes dans le délai, on te rembourse tout. Tu ne peux pas te rétracter d'un contrat déjà entièrement fourni.\n\nAchats avec séances de coaching (Pro et Elite achetés jusqu'en novembre 2026 et la séance supplémentaire à 120 €, que nous ne vendons plus), cette règle s'applique : si tu te rétractes avant la séance, on te rembourse son prix total ; si tu en as déjà fait une, le montant moins 120 € par séance réalisée. Une séance déjà réalisée ne peut plus faire l'objet d'une rétractation, car en payant tu as demandé qu'elle commence tout de suite et accepté de perdre ce droit une fois la séance entièrement fournie.\n\nRenouvellements : Pro est un paiement unique pour 3 mois et ne se renouvelle pas. Follow-up se renouvelle chaque mois à 19,99 € jusqu'à ce que tu l'annules. Tu peux l'annuler à tout moment dans ton profil : Offre et facturation → Gérer l'abonnement. Il cesse de se renouveler à la fin du mois déjà payé. Les renouvellements n'ouvrent pas de nouveau délai de 14 jours.\n\nModèle de formulaire de rétractation\n(veuillez compléter et renvoyer le présent formulaire uniquement si vous souhaitez vous rétracter du contrat)\n– À l'attention de {name}, NIF {taxId}, {address}, {email} :\n– Je/Nous (*) vous notifie/notifions (*) par la présente ma/notre (*) rétractation du contrat portant sur la prestation de services (*) ci-dessous :\n– Commandé le (*)/reçu le (*) :\n– Nom du (des) consommateur(s) :\n– Adresse du (des) consommateur(s) :\n– Signature du (des) consommateur(s) (uniquement en cas de notification du présent formulaire sur papier) :\n– Date :\n(*) Rayez la mention inutile.",
  it: "Se acquisti come consumatore, puoi recedere dal contratto entro 14 giorni di calendario dal giorno dell'acquisto (il giorno del pagamento), senza indicare il motivo e senza alcuna penale. Vale per Pro e Follow-up.\n\nPer recedere, comunicacelo in modo chiaro prima della scadenza: premi «Recedi dal contratto qui» nel tuo profilo (Piano e fatturazione), scrivici a {email} o inviaci il modulo tipo qui sotto, che non è obbligatorio. Sei nei tempi se invii la comunicazione prima che finiscano i 14 giorni. Se usi il pulsante, ti inviamo una conferma di ricezione via email.\n\nTi rimborsiamo tutti i pagamenti ricevuti senza indebito ritardo e al più tardi entro 14 giorni di calendario dalla ricezione della tua comunicazione, con lo stesso mezzo di pagamento che hai usato e senza alcun costo per te.\n\nPagando chiedi espressamente che il servizio inizi subito, durante il periodo di recesso. Se recedi entro il periodo, ti rimborsiamo tutto. Non puoi recedere da un contratto già prestato completamente.\n\nAcquisti con sessioni di coaching (Pro ed Elite acquistati fino a novembre 2026 e la sessione extra da 120 €, che non vendiamo più), si applica questa regola: se recedi prima della sessione, ti rimborsiamo il suo prezzo completo; se ne hai già fatta qualcuna, l'importo meno 120 € per ogni sessione svolta. Una sessione già svolta non si può più recedere, perché pagando hai chiesto che iniziasse subito e hai accettato di perdere questo diritto una volta prestata completamente.\n\nRinnovi: Pro è un pagamento unico per 3 mesi e non si rinnova. Follow-up si rinnova ogni mese a 19,99 € finché non lo annulli. Puoi annullarlo quando vuoi nel tuo profilo: Piano e fatturazione → Gestisci abbonamento. Smette di rinnovarsi alla fine del mese già pagato. I rinnovi non aprono un nuovo periodo di 14 giorni.\n\nModulo tipo di recesso\n(compilare e restituire il presente modulo solo se si desidera recedere dal contratto)\n– Destinatario: {name}, codice fiscale (NIF) {taxId}, {address}, {email}:\n– Con la presente io/noi (*) notifichiamo il recesso dal mio/nostro (*) contratto di prestazione dei seguenti servizi (*):\n– Ordinato il (*)/ricevuto il (*):\n– Nome del/dei consumatore(i):\n– Indirizzo del/dei consumatore(i):\n– Firma del/dei consumatore(i) (solo se il presente modulo è notificato in versione cartacea):\n– Data:\n(*) Cancellare la dicitura inutile.",
};

/**
 * The withdrawal terms of the old contract (plans that included sessions with
 * Laura), verbatim as accepted before coaching ended. A purchase without
 * `contractVersion` went through that checkout, so its confirmation keeps them.
 */
export const PURCHASE_WITHDRAWAL_TERMS_LEGACY: Record<PurchaseConfirmationLocale, string> = {
  es: 'Si contratas como consumidor, puedes desistir del contrato en 14 días naturales desde el día de la compra (el día del pago), sin dar motivos y sin ninguna penalización. Vale para Pro, Elite, Follow-up y la sesión extra de coaching de 120 €.\n\nPara desistir, avísanos de forma clara antes de que acabe el plazo: pulsa «Desistir del contrato aquí» en tu perfil (Plan y facturación), escríbenos a {email} o envíanos el modelo de formulario de abajo, que no es obligatorio. La sesión extra de 120 € se compra aparte y no aparece en tu perfil: para desistir de ella, escríbenos a {email} o envíanos el formulario. Llegas a tiempo si envías tu aviso antes de que terminen los 14 días. Si usas el botón, te enviamos un acuse de recibo por email.\n\nTe devolvemos todos los pagos recibidos sin demoras indebidas y, como máximo, en 14 días naturales desde que recibimos tu aviso, por el mismo medio de pago que usaste y sin ningún coste para ti.\n\nAl pagar nos pides expresamente que el servicio empiece ya, dentro del plazo de desistimiento. Si aún no has hecho ninguna sesión, te devolvemos todo. Si ya has hecho alguna, te devolvemos el importe menos 120 € por cada sesión realizada.\n\nSesiones de coaching (las de Pro y Elite y la sesión extra de 120 €): si desistes antes de la sesión, te devolvemos su precio completo. Una vez hecha, ya no puedes desistir de esa sesión, porque al pagar pediste que empezara ya y aceptaste perder ese derecho cuando estuviera prestada por completo. Tampoco puedes desistir de un contrato ya prestado por completo.\n\nRenovaciones: Pro y Elite son pagos únicos de 3 meses y no se renuevan. Follow-up se renueva cada mes por 19,99 € hasta que lo canceles. Puedes cancelarlo cuando quieras en tu perfil: Plan y facturación → Gestionar suscripción. Deja de renovarse al final del mes ya pagado. Las renovaciones no abren un nuevo plazo de 14 días.\n\nModelo de formulario de desistimiento\n(solo debe cumplimentar y enviar el presente formulario si desea desistir del contrato)\n– A la atención de {name}, NIF {taxId}, {address}, {email}:\n– Por la presente le comunico/comunicamos (*) que desisto de mi/desistimos de nuestro (*) contrato de prestación del siguiente servicio (*):\n– Pedido el/recibido el (*):\n– Nombre del consumidor y usuario o de los consumidores y usuarios:\n– Domicilio del consumidor y usuario o de los consumidores y usuarios:\n– Firma del consumidor y usuario o de los consumidores y usuarios (solo si el presente formulario se presenta en papel):\n– Fecha:\n(*) Táchese lo que no proceda.',
  en: "If you buy as a consumer, you can withdraw from the contract within 14 calendar days from the day of purchase (the day you pay), without giving any reason and without any penalty. This applies to Pro, Elite, Follow-up and the extra €120 coaching session.\n\nTo withdraw, tell us clearly before the period ends: press “Withdraw from the contract here” in your profile (Plan and billing), write to {email} or send us the model form below, which is not required. The extra €120 session is bought separately and does not appear in your profile: to withdraw from it, write to {email} or send us the form. You are on time if you send your notice before the 14 days are over. If you use the button, we email you an acknowledgement of receipt.\n\nWe refund all payments received without undue delay and at the latest within 14 calendar days of receiving your notice, using the same payment method you used and at no cost to you.\n\nBy paying you expressly ask for the service to start right away, within the withdrawal period. If you haven't had any session yet, we refund everything. If you have had one, we refund the amount minus €120 for each session held.\n\nCoaching sessions (those in Pro and Elite and the extra €120 session): if you withdraw before the session, we refund its full price. Once it has been held, you can no longer withdraw from that session, because when paying you asked for it to start right away and accepted that you would lose that right once it had been fully provided. You also cannot withdraw from a contract that has already been fully provided.\n\nRenewals: Pro and Elite are one-time payments for 3 months and do not renew. Follow-up renews every month at €19.99 until you cancel it. You can cancel it at any time in your profile: Plan and billing → Manage subscription. It stops renewing at the end of the month already paid. Renewals do not open a new 14-day period.\n\nModel withdrawal form\n(complete and return this form only if you wish to withdraw from the contract)\n– To {name}, tax ID (NIF) {taxId}, {address}, {email}:\n– I/We (*) hereby give notice that I/We (*) withdraw from my/our (*) contract for the provision of the following service (*):\n– Ordered on/received on (*):\n– Name of consumer(s):\n– Address of consumer(s):\n– Signature of consumer(s) (only if this form is notified on paper):\n– Date:\n(*) Delete as appropriate.",
  fr: "Si tu achètes en tant que consommateur, tu peux te rétracter du contrat dans un délai de 14 jours calendaires à compter du jour de l'achat (le jour du paiement), sans donner de motif et sans aucune pénalité. Cela vaut pour Pro, Elite, Follow-up et la séance de coaching supplémentaire à 120 €.\n\nPour te rétracter, informe-nous clairement avant la fin du délai : clique sur « Me rétracter du contrat ici » dans ton profil (Offre et facturation), écris-nous à {email} ou envoie-nous le modèle de formulaire ci-dessous, qui n'est pas obligatoire. La séance supplémentaire à 120 € s'achète à part et n'apparaît pas dans ton profil : pour t'en rétracter, écris-nous à {email} ou envoie-nous le formulaire. Tu es dans les délais si tu envoies ta demande avant la fin des 14 jours. Si tu utilises le bouton, on t'envoie un accusé de réception par email.\n\nOn te rembourse tous les paiements reçus sans retard excessif et au plus tard 14 jours calendaires après réception de ta demande, avec le même moyen de paiement que celui utilisé et sans aucun frais pour toi.\n\nEn payant, tu demandes expressément que le service commence tout de suite, pendant le délai de rétractation. Si tu n'as encore fait aucune séance, on te rembourse tout. Si tu en as déjà fait une, on te rembourse le montant moins 120 € par séance réalisée.\n\nSéances de coaching (celles de Pro et Elite et la séance supplémentaire à 120 €) : si tu te rétractes avant la séance, on te rembourse son prix total. Une fois la séance réalisée, tu ne peux plus te rétracter pour celle-ci, car en payant tu as demandé qu'elle commence tout de suite et accepté de perdre ce droit une fois la séance entièrement fournie. Tu ne peux pas non plus te rétracter d'un contrat déjà entièrement fourni.\n\nRenouvellements : Pro et Elite sont des paiements uniques pour 3 mois et ne se renouvellent pas. Follow-up se renouvelle chaque mois à 19,99 € jusqu'à ce que tu l'annules. Tu peux l'annuler à tout moment dans ton profil : Offre et facturation → Gérer l'abonnement. Il cesse de se renouveler à la fin du mois déjà payé. Les renouvellements n'ouvrent pas de nouveau délai de 14 jours.\n\nModèle de formulaire de rétractation\n(veuillez compléter et renvoyer le présent formulaire uniquement si vous souhaitez vous rétracter du contrat)\n– À l'attention de {name}, NIF {taxId}, {address}, {email} :\n– Je/Nous (*) vous notifie/notifions (*) par la présente ma/notre (*) rétractation du contrat portant sur la prestation de services (*) ci-dessous :\n– Commandé le (*)/reçu le (*) :\n– Nom du (des) consommateur(s) :\n– Adresse du (des) consommateur(s) :\n– Signature du (des) consommateur(s) (uniquement en cas de notification du présent formulaire sur papier) :\n– Date :\n(*) Rayez la mention inutile.",
  it: "Se acquisti come consumatore, puoi recedere dal contratto entro 14 giorni di calendario dal giorno dell'acquisto (il giorno del pagamento), senza indicare il motivo e senza alcuna penale. Vale per Pro, Elite, Follow-up e la sessione di coaching extra da 120 €.\n\nPer recedere, comunicacelo in modo chiaro prima della scadenza: premi «Recedi dal contratto qui» nel tuo profilo (Piano e fatturazione), scrivici a {email} o inviaci il modulo tipo qui sotto, che non è obbligatorio. La sessione extra da 120 € si acquista a parte e non compare nel tuo profilo: per recedere, scrivici a {email} o inviaci il modulo. Sei nei tempi se invii la comunicazione prima che finiscano i 14 giorni. Se usi il pulsante, ti inviamo una conferma di ricezione via email.\n\nTi rimborsiamo tutti i pagamenti ricevuti senza indebito ritardo e al più tardi entro 14 giorni di calendario dalla ricezione della tua comunicazione, con lo stesso mezzo di pagamento che hai usato e senza alcun costo per te.\n\nPagando chiedi espressamente che il servizio inizi subito, durante il periodo di recesso. Se non hai ancora fatto nessuna sessione, ti rimborsiamo tutto. Se ne hai già fatta qualcuna, ti rimborsiamo l'importo meno 120 € per ogni sessione svolta.\n\nSessioni di coaching (quelle di Pro ed Elite e la sessione extra da 120 €): se recedi prima della sessione, ti rimborsiamo il suo prezzo completo. Una volta svolta, non puoi più recedere da quella sessione, perché pagando hai chiesto che iniziasse subito e hai accettato di perdere questo diritto una volta prestata completamente. Non puoi recedere nemmeno da un contratto già prestato completamente.\n\nRinnovi: Pro ed Elite sono pagamenti unici per 3 mesi e non si rinnovano. Follow-up si rinnova ogni mese a 19,99 € finché non lo annulli. Puoi annullarlo quando vuoi nel tuo profilo: Piano e fatturazione → Gestisci abbonamento. Smette di rinnovarsi alla fine del mese già pagato. I rinnovi non aprono un nuovo periodo di 14 giorni.\n\nModulo tipo di recesso\n(compilare e restituire il presente modulo solo se si desidera recedere dal contratto)\n– Destinatario: {name}, codice fiscale (NIF) {taxId}, {address}, {email}:\n– Con la presente io/noi (*) notifichiamo il recesso dal mio/nostro (*) contratto di prestazione dei seguenti servizi (*):\n– Ordinato il (*)/ricevuto il (*):\n– Nome del/dei consumatore(i):\n– Indirizzo del/dei consumatore(i):\n– Firma del/dei consumatore(i) (solo se il presente modulo è notificato in versione cartacea):\n– Data:\n(*) Cancellare la dicitura inutile.",
};

/**
 * Kill switch: sending stays on unless `PURCHASE_CONFIRMATION_EMAILS_ENABLED`
 * is exactly `false`, so production needs no setting. The caller passes its
 * environment (`purchaseConfirmationEmails.send`).
 */
export function canSendPurchaseConfirmationEmail(env: Record<string, string | undefined>): boolean {
  return env.PURCHASE_CONFIRMATION_EMAILS_ENABLED !== 'false';
}

/** As `pages.profile.billing.planNames` in messages/<locale>.json (a unit test compares them). */
export const PURCHASE_PLAN_NAMES: Record<PurchaseConfirmationLocale, Record<PurchaseConfirmationPlanCode, string>> = {
  es: { pro_3m_150: 'Plan Pro', elite_3m_500: 'Plan Elite', followup_monthly_1999: 'Plan Follow-up' },
  en: { pro_3m_150: 'Pro Plan', elite_3m_500: 'Elite Plan', followup_monthly_1999: 'Follow-up Plan' },
  fr: { pro_3m_150: 'Plan Pro', elite_3m_500: 'Plan Elite', followup_monthly_1999: 'Plan Follow-up' },
  it: { pro_3m_150: 'Piano Pro', elite_3m_500: 'Piano Elite', followup_monthly_1999: 'Piano Follow-up' },
};

type Copy = {
  subject: (plan: string) => string;
  thanks: (name?: string) => string;
  includes: Record<PurchaseConfirmationPlanCode, string>;
  contractHeading: string;
  plan: string;
  amount: string;
  date: string;
  nextHeading: string;
  /** Every plan: the access is live, see the plan. */
  nextPlan: string;
  planButton: string;
  /** The express request to start within the period and what it means (arts. 98.8, 103 a, 108.4). */
  startRequested: string;
  /** The old contract (no `contractVersion`): what its plans included and its start request with sessions. */
  legacyIncludes: Pick<Record<PurchaseConfirmationPlanCode, string>, 'pro_3m_150' | 'elite_3m_500'>;
  legacyStartRequested: string;
  /** Only Follow-up renews. */
  renewal: (price: string) => string;
  deadline: (date: string) => string;
  withdrawHow: (email: string) => string;
  /** As `pages.profile.billing.withdrawal.button` in messages/<locale>.json. */
  withdrawButton: string;
  withdrawalHeading: string;
  terms: string;
  provider: string;
  taxId: string;
};

const COPY: Record<PurchaseConfirmationLocale, Copy> = {
  es: {
    subject: (plan) => `Compra confirmada: ${plan}`,
    thanks: (name) => (name ? `Gracias por tu compra, ${name}.` : 'Gracias por tu compra.'),
    includes: {
      pro_3m_150: '3 meses de las 6 herramientas',
      elite_3m_500: '3 meses de las 6 herramientas',
      followup_monthly_1999: 'acceso mensual a las herramientas',
    },
    contractHeading: 'Confirmación de tu contrato',
    plan: 'Plan',
    amount: 'Precio (IVA incluido)',
    date: 'Fecha y hora de compra',
    nextHeading: 'Siguiente paso',
    nextPlan: 'Ya tienes acceso. Tu plan y tus usos están en tu perfil.',
    planButton: 'Ver mi plan',
    startRequested:
      'Al pagar pediste expresamente que el servicio empezara ya, dentro del plazo de desistimiento, y aceptaste perder el derecho a desistir cuando el servicio se haya prestado por completo. Si desistes dentro del plazo, te devolvemos todo.',
    legacyIncludes: {
      pro_3m_150: '1 sesión 1:1 con Laura y 3 meses de herramientas',
      elite_3m_500: '3 sesiones 1:1 con Laura y 3 meses de herramientas',
    },
    legacyStartRequested:
      'Al pagar pediste expresamente que el servicio empezara ya, dentro del plazo de desistimiento, y aceptaste perder el derecho a desistir cuando el servicio, o una sesión, se haya prestado por completo. Si desistes después de alguna sesión, te devolvemos el importe menos 120 € por cada sesión realizada.',
    renewal: (price) =>
      `El plan Follow-up se renueva cada mes por ${price} hasta que lo canceles. Puedes cancelarlo cuando quieras en tu perfil: Plan y facturación → Gestionar suscripción. Deja de renovarse al final del mes ya pagado.`,
    deadline: (date) => `Puedes desistir hasta el ${date}.`,
    withdrawHow: (email) =>
      `Para desistir, pulsa «Desistir del contrato aquí» en tu perfil (Plan y facturación), escríbenos a ${email} o envíanos el modelo de formulario que tienes más abajo.`,
    withdrawButton: 'Desistir del contrato aquí',
    withdrawalHeading: 'Derecho de desistimiento',
    terms: 'Condiciones completas',
    provider: 'Presta el servicio',
    taxId: 'NIF',
  },
  en: {
    subject: (plan) => `Purchase confirmed: ${plan}`,
    thanks: (name) => (name ? `Thanks for your purchase, ${name}.` : 'Thanks for your purchase.'),
    includes: {
      pro_3m_150: '3 months of the 6 tools',
      elite_3m_500: '3 months of the 6 tools',
      followup_monthly_1999: 'monthly access to the tools',
    },
    contractHeading: 'Confirmation of your contract',
    plan: 'Plan',
    amount: 'Price (VAT included)',
    date: 'Purchase date and time',
    nextHeading: 'Next step',
    nextPlan: 'Your access is active. Your plan and usage are in your profile.',
    planButton: 'See my plan',
    startRequested:
      'When paying you expressly asked for the service to start right away, within the withdrawal period, and accepted that you lose the right to withdraw once the service has been fully provided. If you withdraw within the period, we refund everything.',
    legacyIncludes: {
      pro_3m_150: '1 one-to-one session with Laura and 3 months of tools',
      elite_3m_500: '3 one-to-one sessions with Laura and 3 months of tools',
    },
    legacyStartRequested:
      'When paying you expressly asked for the service to start right away, within the withdrawal period, and accepted that you lose the right to withdraw once the service, or a session, has been fully provided. If you withdraw after a session, we refund the amount minus €120 for each session held.',
    renewal: (price) =>
      `The Follow-up plan renews every month at ${price} until you cancel it. You can cancel it at any time in your profile: Plan and billing → Manage subscription. It stops renewing at the end of the month already paid.`,
    deadline: (date) => `You can withdraw until ${date}.`,
    withdrawHow: (email) =>
      `To withdraw, press “Withdraw from the contract here” in your profile (Plan and billing), write to ${email} or send us the model form below.`,
    withdrawButton: 'Withdraw from the contract here',
    withdrawalHeading: 'Right of withdrawal',
    terms: 'Full terms',
    provider: 'Service provided by',
    taxId: 'tax ID (NIF)',
  },
  fr: {
    subject: (plan) => `Achat confirmé : ${plan}`,
    thanks: (name) => (name ? `Merci pour ton achat, ${name}.` : 'Merci pour ton achat.'),
    includes: {
      pro_3m_150: '3 mois des 6 outils',
      elite_3m_500: '3 mois des 6 outils',
      followup_monthly_1999: 'accès mensuel aux outils',
    },
    contractHeading: 'Confirmation de ton contrat',
    plan: 'Plan',
    amount: 'Prix (TVA incluse)',
    date: 'Date et heure d’achat',
    nextHeading: 'Prochaine étape',
    nextPlan: 'Ton accès est actif. Ton plan et ton utilisation sont dans ton profil.',
    planButton: 'Voir mon plan',
    startRequested:
      'En payant, tu as demandé expressément que le service commence tout de suite, pendant le délai de rétractation, et tu as accepté de perdre le droit de rétractation une fois le service entièrement fourni. Si tu te rétractes dans le délai, on te rembourse tout.',
    legacyIncludes: {
      pro_3m_150: '1 séance individuelle avec Laura et 3 mois d’outils',
      elite_3m_500: '3 séances individuelles avec Laura et 3 mois d’outils',
    },
    legacyStartRequested:
      'En payant, tu as demandé expressément que le service commence tout de suite, pendant le délai de rétractation, et tu as accepté de perdre le droit de rétractation une fois le service, ou une séance, entièrement fourni. Si tu te rétractes après une séance, on te rembourse le montant moins 120 € par séance réalisée.',
    renewal: (price) =>
      `Le plan Follow-up se renouvelle chaque mois à ${price} jusqu’à ce que tu l’annules. Tu peux l’annuler à tout moment dans ton profil : Offre et facturation → Gérer l'abonnement. Il cesse de se renouveler à la fin du mois déjà payé.`,
    deadline: (date) => `Tu peux te rétracter jusqu’au ${date}.`,
    withdrawHow: (email) =>
      `Pour te rétracter, clique sur « Me rétracter du contrat ici » dans ton profil (Offre et facturation), écris-nous à ${email} ou envoie-nous le modèle de formulaire ci-dessous.`,
    withdrawButton: 'Me rétracter du contrat ici',
    withdrawalHeading: 'Droit de rétractation',
    terms: 'Conditions complètes',
    provider: 'Service fourni par',
    taxId: 'NIF',
  },
  it: {
    subject: (plan) => `Acquisto confermato: ${plan}`,
    thanks: (name) => (name ? `Grazie per il tuo acquisto, ${name}.` : 'Grazie per il tuo acquisto.'),
    includes: {
      pro_3m_150: '3 mesi dei 6 strumenti',
      elite_3m_500: '3 mesi dei 6 strumenti',
      followup_monthly_1999: 'accesso mensile agli strumenti',
    },
    contractHeading: 'Conferma del tuo contratto',
    plan: 'Piano',
    amount: 'Prezzo (IVA inclusa)',
    date: 'Data e ora di acquisto',
    nextHeading: 'Prossimo passo',
    nextPlan: 'Il tuo accesso è attivo. Il tuo piano e i tuoi utilizzi sono nel tuo profilo.',
    planButton: 'Vedi il mio piano',
    startRequested:
      'Pagando hai chiesto espressamente che il servizio iniziasse subito, durante il periodo di recesso, e hai accettato di perdere il diritto di recesso una volta che il servizio è stato prestato completamente. Se recedi entro il periodo, ti rimborsiamo tutto.',
    legacyIncludes: {
      pro_3m_150: '1 sessione individuale con Laura e 3 mesi di strumenti',
      elite_3m_500: '3 sessioni individuali con Laura e 3 mesi di strumenti',
    },
    legacyStartRequested:
      "Pagando hai chiesto espressamente che il servizio iniziasse subito, durante il periodo di recesso, e hai accettato di perdere il diritto di recesso una volta che il servizio, o una sessione, è stato prestato completamente. Se recedi dopo una sessione, ti rimborsiamo l'importo meno 120 € per ogni sessione svolta.",
    renewal: (price) =>
      `Il piano Follow-up si rinnova ogni mese a ${price} finché non lo annulli. Puoi annullarlo quando vuoi nel tuo profilo: Piano e fatturazione → Gestisci abbonamento. Smette di rinnovarsi alla fine del mese già pagato.`,
    deadline: (date) => `Puoi recedere fino al ${date}.`,
    withdrawHow: (email) =>
      `Per recedere, premi «Recedi dal contratto qui» nel tuo profilo (Piano e fatturazione), scrivici a ${email} o inviaci il modulo tipo qui sotto.`,
    withdrawButton: 'Recedi dal contratto qui',
    withdrawalHeading: 'Diritto di recesso',
    terms: 'Condizioni complete',
    provider: 'Servizio prestato da',
    taxId: 'NIF',
  },
};

/** Follow-up's monthly price in minor units (`followup_monthly_1999`). */
const FOLLOWUP_MONTHLY_AMOUNT = 1_999;
/** Withdrawal period in natural days (TRLGDCU art. 104). */
const WITHDRAWAL_DAYS = 14;
const MADRID = 'Europe/Madrid';

export type PurchaseConfirmationEmailInput = Omit<PurchaseConfirmationArg, 'locale' | 'contractVersion'> & {
  locale: PurchaseConfirmationLocale;
  /**
   * Required key (the value may be undefined): every caller must pass the
   * purchase's contract on, or a tools-only buyer would get the old terms.
   */
  contractVersion: PurchaseConfirmationArg['contractVersion'];
  planCode: PurchaseConfirmationPlanCode;
  /** The account's name, read when the email is sent. */
  name?: string;
  appUrl: string;
};

/** `amountTotal` is in minor units, as Stripe sends it; without one there is no amount line. */
function formatAmount(amountTotal: number, currency: string | undefined, locale: PurchaseConfirmationLocale): string {
  const amount = amountTotal / 100;
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: (currency ?? 'eur').toUpperCase() }).format(
      amount,
    );
  } catch {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(amount);
  }
}

function withdrawalTerms(locale: PurchaseConfirmationLocale, legacy: boolean): string[] {
  return (legacy ? PURCHASE_WITHDRAWAL_TERMS_LEGACY : PURCHASE_WITHDRAWAL_TERMS)[locale]
    .replaceAll('{email}', DATA_CONTROLLER.contactEmail)
    .replaceAll('{name}', DATA_CONTROLLER.controllerName)
    .replaceAll('{taxId}', DATA_CONTROLLER.controllerTaxId)
    .replaceAll('{address}', DATA_CONTROLLER.controllerAddress)
    .split('\n\n');
}

/**
 * Last day to withdraw: the purchase day on the Madrid calendar plus 14
 * natural days. Counted on calendar dates, so a clock change in between
 * cannot move it by a day.
 */
function withdrawalDeadline(paidAt: number, locale: PurchaseConfirmationLocale): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: MADRID,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(paidAt);
  const part = (type: 'year' | 'month' | 'day') => Number(parts.find((p) => p.type === type)?.value);
  const deadline = Date.UTC(part('year'), part('month') - 1, part('day') + WITHDRAWAL_DAYS, 12);
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(deadline);
}

export function buildPurchaseConfirmationEmail(input: PurchaseConfirmationEmailInput): {
  subject: string;
  html: string;
  text: string;
} {
  const locale = toPurchaseConfirmationLocale(input.locale);
  const c = COPY[locale];
  const prefix = locale === 'es' ? '' : `/${locale}`;
  const baseUrl = input.appUrl.replace(/\/+$/, '');
  const termsUrl = `${baseUrl}${prefix}/terms`;
  const planUrl = `${baseUrl}${prefix}/profile/plan`;
  // No plan includes sessions any more (coaching ended 24/11/2026): every purchase points to the plan.
  const next = { text: c.nextPlan, button: c.planButton, url: planUrl };
  // No contract version: bought through the old checkout, whose plans included sessions. Its terms and
  // description stay as accepted; no booking link, since sessions are no longer given.
  const legacy = input.contractVersion === undefined;
  const includes =
    legacy && (input.planCode === 'pro_3m_150' || input.planCode === 'elite_3m_500')
      ? c.legacyIncludes[input.planCode]
      : c.includes[input.planCode];
  const plan = PURCHASE_PLAN_NAMES[locale][input.planCode];
  const order: [string, string][] = [
    [c.plan, `${plan} (${includes})`],
    ...(typeof input.amountTotal === 'number'
      ? [[c.amount, formatAmount(input.amountTotal, input.currency, locale)] as [string, string]]
      : []),
    [
      c.date,
      new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short', timeZone: MADRID }).format(input.paidAt),
    ],
  ];
  const contract = [
    ...(input.immediateStartRequested ? [legacy ? c.legacyStartRequested : c.startRequested] : []),
    ...(input.planCode === 'followup_monthly_1999'
      ? [c.renewal(formatAmount(FOLLOWUP_MONTHLY_AMOUNT, 'eur', locale))]
      : []),
    c.deadline(withdrawalDeadline(input.paidAt, locale)),
    c.withdrawHow(DATA_CONTROLLER.contactEmail),
  ];
  const terms = withdrawalTerms(locale, legacy);
  const provider = `${c.provider}: ${DATA_CONTROLLER.controllerName}, ${c.taxId} ${DATA_CONTROLLER.controllerTaxId}, ${DATA_CONTROLLER.controllerAddress}, ${DATA_CONTROLLER.contactEmail}`;
  const thanks = c.thanks(input.name);

  const text = [
    thanks,
    c.contractHeading,
    order.map(([label, value]) => `${label}: ${value}`).join('\n'),
    ...contract,
    `${c.withdrawButton}: ${planUrl}`,
    `${c.nextHeading}\n${next.text} ${next.url}`,
    c.withdrawalHeading,
    ...terms,
    `${c.terms}: ${termsUrl}`,
    provider,
  ].join('\n\n');

  // Line breaks inside a paragraph (the model form) stay as <br>.
  const paragraph = (value: string, style = 'margin:0 0 16px;font-size:15px;line-height:1.6;') =>
    `<p style="${style}">${escapeHtml(value).replaceAll('\n', '<br>')}</p>`;
  const heading = (value: string) =>
    `<h2 style="margin:24px 0 12px;font-size:18px;line-height:1.3;">${escapeHtml(value)}</h2>`;
  const orderRows = order
    .map(
      ([label, value]) =>
        `<tr><td style="padding:4px 12px 4px 0;font-size:14px;color:${EMAIL_COLORS.muted};vertical-align:top;">${escapeHtml(label)}</td><td style="padding:4px 0;font-size:14px;">${escapeHtml(value)}</td></tr>`,
    )
    .join('');

  // A complete document with no leading whitespace: filters score malformed HTML.
  const html = `<!doctype html>
      <html lang="${locale}">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>${escapeHtml(c.subject(plan))}</title>
          <meta name="color-scheme" content="light">
          <meta name="supported-color-schemes" content="light">
        </head>
        <body style="margin:0;padding:0;background:${EMAIL_COLORS.background};font-family:${EMAIL_FONTS.body};color:${EMAIL_COLORS.text};">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${EMAIL_COLORS.background};">
            <tr>
              <td align="center" style="padding:32px 16px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;">
                  <tr>
                    <td align="center" style="padding-bottom:24px;font-size:26px;font-weight:700;">TŌPTĒCH</td>
                  </tr>
                  <tr>
                    <td style="background:${EMAIL_COLORS.card};border:1px solid ${EMAIL_COLORS.border};border-radius:16px;padding:32px;">
                      <h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;">${escapeHtml(thanks)}</h1>
                      ${heading(c.contractHeading)}
                      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 16px;">${orderRows}</table>
                      ${contract.map((value) => paragraph(value, 'margin:0 0 12px;font-size:14px;line-height:1.6;')).join('\n')}
                      <p style="margin:0 0 8px;font-size:14px;line-height:1.6;"><a href="${escapeHtml(planUrl)}" style="color:${EMAIL_COLORS.accentText};">${escapeHtml(c.withdrawButton)}</a></p>
                      ${heading(c.nextHeading)}
                      ${paragraph(next.text)}
                      <table role="presentation" cellspacing="0" cellpadding="0">
                        <tr>
                          <td style="border-radius:8px;background:${EMAIL_COLORS.accent};">
                            <a href="${escapeHtml(next.url)}" style="display:inline-block;padding:13px 20px;color:${EMAIL_COLORS.accentForeground};text-decoration:none;font-size:15px;font-weight:700;">${escapeHtml(next.button)}</a>
                          </td>
                        </tr>
                      </table>
                      <p style="margin:8px 0 0;font-size:13px;line-height:1.6;color:${EMAIL_COLORS.muted};">${escapeHtml(next.url)}</p>
                      ${heading(c.withdrawalHeading)}
                      ${terms.map((value) => paragraph(value, 'margin:0 0 12px;font-size:14px;line-height:1.6;')).join('\n')}
                      <p style="margin:0;font-size:14px;line-height:1.6;">${escapeHtml(c.terms)}: <a href="${escapeHtml(termsUrl)}" style="color:${EMAIL_COLORS.accentText};">${escapeHtml(termsUrl)}</a></p>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="padding-top:20px;font-size:12px;line-height:1.5;color:${EMAIL_COLORS.muted};">${escapeHtml(provider)}</td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </body>
      </html>`;

  return { subject: c.subject(plan), html, text };
}
