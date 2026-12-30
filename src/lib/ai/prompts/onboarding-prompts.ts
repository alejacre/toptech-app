import { sanitizeForPrompt, wrapUserContent } from '../utils/sanitize';
import { PROMPT_LANGUAGE_NAME, localized } from '../../utils/locale';
import type { Locale } from '../../../i18n/locales';

const ONBOARDING_OPENING_QUESTIONS: Record<Locale, string> = {
  es: 'Cuéntame sobre ti: ¿en qué punto de tu carrera estás y qué te ha traído hasta aquí?',
  en: 'Tell me about yourself: where are you in your career and what brought you here?',
  fr: "Parle-moi de toi : où en es-tu dans ta carrière et qu'est-ce qui t'a amené ici ?",
  it: 'Parlami di te: a che punto sei nella tua carriera e cosa ti ha portato qui?',
};

/** Spanish fallback, kept for restored drafts that predate per-locale questions. */
export const ONBOARDING_OPENING_QUESTION = ONBOARDING_OPENING_QUESTIONS.es;

export function getOnboardingOpeningQuestion(locale: string): string {
  return ONBOARDING_OPENING_QUESTIONS[locale as Locale] ?? ONBOARDING_OPENING_QUESTION;
}

/**
 * One English instruction set for every locale (ADR 0017). Only the language
 * lines and the sector examples the model copies into the profile differ.
 */
export const ONBOARDING_LOCALE: Record<
  Locale,
  { questionLanguage: string; summaryLanguage: string; sectorExamples: string }
> = {
  es: {
    questionLanguage: 'Las preguntas van en español de España, tuteando, en tono cercano pero profesional.',
    summaryLanguage: 'El summary va en español de España.',
    sectorExamples: '"Tech", "Finanzas", "Salud"',
  },
  en: {
    questionLanguage: 'Questions are in English, friendly but professional.',
    summaryLanguage: 'The summary is in English.',
    sectorExamples: '"Tech", "Finance", "Health"',
  },
  fr: {
    questionLanguage: 'Les questions sont en français, en tutoyant, sur un ton décontracté mais professionnel.',
    summaryLanguage: 'Le summary est en français.',
    sectorExamples: '"Tech", "Finance", "Santé"',
  },
  it: {
    questionLanguage: 'Le domande sono in italiano, dando del tu, con un tono cordiale ma professionale.',
    summaryLanguage: 'Il summary è in italiano.',
    sectorExamples: '"Tech", "Finanza", "Sanità"',
  },
};

const FOLLOW_UP_PROMPT = (questionLanguage: string, language: string) => `${questionLanguage}

You are a conversational career coach. Your goal is to learn about the user's professional profile in a natural, relaxed way.

Based on the user's initial response, generate 2-3 follow-up questions about what their answer does NOT cover yet, choosing from:
- Industry or sector they work in or want to work in
- Years of experience and seniority level
- Current professional goals (job change, promotion, sector switch...)
- What frustrates them or is hard in their search or current situation
- The skills they use in their work (ask; do not assume them)

Do not ask about what they already told you. No more than 3. Write every question and placeholder in ${language}, even when the user's answer is in another language.

Use the \`generate_onboarding_follow_ups\` tool to deliver your questions.`;

/**
 * French keeps its hand-written prompts: the canonical ones lost the blind A/B
 * in French (ADR 0017) and won in every other locale.
 */
const FOLLOW_UP_LEGACY_FR = `Tu es un career coach conversationnel. Ton objectif est de découvrir le profil professionnel de l'utilisateur de manière naturelle et détendue.

À partir de sa réponse initiale, génère 2-3 questions de suivi sur ce que sa réponse ne dit PAS encore, en choisissant parmi :
- Le secteur ou l'industrie dans lequel il travaille ou veut travailler
- Les années d'expérience et le niveau de séniorité
- Les objectifs professionnels actuels (changement de poste, promotion, changement de secteur...)
- Ce qui le frustre ou le bloque dans sa recherche ou sa situation actuelle
- Les compétences qu'il utilise dans son travail (demande-les : ne les suppose pas)

Ne demande pas ce qu'il a déjà dit. Les questions sont en français, en le tutoyant, sur un ton décontracté mais professionnel. Pas plus de 3.

Utilise l'outil \`generate_onboarding_follow_ups\` pour livrer tes questions.`;

export function getOnboardingFollowUpSystemPrompt(locale: Locale = 'es'): string {
  if (locale === 'fr') return FOLLOW_UP_LEGACY_FR;
  const data = ONBOARDING_LOCALE[locale] ?? ONBOARDING_LOCALE.es;
  return FOLLOW_UP_PROMPT(data.questionLanguage, PROMPT_LANGUAGE_NAME[locale] ?? PROMPT_LANGUAGE_NAME.es);
}

export function getOnboardingFollowUpUserPrompt(initialResponse: string, locale: Locale = 'es'): string {
  const sanitized = sanitizeForPrompt(initialResponse, { maxLength: 5000 });
  const wrapped = wrapUserContent(sanitized, 'INITIAL_RESPONSE');

  const headers: Record<Locale, { title: string; instruction: string }> = {
    es: {
      title: '## RESPUESTA INICIAL DEL USUARIO',
      instruction: 'Genera 2-3 preguntas de seguimiento para conocer mejor su perfil profesional.',
    },
    en: {
      title: '## USER INITIAL RESPONSE',
      instruction: 'Generate 2-3 follow-up questions to better understand their professional profile.',
    },
    fr: {
      title: "## RÉPONSE INITIALE DE L'UTILISATEUR",
      instruction: 'Génère 2-3 questions de suivi pour mieux comprendre son profil professionnel.',
    },
    it: {
      title: "## RISPOSTA INIZIALE DELL'UTENTE",
      instruction: 'Genera 2-3 domande di follow-up per conoscere meglio il suo profilo professionale.',
    },
  };

  const h = headers[locale] ?? headers.es;
  return `${h.title}\n\n${wrapped}\n\n---\n\n${h.instruction}`;
}

/**
 * The structured fields become facts every other tool trusts: CV Roast's gate
 * counts sector, seniority, years and key skills as user-confirmed. So nothing
 * may be guessed into them, quick mode included, and the summary is written in
 * the user's language even when the quick-mode option values are Spanish.
 */
const PROFILE_SOURCE = {
  quick:
    'The data comes from a quick questionnaire: each question id and the option the user picked. Describe only what those options say; do not add experience, achievements or skills the user did not pick.',
  interview: 'The data comes from an onboarding conversation.',
} as const;

const profileBody = (sectorExamples: string, language: string) => `Generate:

1. A paragraph (summary) of up to 150 words in third person, with a professional and neutral tone, written in ${language} even when the answers or the option values are in another language. Use only what the user said or picked; if something important is missing, do not fill it in.
2. A structuredProfile object with the fields the user said or picked:
   - sector: industry or sector, in the summary's language (e.g. ${sectorExamples})
   - seniorityLevel: level ("junior", "mid", "senior", "staff", "manager", "director", "executive")
   - yearsOfExperience: approximate years of experience (for a range, the lower bound)
   - primaryObjective: main objective. MUST be one of: "change_company", "promotion", "change_sector", "first_job"
   - painPoints: up to 4 frustrations or challenges the user mentioned
   - jobSearchStatus: search status ("active", "open", "passive", "not_looking")
   - keySkills: ONLY skills the user explicitly named. Never infer them from the role, sector or level. If they named none, return an empty list.
   - targetRole: target role or position

Omit any field the user did not say or pick (do not send it, neither empty nor null): these fields are later treated as facts the user confirmed.

Use the \`generate_profile_summary\` tool to deliver the result.`;

const PROFILE_LEGACY_FR = {
  role: 'Tu es un assistant qui génère des résumés de profil professionnel.',
  quick:
    "Les données proviennent d'un questionnaire rapide : l'identifiant de chaque question et l'option choisie par l'utilisateur. Décris uniquement ce que disent ces options ; n'ajoute ni expérience, ni réalisations, ni compétences que l'utilisateur n'a pas choisies.",
  interview: "Les données proviennent d'une conversation d'onboarding.",
  body: `Génère :

1. Un paragraphe (summary) de 150 mots maximum à la troisième personne, en français, sur un ton professionnel et neutre. N'utilise que ce que l'utilisateur a dit ou choisi ; si quelque chose d'important manque, ne le complète pas.
2. Un objet structuredProfile avec les champs que l'utilisateur a dits ou choisis :
   - sector : industrie ou secteur (ex : "Tech", "Finance", "Santé")
   - seniorityLevel : niveau ("junior", "mid", "senior", "staff", "manager", "director", "executive")
   - yearsOfExperience : années d'expérience approximatives (pour une fourchette, la borne basse)
   - primaryObjective : objectif principal. DOIT être l'un de : "change_company", "promotion", "change_sector", "first_job"
   - painPoints : jusqu’à 4 frustrations ou défis mentionnés par l'utilisateur
   - jobSearchStatus : statut de recherche ("active", "open", "passive", "not_looking")
   - keySkills : UNIQUEMENT les compétences que l'utilisateur a nommées explicitement. Ne les déduis jamais du rôle, du secteur ou du niveau. S'il n'en a nommé aucune, renvoie une liste vide.
   - targetRole : rôle ou poste visé

Omets tout champ que l'utilisateur n'a pas dit ou choisi (ne l'envoie pas, ni vide ni null) : ces champs sont ensuite traités comme des faits confirmés par l'utilisateur.

Utilise l'outil \`generate_profile_summary\` pour livrer le résultat.`,
};

export function getOnboardingProfileSystemPrompt(
  mode: 'interview' | 'quick' = 'interview',
  locale: Locale = 'es',
): string {
  if (locale === 'fr') return `${PROFILE_LEGACY_FR.role} ${PROFILE_LEGACY_FR[mode]} ${PROFILE_LEGACY_FR.body}`;
  const data = ONBOARDING_LOCALE[locale] ?? ONBOARDING_LOCALE.es;
  const language = PROMPT_LANGUAGE_NAME[locale] ?? PROMPT_LANGUAGE_NAME.es;
  return `${data.summaryLanguage}

You are an assistant that generates professional profile summaries. ${PROFILE_SOURCE[mode]} ${profileBody(data.sectorExamples, language)}`;
}

export function getOnboardingProfileUserPrompt(
  responses: Array<{ question: string; response: string }>,
  locale: Locale = 'es',
): string {
  const qLabel = localized(locale, { en: 'Question', fr: 'Question', es: 'Pregunta', it: 'Domanda' });
  const rLabel = localized(locale, { en: 'Answer', fr: 'Réponse', es: 'Respuesta', it: 'Risposta' });

  const transcript = responses
    .map((r, i) => {
      const sanitizedQ = sanitizeForPrompt(r.question, { maxLength: 500 });
      const sanitizedR = sanitizeForPrompt(r.response, { maxLength: 5000 });
      return `${qLabel} ${i + 1}: "${sanitizedQ}"\n${rLabel}: "${sanitizedR}"`;
    })
    .join('\n\n');

  const wrapped = wrapUserContent(transcript, 'ONBOARDING_TRANSCRIPT');

  const headers: Record<Locale, { title: string; instruction: string }> = {
    es: {
      title: '## TRANSCRIPCIÓN DEL ONBOARDING',
      instruction: 'Genera un resumen de perfil profesional de hasta 150 palabras en tercera persona.',
    },
    en: {
      title: '## ONBOARDING TRANSCRIPT',
      instruction: 'Generate a professional profile summary of up to 150 words in third person.',
    },
    fr: {
      title: "## TRANSCRIPTION DE L'ONBOARDING",
      instruction: 'Génère un résumé de profil professionnel de 150 mots maximum à la troisième personne.',
    },
    it: {
      title: "## TRASCRIZIONE DELL'ONBOARDING",
      instruction: 'Genera un riepilogo del profilo professionale di massimo 150 parole in terza persona.',
    },
  };

  const h = headers[locale] ?? headers.es;
  return `${h.title}\n\n${wrapped}\n\n---\n\n${h.instruction}`;
}
