import { localizedPath, resolveLocale, type Locale } from '../../src/i18n/locales';
import { emailButton, emailDocument, emailHeading, emailParagraph } from './email/document';
import { escapeHtml } from './html';

/** `sendNewsletter.ts` imports the sender from here. */
export { NEWSLETTER_FROM_EMAIL } from './email/env';

export type NewsletterLocale = Locale;

export function toNewsletterLocale(value: string | undefined | null): NewsletterLocale {
  return resolveLocale(value);
}

/** `/newsletter/confirm` for the default locale, `/en/newsletter/confirm` otherwise. */
export function newsletterConfirmPath(locale: NewsletterLocale, token: string): string {
  return `${localizedPath(locale, '/newsletter/confirm')}?token=${encodeURIComponent(token)}`;
}

type Copy = {
  subject: string;
  heading: string;
  body: string;
  button: string;
  expires: string;
  ignore: string;
};

const COPY: Record<NewsletterLocale, Copy> = {
  es: {
    subject: 'Confirma tu suscripción a Career Drop',
    heading: 'Un último paso',
    body: 'Alguien (esperamos que tú) ha pedido recibir Career Drop, la newsletter de TŌPTĒCH, en esta dirección. Confirma para empezar a recibirla.',
    button: 'Confirmar suscripción',
    expires: 'El enlace caduca en 48 horas.',
    ignore: 'Si no has sido tú, ignora este email: no recibirás nada más.',
  },
  en: {
    subject: 'Confirm your Career Drop subscription',
    heading: 'One last step',
    body: 'Someone (hopefully you) asked to receive Career Drop, the TŌPTĒCH newsletter, at this address. Confirm to start receiving it.',
    button: 'Confirm subscription',
    expires: 'The link expires in 48 hours.',
    ignore: 'If this was not you, ignore this email: you will not receive anything else.',
  },
  fr: {
    subject: 'Confirme ton abonnement à Career Drop',
    heading: 'Une dernière étape',
    body: "Quelqu'un (toi, on espère) a demandé à recevoir Career Drop, la newsletter de TŌPTĒCH, à cette adresse. Confirme pour commencer à la recevoir.",
    button: "Confirmer l'abonnement",
    expires: 'Le lien expire dans 48 heures.',
    ignore: "Si ce n'était pas toi, ignore cet email : tu ne recevras rien d'autre.",
  },
  it: {
    subject: 'Conferma la tua iscrizione a Career Drop',
    heading: 'Un ultimo passo',
    body: 'Qualcuno (speriamo tu) ha chiesto di ricevere Career Drop, la newsletter di TŌPTĒCH, a questo indirizzo. Conferma per iniziare a riceverla.',
    button: 'Conferma iscrizione',
    expires: 'Il link scade tra 48 ore.',
    ignore: 'Se non sei stato tu, ignora questa email: non riceverai altro.',
  },
};

export function buildNewsletterConfirmationEmail(input: { locale: NewsletterLocale; confirmUrl: string }): {
  subject: string;
  html: string;
  text: string;
} {
  const c = COPY[input.locale];
  return {
    subject: c.subject,
    text: [c.heading, c.body, `${c.button}: ${input.confirmUrl}`, c.expires, c.ignore].join('\n\n'),
    html: emailDocument({
      lang: input.locale,
      bodyHtml: [
        emailHeading(c.heading),
        emailParagraph(escapeHtml(c.body), { margin: '0 0 24px' }),
        emailButton(input.confirmUrl, c.button),
        emailParagraph(escapeHtml(c.expires), { margin: '24px 0 0', size: 13, muted: true }),
      ].join(''),
      footerHtml: escapeHtml(c.ignore),
    }),
  };
}
