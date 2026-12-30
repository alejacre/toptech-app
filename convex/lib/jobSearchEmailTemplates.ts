/**
 * HTML and text for the job-search emails. Pure (no I/O) so previews render
 * outside Convex and tests can assert the unsubscribe link. Every user value
 * is escaped. Keep it free of `@/` aliases: Convex bundles it.
 */
import { EMAIL_COLORS, EMAIL_FONTS } from '../../src/emails/constants';
import { escapeHtml } from './html';
import type { GoalType } from './weeklyPlan';

export type EmailLocale = 'es' | 'en' | 'fr' | 'it';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const COPY = {
  es: {
    hi: (name: string) => (name ? `Hola, ${name}` : 'Hola'),
    unsubscribe: 'Darme de baja de estos recordatorios',
    footer: 'Recibes este email porque usas TOPTECH para tu búsqueda de empleo.',
    weeklySubject: (week: number) => `Tu plan de la semana ${week}`,
    weeklyIntro: (week: number) => `Empieza la semana ${week} de tu búsqueda. Este es tu plan:`,
    streak: (weeks: number) => `Racha: ${weeks} ${weeks === 1 ? 'semana' : 'semanas'} cumpliendo el plan.`,
    weeklyCta: 'Abrir mi búsqueda',
    firstWeeklyWhy:
      'Te llega este email porque usas TOPTECH para tu búsqueda: cada lunes te enviamos tu plan de la semana.',
    firstWeeklyOff: 'Desactivarlo con un clic',
    goals: {
      applications: (n: number) => `Enviar ${n} ${n === 1 ? 'candidatura' : 'candidaturas'}`,
      targetedApplications: (n: number) => `Enviar ${n} ${n === 1 ? 'candidatura' : 'candidaturas'} con CV adaptado`,
      interviewPrep: (n: number) => `Practicar ${n} ${n === 1 ? 'entrevista' : 'entrevistas'}`,
      networking: (n: number) => `Hacer ${n} ${n === 1 ? 'contacto' : 'contactos'} de networking`,
      saveOffers: (n: number) => `Guardar ${n} ${n === 1 ? 'oferta que encaje' : 'ofertas que encajen'}`,
      cvReview: () => 'Revisar tu CV con CV Roast',
    } satisfies Record<GoalType, (n: number) => string>,
    followSubject: (company: string) => `¿Has sabido algo de ${company}?`,
    followBody: (company: string, role: string, days: number) =>
      `Aplicaste a ${role} en ${company} hace ${days} días. Un mensaje breve al recruiter suele reactivar el proceso; si ya tienes noticias, actualiza el estado.`,
    followCta: 'Ver candidatura',
    interviewSubject: (company: string) => `Tu entrevista con ${company} es en 2 días`,
    interviewBody: (company: string, role: string, when: string) =>
      `Tienes la entrevista para ${role} en ${company} el ${when}. Practica ahora con una entrevista simulada para este puesto.`,
    interviewCta: 'Practicar entrevista',
    deadlineSubject: (action: string, company: string) => `Recuerda: ${action} (${company})`,
    deadlineBody: (action: string, company: string, role: string, when: string) =>
      `La fecha límite de «${action}» para ${role} en ${company} es el ${when}. Tenlo listo a tiempo o cambia la fecha en el tracker.`,
    deadlineCta: 'Ver candidatura',
    thankSubject: (contact: string) =>
      contact ? `Escribe hoy a ${contact} para dar las gracias` : 'Manda hoy tu mensaje de agradecimiento',
    thankBody: (company: string, role: string) =>
      `Ayer o hoy tuviste la entrevista para ${role} en ${company}. Un agradecimiento en las primeras 24 h te hace recordar. Puedes partir de esta plantilla:`,
    thankTemplate: (contact: string, company: string, role: string) =>
      `Hola${contact ? ` ${contact}` : ''}, gracias por tu tiempo en la entrevista para ${role}. Me quedé con ganas de aportar en ${company} y quedo a tu disposición para lo que necesites.`,
    thankCta: 'Abrir candidatura',
  },
  en: {
    hi: (name: string) => (name ? `Hi ${name}` : 'Hi'),
    unsubscribe: 'Unsubscribe from these reminders',
    footer: 'You get this email because you use TOPTECH for your job search.',
    weeklySubject: (week: number) => `Your plan for week ${week}`,
    weeklyIntro: (week: number) => `Week ${week} of your search starts today. Here is your plan:`,
    streak: (weeks: number) => `Streak: ${weeks} ${weeks === 1 ? 'week' : 'weeks'} meeting your plan.`,
    weeklyCta: 'Open my search',
    firstWeeklyWhy:
      "You're getting this because you use TOPTECH for your job search: every Monday we email you the week's plan.",
    firstWeeklyOff: 'Turn it off in one click',
    goals: {
      applications: (n: number) => `Send ${n} ${n === 1 ? 'application' : 'applications'}`,
      targetedApplications: (n: number) => `Send ${n} ${n === 1 ? 'application' : 'applications'} with a tailored CV`,
      interviewPrep: (n: number) => `Practise ${n} ${n === 1 ? 'interview' : 'interviews'}`,
      networking: (n: number) => `Make ${n} networking ${n === 1 ? 'contact' : 'contacts'}`,
      saveOffers: (n: number) => `Save ${n} ${n === 1 ? 'job that fits' : 'jobs that fit'}`,
      cvReview: () => 'Review your CV with CV Roast',
    } satisfies Record<GoalType, (n: number) => string>,
    followSubject: (company: string) => `Any news from ${company}?`,
    followBody: (company: string, role: string, days: number) =>
      `You applied for ${role} at ${company} ${days} days ago. A short note to the recruiter often gets things moving; if you have news, update the status.`,
    followCta: 'Open application',
    interviewSubject: (company: string) => `Your interview with ${company} is in 2 days`,
    interviewBody: (company: string, role: string, when: string) =>
      `Your interview for ${role} at ${company} is on ${when}. Practise now with a mock interview for this role.`,
    interviewCta: 'Practise interview',
    deadlineSubject: (action: string, company: string) => `Reminder: ${action} (${company})`,
    deadlineBody: (action: string, company: string, role: string, when: string) =>
      `The deadline for "${action}" for ${role} at ${company} is ${when}. Get it done in time or change the date in your tracker.`,
    deadlineCta: 'Open application',
    thankSubject: (contact: string) =>
      contact ? `Send ${contact} a thank-you note today` : 'Send your thank-you note today',
    thankBody: (company: string, role: string) =>
      `You had the interview for ${role} at ${company}. A thank-you note within 24 hours makes you memorable. Start from this template:`,
    thankTemplate: (contact: string, company: string, role: string) =>
      `Hi${contact ? ` ${contact}` : ''}, thank you for your time in the interview for ${role}. I left even keener to contribute at ${company}, and I am happy to share anything else you need.`,
    thankCta: 'Open application',
  },
  fr: {
    hi: (name: string) => (name ? `Bonjour ${name}` : 'Bonjour'),
    unsubscribe: 'Me désinscrire de ces rappels',
    footer: 'Tu reçois cet email parce que tu utilises TOPTECH pour ta recherche d’emploi.',
    weeklySubject: (week: number) => `Ton plan de la semaine ${week}`,
    weeklyIntro: (week: number) => `La semaine ${week} de ta recherche commence. Voici ton plan :`,
    streak: (weeks: number) => `Série : ${weeks} ${weeks === 1 ? 'semaine' : 'semaines'} à tenir ton plan.`,
    weeklyCta: 'Ouvrir ma recherche',
    firstWeeklyWhy:
      'Tu reçois cet email parce que tu utilises TOPTECH pour ta recherche : chaque lundi, nous t’envoyons ton plan de la semaine.',
    firstWeeklyOff: 'Le désactiver en un clic',
    goals: {
      applications: (n: number) => `Envoyer ${n} ${n === 1 ? 'candidature' : 'candidatures'}`,
      targetedApplications: (n: number) => `Envoyer ${n} ${n === 1 ? 'candidature' : 'candidatures'} avec CV adapté`,
      interviewPrep: (n: number) => `T’entraîner pour ${n} ${n === 1 ? 'entretien' : 'entretiens'}`,
      networking: (n: number) => `Prendre ${n} ${n === 1 ? 'contact' : 'contacts'} de networking`,
      saveOffers: (n: number) => `Enregistrer ${n} ${n === 1 ? 'offre adaptée' : 'offres adaptées'}`,
      cvReview: () => 'Faire relire ton CV par CV Roast',
    } satisfies Record<GoalType, (n: number) => string>,
    followSubject: (company: string) => `Des nouvelles de ${company} ?`,
    followBody: (company: string, role: string, days: number) =>
      `Tu as postulé pour ${role} chez ${company} il y a ${days} jours. Un court message au recruteur relance souvent le processus ; si tu as des nouvelles, mets à jour le statut.`,
    followCta: 'Voir la candidature',
    interviewSubject: (company: string) => `Ton entretien avec ${company} est dans 2 jours`,
    interviewBody: (company: string, role: string, when: string) =>
      `Ton entretien pour ${role} chez ${company} a lieu le ${when}. Entraîne-toi maintenant avec un entretien simulé pour ce poste.`,
    interviewCta: 'M’entraîner',
    deadlineSubject: (action: string, company: string) => `Rappel : ${action} (${company})`,
    deadlineBody: (action: string, company: string, role: string, when: string) =>
      `L’échéance de « ${action} » pour ${role} chez ${company} est le ${when}. Termine-le à temps ou change la date dans ton suivi.`,
    deadlineCta: 'Voir la candidature',
    thankSubject: (contact: string) =>
      contact ? `Remercie ${contact} aujourd’hui` : 'Envoie ton message de remerciement aujourd’hui',
    thankBody: (company: string, role: string) =>
      `Tu as passé l’entretien pour ${role} chez ${company}. Un remerciement dans les 24 h te rend mémorable. Pars de ce modèle :`,
    thankTemplate: (contact: string, company: string, role: string) =>
      `Bonjour${contact ? ` ${contact}` : ''}, merci pour ton temps lors de l’entretien pour ${role}. J’ai encore plus envie de contribuer chez ${company} et je reste disponible pour toute information.`,
    thankCta: 'Ouvrir la candidature',
  },
  it: {
    hi: (name: string) => (name ? `Ciao ${name}` : 'Ciao'),
    unsubscribe: 'Disiscrivimi da questi promemoria',
    footer: 'Ricevi questa email perché usi TOPTECH per la tua ricerca di lavoro.',
    weeklySubject: (week: number) => `Il tuo piano della settimana ${week}`,
    weeklyIntro: (week: number) => `Inizia la settimana ${week} della tua ricerca. Ecco il tuo piano:`,
    streak: (weeks: number) => `Serie: ${weeks} ${weeks === 1 ? 'settimana' : 'settimane'} con il piano rispettato.`,
    weeklyCta: 'Apri la mia ricerca',
    firstWeeklyWhy:
      'Ricevi questa email perché usi TOPTECH per la tua ricerca: ogni lunedì ti inviamo il piano della settimana.',
    firstWeeklyOff: 'Disattivalo con un clic',
    goals: {
      applications: (n: number) => `Inviare ${n} ${n === 1 ? 'candidatura' : 'candidature'}`,
      targetedApplications: (n: number) => `Inviare ${n} ${n === 1 ? 'candidatura' : 'candidature'} con CV adattato`,
      interviewPrep: (n: number) => `Esercitarti per ${n} ${n === 1 ? 'colloquio' : 'colloqui'}`,
      networking: (n: number) => `Fare ${n} ${n === 1 ? 'contatto' : 'contatti'} di networking`,
      saveOffers: (n: number) => `Salvare ${n} ${n === 1 ? 'offerta adatta' : 'offerte adatte'}`,
      cvReview: () => 'Far revisionare il CV da CV Roast',
    } satisfies Record<GoalType, (n: number) => string>,
    followSubject: (company: string) => `Novità da ${company}?`,
    followBody: (company: string, role: string, days: number) =>
      `Ti sei candidato per ${role} in ${company} ${days} giorni fa. Un breve messaggio al recruiter spesso riattiva il processo; se hai novità, aggiorna lo stato.`,
    followCta: 'Apri candidatura',
    interviewSubject: (company: string) => `Il tuo colloquio con ${company} è tra 2 giorni`,
    interviewBody: (company: string, role: string, when: string) =>
      `Il colloquio per ${role} in ${company} è il ${when}. Esercitati ora con un colloquio simulato per questo ruolo.`,
    interviewCta: 'Esercitati',
    deadlineSubject: (action: string, company: string) => `Promemoria: ${action} (${company})`,
    deadlineBody: (action: string, company: string, role: string, when: string) =>
      `La scadenza di «${action}» per ${role} in ${company} è il ${when}. Completalo in tempo o cambia la data nel tracker.`,
    deadlineCta: 'Apri candidatura',
    thankSubject: (contact: string) =>
      contact ? `Scrivi oggi a ${contact} per ringraziare` : 'Invia oggi il tuo messaggio di ringraziamento',
    thankBody: (company: string, role: string) =>
      `Hai fatto il colloquio per ${role} in ${company}. Un ringraziamento entro 24 ore ti rende memorabile. Parti da questo modello:`,
    thankTemplate: (contact: string, company: string, role: string) =>
      `Ciao${contact ? ` ${contact}` : ''}, grazie per il tempo dedicato al colloquio per ${role}. Ho ancora più voglia di contribuire in ${company} e resto a disposizione per qualsiasi informazione.`,
    thankCta: 'Apri candidatura',
  },
} as const;

export function emailLocale(value: string | undefined | null): EmailLocale {
  return value === 'en' || value === 'fr' || value === 'it' ? value : 'es';
}

function localePath(locale: EmailLocale, path: string): string {
  return locale === 'es' ? path : `/${locale}${path}`;
}

function button(href: string, label: string): string {
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin: 24px 0 0 0;"><tr><td style="background-color: ${EMAIL_COLORS.accent}; border-radius: 8px;"><a href="${escapeHtml(href)}" style="display: inline-block; padding: 14px 24px; font-size: 16px; font-weight: 700; font-family: ${EMAIL_FONTS.body}; color: ${EMAIL_COLORS.accentForeground}; text-decoration: none;">${escapeHtml(label)}</a></td></tr></table>`;
}

/** `unsubscribeUrl: null` is for internal notifications, which have no list to leave. */
function layout(locale: EmailLocale, title: string, bodyHtml: string, unsubscribeUrl: string | null): string {
  const copy = COPY[locale];
  const footer =
    unsubscribeUrl === null
      ? 'Notificación interna de TOPTECH.'
      : `${escapeHtml(copy.footer)}<br>
          <a href="${escapeHtml(unsubscribeUrl)}" style="color: ${EMAIL_COLORS.accentText}; text-decoration: underline;">${escapeHtml(copy.unsubscribe)}</a>`;
  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(title)}</title>
</head>
<body style="background-color: ${EMAIL_COLORS.background}; margin: 0; padding: 0; font-family: ${EMAIL_FONTS.body}; color: ${EMAIL_COLORS.text};">
  <table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="background-color: ${EMAIL_COLORS.background};">
    <tr><td align="center" style="padding: 32px 16px;">
      <table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="max-width: 560px;">
        <tr><td style="padding-bottom: 20px; font-size: 20px; font-weight: 700;">TŌPTĒCH</td></tr>
        <tr><td style="background-color: ${EMAIL_COLORS.card}; border: 1px solid ${EMAIL_COLORS.border}; border-radius: 12px; padding: 28px;">
          ${bodyHtml}
        </td></tr>
        <tr><td style="padding: 20px 4px 0 4px; font-size: 12px; line-height: 1.6; color: ${EMAIL_COLORS.muted};">
          ${footer}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function heading(text: string): string {
  return `<p style="margin: 0 0 12px 0; font-size: 22px; font-weight: 700; line-height: 1.3;">${escapeHtml(text)}</p>`;
}

export function paragraph(text: string, muted = false): string {
  return `<p style="margin: 0 0 12px 0; font-size: 15px; line-height: 1.6; color: ${muted ? EMAIL_COLORS.muted : EMAIL_COLORS.text};">${escapeHtml(text)}</p>`;
}

export interface WeeklyPlanEmailInput {
  locale: EmailLocale;
  name: string;
  week: number;
  goals: { type: GoalType; target: number }[];
  streak: number;
  appUrl: string;
  unsubscribeUrl: string;
  /** The first weekly plan this account gets: it opens with why it arrives and the one-click off. */
  first?: boolean;
}

/** Why the email arrives and a link to turn it off, above everything else (first weekly plan only). */
function whyNotice(text: string, linkLabel: string, unsubscribeUrl: string): string {
  return `<p style="margin: 0 0 16px 0; font-size: 13px; line-height: 1.5; color: ${EMAIL_COLORS.muted};">${escapeHtml(text)} <a href="${escapeHtml(unsubscribeUrl)}" style="color: ${EMAIL_COLORS.accentText}; text-decoration: underline;">${escapeHtml(linkLabel)}</a></p>`;
}

export function renderWeeklyPlanEmail(input: WeeklyPlanEmailInput): RenderedEmail {
  const copy = COPY[input.locale];
  const subject = copy.weeklySubject(input.week);
  const items = input.goals.map((goal) => copy.goals[goal.type](goal.target));
  const list = `<ul style="margin: 4px 0 12px 0; padding-left: 20px; font-size: 15px; line-height: 1.6;">${items
    .map((item) => `<li style="margin: 0 0 8px 0;">${escapeHtml(item)}</li>`)
    .join('')}</ul>`;
  const url = `${input.appUrl}${localePath(input.locale, '/job-search')}`;
  const body =
    (input.first ? whyNotice(copy.firstWeeklyWhy, copy.firstWeeklyOff, input.unsubscribeUrl) : '') +
    heading(copy.hi(input.name)) +
    paragraph(copy.weeklyIntro(input.week)) +
    list +
    (input.streak > 0 ? paragraph(copy.streak(input.streak), true) : '') +
    button(url, copy.weeklyCta);
  const text = [
    ...(input.first ? [`${copy.firstWeeklyWhy} ${copy.firstWeeklyOff}: ${input.unsubscribeUrl}`, ''] : []),
    copy.hi(input.name),
    copy.weeklyIntro(input.week),
    ...items.map((i) => `- ${i}`),
    url,
    '',
    `${copy.unsubscribe}: ${input.unsubscribeUrl}`,
  ].join('\n');
  return { subject, html: layout(input.locale, subject, body, input.unsubscribeUrl), text };
}

export interface FollowUpEmailInput {
  locale: EmailLocale;
  name: string;
  company: string;
  role: string;
  days: number;
  jobId: string;
  appUrl: string;
  unsubscribeUrl: string;
}

export function renderFollowUpEmail(input: FollowUpEmailInput): RenderedEmail {
  const copy = COPY[input.locale];
  const subject = copy.followSubject(input.company);
  const url = `${input.appUrl}${localePath(input.locale, `/applications?job=${encodeURIComponent(input.jobId)}`)}`;
  const bodyText = copy.followBody(input.company, input.role, input.days);
  const body = heading(copy.hi(input.name)) + paragraph(bodyText) + button(url, copy.followCta);
  const text = [copy.hi(input.name), bodyText, url, '', `${copy.unsubscribe}: ${input.unsubscribeUrl}`].join('\n');
  return { subject, html: layout(input.locale, subject, body, input.unsubscribeUrl), text };
}

export interface InterviewReminderEmailInput {
  locale: EmailLocale;
  name: string;
  company: string;
  role: string;
  interviewAt: number;
  jobId: string;
  appUrl: string;
  unsubscribeUrl: string;
}

const DATE_LOCALES: Record<EmailLocale, string> = { es: 'es-ES', en: 'en-GB', fr: 'fr-FR', it: 'it-IT' };

export function formatInterviewDate(locale: EmailLocale, ts: number): string {
  return new Intl.DateTimeFormat(DATE_LOCALES[locale], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Madrid',
  }).format(new Date(ts));
}

export function renderInterviewReminderEmail(input: InterviewReminderEmailInput): RenderedEmail {
  const copy = COPY[input.locale];
  const subject = copy.interviewSubject(input.company);
  const url = `${input.appUrl}${localePath(input.locale, `/mock-interview?jobId=${encodeURIComponent(input.jobId)}`)}`;
  const bodyText = copy.interviewBody(input.company, input.role, formatInterviewDate(input.locale, input.interviewAt));
  const body = heading(copy.hi(input.name)) + paragraph(bodyText) + button(url, copy.interviewCta);
  const text = [copy.hi(input.name), bodyText, url, '', `${copy.unsubscribe}: ${input.unsubscribeUrl}`].join('\n');
  return { subject, html: layout(input.locale, subject, body, input.unsubscribeUrl), text };
}

export interface DeadlineEmailInput {
  locale: EmailLocale;
  name: string;
  company: string;
  role: string;
  action: string;
  dueAt: number;
  jobId: string;
  appUrl: string;
  unsubscribeUrl: string;
}

function formatDay(locale: EmailLocale, ts: number): string {
  return new Intl.DateTimeFormat(DATE_LOCALES[locale], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'Europe/Madrid',
  }).format(new Date(ts));
}

/** A next action is due within 36 h. */
export function renderDeadlineEmail(input: DeadlineEmailInput): RenderedEmail {
  const copy = COPY[input.locale];
  const action = input.action || copy.deadlineCta;
  const subject = copy.deadlineSubject(action, input.company);
  const url = `${input.appUrl}${localePath(input.locale, `/applications?job=${encodeURIComponent(input.jobId)}`)}`;
  const bodyText = copy.deadlineBody(action, input.company, input.role, formatDay(input.locale, input.dueAt));
  const body = heading(copy.hi(input.name)) + paragraph(bodyText) + button(url, copy.deadlineCta);
  const text = [copy.hi(input.name), bodyText, url, '', `${copy.unsubscribe}: ${input.unsubscribeUrl}`].join('\n');
  return { subject, html: layout(input.locale, subject, body, input.unsubscribeUrl), text };
}

export interface ThankYouEmailInput {
  locale: EmailLocale;
  name: string;
  company: string;
  role: string;
  contactName: string;
  jobId: string;
  appUrl: string;
  unsubscribeUrl: string;
}

/** The day after an interview: send a thank-you note, with a template. */
export function renderThankYouEmail(input: ThankYouEmailInput): RenderedEmail {
  const copy = COPY[input.locale];
  const subject = copy.thankSubject(input.contactName);
  const url = `${input.appUrl}${localePath(input.locale, `/applications?job=${encodeURIComponent(input.jobId)}`)}`;
  const bodyText = copy.thankBody(input.company, input.role);
  const template = copy.thankTemplate(input.contactName, input.company, input.role);
  const body =
    heading(copy.hi(input.name)) + paragraph(bodyText) + paragraph(template, true) + button(url, copy.thankCta);
  const text = [
    copy.hi(input.name),
    bodyText,
    '',
    template,
    '',
    url,
    '',
    `${copy.unsubscribe}: ${input.unsubscribeUrl}`,
  ].join('\n');
  return { subject, html: layout(input.locale, subject, body, input.unsubscribeUrl), text };
}
