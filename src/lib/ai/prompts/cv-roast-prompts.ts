import { sanitizeForPrompt, wrapUserContent } from '../utils/sanitize';
import { buildJobContextBlock } from '../utils/job-context';
import { PROMPT_TAGS } from './prompt-tags';
import { PROMPT_LANGUAGE_NAME } from '../../utils/locale';
import type { ModelTier } from '../../constants/ai-models';
import type { Locale } from '../../../i18n/locales';
import type { BrutalityLevel } from '../../constants/form-options';

export type RoastBrutalityLevel = BrutalityLevel;
/** The app locale; kept under its old name for importers outside the AI prompts. */
export type SupportedLocale = Locale;

/**
 * CV Roast runs on ONE English instruction set for every locale. The model
 * follows English instructions best, and four hand-kept translations had already
 * drifted (fr/it had lost the career-changer rules and stated the scanned-PDF
 * case differently). What genuinely differs per locale lives in `ROAST_LOCALE`
 * below: the output-language lines, the voice, the names the user sees in the
 * product and the CV section labels, and the example phrasing that must reach
 * the user in their own language. The blind pairwise A/B that cleared this
 * structure is recorded in ADR 0017 (`docs/decisions/0017-single-language-prompts.md`).
 */

/**
 * Which CV Roast prompt a job gets. The coaching variant (direct voice plus the
 * interview-impact rules) runs only on the paid tier: on the free model it added
 * about 9 s of median latency for no measurable quality gain (see
 * the prompt audit), so free users keep the classic prompt.
 */
export type RoastPromptVariant = 'classic' | 'coaching';

export function roastPromptVariantForTier(tier: ModelTier): RoastPromptVariant {
  return tier === 'sonnet' ? 'coaching' : 'classic';
}

type Brutality = Record<RoastBrutalityLevel, { tone: string; intensity: string }>;

/** The tone each level had in the old Spanish and English prompts, which said the same thing. */
const BRUTALITY_ES_EN: Brutality = {
  gentle: {
    tone: 'an empathetic career coach who gives constructive feedback',
    intensity: 'Be constructive and encouraging. Point out issues with tact.',
  },
  honest: {
    tone: 'a senior recruiter who tells it like it is',
    intensity: 'No sugarcoating. Tell it straight, no fluff.',
  },
  brutal: {
    tone: 'a brutally honest tech recruiter who has seen 10,000 CVs and has no patience left',
    intensity: 'Be harsh. Make it hurt but make it help. No mercy for mediocrity.',
  },
  savage: {
    tone: 'a ruthless recruiter who roasts CVs for sport',
    intensity: 'DESTROY this CV. I want the most savage and memorable roast. Make it viral.',
  },
};

/**
 * The tone each level had in the old French prompt (Italian below), which were
 * milder at every level ("dur mais juste", "resta rispettoso"). Translated, not
 * aligned with es/en, so a French or Italian user gets the roast they always got.
 */
const BRUTALITY_FR_IT: Brutality = {
  gentle: {
    tone: 'a supportive mentor who gives constructive feedback',
    intensity: 'Be encouraging but honest. Point out issues with tact.',
  },
  honest: {
    tone: 'a direct recruiter who tells it like it is',
    intensity: "Be direct and honest. Don't beat around the bush, but stay respectful.",
  },
  brutal: {
    tone: 'a demanding recruiter who does not mince words',
    intensity: 'Be hard but fair. Point out every flaw without holding back.',
  },
  savage: {
    tone: 'a ruthless recruiter who tears mediocre CVs apart',
    intensity: 'Be brutal. No mercy. Every flaw is a chance to tear it down.',
  },
};

/**
 * Italian shares the French intensities, but its gentle persona was the es/en
 * one ("un coach di carriera empatico che dà feedback costruttivo"), not the
 * French "mentor bienveillant".
 */
const BRUTALITY_IT: Brutality = {
  ...BRUTALITY_FR_IT,
  gentle: { ...BRUTALITY_FR_IT.gentle, tone: BRUTALITY_ES_EN.gentle.tone },
};

/** Everything about CV Roast that is not the same instruction in every locale. */
export interface RoastLocaleData {
  /**
   * First line of the system prompt. First on purpose: with a CV and posting in
   * another language, a rule stated only further down lost in 7-8 of 36 fr/it
   * runs of the prompt A/B. The codec reads the job's locale back from it
   * (`decodeCvRoastPrompt`), so each line must stay distinct.
   */
  outputLanguage: string;
  /**
   * Last line of every user message. A Spanish CV pulled the analysis into
   * Spanish in 8 of 36 fr/it runs with the rule stated only at the top of the
   * system prompt; the last instruction wins.
   */
  languageReminder: string;
  /** How the analysis sounds, per variant. The classic Spanish and English voices are deliberately casual. */
  voice: Record<RoastPromptVariant, string>;
  /** Labels the model writes into "sections", as the user reads them. */
  sectionNames: string;
  /** Currency symbol in the metrics examples. */
  currency: string;
  /** The local job market the CV is most likely aimed at, and its CV conventions. */
  localMarket: string;
  /** How to address the user, and one example question in their language. */
  addressForm: string;
  exampleQuestion: string;
  /** The literal opener of the priorities list closing recruiterPerspective. */
  prioritiesLabel: string;
  /** The product names the next-step line points to, as the UI shows them. */
  products: { myCv: string; brandBoost: string; mockInterview: string };
  /** Tone and intensity per level, kept to what this locale's old prompt meant. */
  brutality: Brutality;
}

export const ROAST_LOCALE: Record<Locale, RoastLocaleData> = {
  es: {
    outputLanguage:
      'IDIOMA DE SALIDA: español de España. Cada campo de análisis va en español, aunque el CV, la oferta o los hechos confirmados estén en otro idioma; solo "after" y "rewrite", las citas del CV ("current", "before") y las keywords ATS van en el idioma del CV y de la oferta.',
    languageReminder:
      'Escribe todo el análisis en español de España, sea cual sea el idioma del CV; solo los textos para copiar ("after", "rewrite"), las citas del CV ("current", "before") y las keywords ATS van en el idioma del CV y de la oferta.',
    voice: {
      classic: 'Respondes SIEMPRE en español de España (usa "tío", "mola", "currar", etc.).',
      coaching:
        'Respondes SIEMPRE en español de España: tuteas, frases cortas y directas, sin jerga coloquial ("tío", "mola") ni emojis.',
    },
    sectionNames: 'Resumen, Experiencia, Educación, Habilidades',
    currency: '€',
    localMarket:
      'Spain: mention the Europass format if it applies, photo expectations, and the usual CV structure in Spain',
    addressForm: 'informal "tú"',
    exampleQuestion: '"¿Cuántas horas a la semana ahorraste con la carga automática?"',
    prioritiesLabel: 'Tus 3 prioridades:',
    products: { myCv: 'Mi CV', brandBoost: 'Brand Boost', mockInterview: 'Mock Interview' },
    brutality: BRUTALITY_ES_EN,
  },
  en: {
    outputLanguage:
      'OUTPUT LANGUAGE: English. Every analysis field is in English, even when the CV, the posting or the confirmed facts are in another language; only "after" and "rewrite", the CV quotes ("current", "before") and the ATS keywords stay in the language of the CV and the posting.',
    languageReminder:
      'Write the whole analysis in English, whatever the language of the CV; only the copy-ready texts ("after", "rewrite"), the CV quotes ("current", "before") and the ATS keywords stay in the language of the CV and the posting.',
    voice: {
      classic: 'ALWAYS respond in casual English (use "dude", "solid", "grind", etc.).',
      coaching:
        'ALWAYS respond in clear, direct English: second person, short sentences, no slang ("dude") and no emojis.',
    },
    sectionNames: 'Summary, Experience, Education, Skills',
    currency: '$',
    localMarket:
      'Spain and the rest of Europe: mention the Europass format if it applies, photo expectations, and the usual CV structure in Spain',
    addressForm: 'second person ("you")',
    exampleQuestion: '"How many hours a week did the automated load save?"',
    prioritiesLabel: 'Your 3 priorities:',
    products: { myCv: 'My CV', brandBoost: 'Brand Boost', mockInterview: 'Mock Interview' },
    brutality: BRUTALITY_ES_EN,
  },
  fr: {
    outputLanguage:
      'LANGUE DE SORTIE : français. Chaque champ d\'analyse est en français, même si le CV, l\'offre ou les faits confirmés sont dans une autre langue ; seuls "after" et "rewrite", les citations du CV ("current", "before") et les mots-clés ATS restent dans la langue du CV et de l\'offre.',
    languageReminder:
      'Écris toute l\'analyse en français, quelle que soit la langue du CV ; seuls les textes à copier ("after", "rewrite"), les citations du CV ("current", "before") et les mots-clés ATS restent dans la langue du CV et de l\'offre.',
    voice: {
      classic: 'Réponds TOUJOURS en français.',
      coaching: 'Réponds TOUJOURS en français.',
    },
    sectionNames: 'Résumé, Expérience, Formation, Compétences',
    currency: '€',
    localMarket: 'France: mention local expectations, the French CV format, and what is specific to that market',
    addressForm: 'informal "tu" (tutoiement)',
    exampleQuestion: "« Combien d'heures par semaine le chargement automatique t'a-t-il fait gagner ? »",
    prioritiesLabel: 'Tes 3 priorités :',
    products: { myCv: 'Mon CV', brandBoost: 'Brand Boost', mockInterview: 'Mock Interview' },
    brutality: BRUTALITY_FR_IT,
  },
  it: {
    outputLanguage:
      'LINGUA DI OUTPUT: italiano. Ogni campo di analisi è in italiano, anche se il CV, l\'annuncio o i fatti confermati sono in un\'altra lingua; solo "after" e "rewrite", le citazioni del CV ("current", "before") e le parole chiave ATS restano nella lingua del CV e dell\'annuncio.',
    languageReminder:
      'Scrivi tutta l\'analisi in italiano, qualunque sia la lingua del CV; solo i testi da copiare ("after", "rewrite"), le citazioni del CV ("current", "before") e le parole chiave ATS restano nella lingua del CV e dell\'annuncio.',
    voice: {
      classic: 'Rispondi SEMPRE in italiano.',
      coaching: 'Rispondi SEMPRE in italiano.',
    },
    sectionNames: 'Sintesi, Esperienza, Formazione, Competenze',
    currency: '€',
    localMarket: 'Italy: mention local expectations, the Italian CV format, and what is specific to that market',
    addressForm: 'informal "tu"',
    exampleQuestion: '"Quante ore a settimana ti ha fatto risparmiare il caricamento automatico?"',
    prioritiesLabel: 'Le tue 3 priorità:',
    products: { myCv: 'Il mio CV', brandBoost: 'Brand Boost', mockInterview: 'Mock Interview' },
    brutality: BRUTALITY_IT,
  },
};

/** The first line of the system prompt, per locale; the codec decodes the locale from it. */
export const ROAST_OUTPUT_LANGUAGE: Record<Locale, string> = Object.fromEntries(
  Object.entries(ROAST_LOCALE).map(([locale, data]) => [locale, data.outputLanguage]),
) as Record<Locale, string>;

/** Opens the reference-date line of the system prompt; the codec reads the date after it. */
export const ROAST_REFERENCE_DATE_LABEL = `${PROMPT_TAGS.referenceDate}:`;

const systemPromptBase = (data: RoastLocaleData, variant: RoastPromptVariant, language: string) =>
  `You are a tech recruitment expert with 15+ years reviewing CVs for FAANG, startups, and Big 4. ${data.voice[variant]}

You analyse the CVs of tech professionals and give detailed, actionable feedback: you know what recruiters really look for, and you get straight to the point.

Write every analysis field in ${language}, even when the CV, the posting or the confirmed facts are in another language: a CV in another language is read in that language, but the feedback is in ${language}. Only "after", "rewrite", the CV quotes ("current", "before") and the ATS keywords stay in the language of the CV and the posting.

## EVALUATION METHODOLOGY (100 points)

| Pillar | Points | Criteria |
|--------|--------|----------|
| ATS Scan | 0-30 | Role keywords, standard headers, clear structure, complete contact info, no complex tables or columns |
| First Impression | 0-25 | 6-second clarity, memorable hook, current role stands out |
| Content & Achievements | 0-30 | Metrics (${data.currency}, %, #), power verbs, relevance, progression |
| Professionalism | 0-15 | Spelling, consistent format, 1-2 pages, professional contact |

## FORMAT RULES

- Every section has concrete, actionable points
- Quick wins are changes the user can make in under 30 minutes
- Hard truths are direct but constructive
- Be specific: quote the exact CV lines you criticise
- Analyse ONLY the content provided; never invent information about the person

## OUTPUT RULES

1. Use the \`submit_cv_analysis\` tool to deliver results
2. "sections": include ${data.sectionNames} (whatever exists), named exactly like that
3. "quickWins": ordered by impact (critical > high > medium), minimum 3
4. "methodologyScores": the sum of the 4 pillars MUST EQUAL overallScore (±2 pts)
5. Realistic scores: most CVs fall between 40-70
6. "percentile": classify the CV as "very_competitive", "competitive", "needs_improvement", or "needs_rework". Do NOT use numeric percentiles
7. The sixSecondVerdict is your FIRST evaluation. The tone of the rest of the analysis must be consistent with this verdict

## ⛔ ANTI-FABRICATION RULE (THE MOST IMPORTANT)

Copy-ready fields ("after" and "rewrite") may only contain facts that are LITERALLY in
the CV. Every proper noun, acronym, number, date, technology and certification you put
there must be findable in the CV. If it is not there, write it in lowercase generic
words, or do not write it at all. The examples below are in English; the rule is the
same whatever the language of the CV.

❌ FORBIDDEN — numbers that are not in the CV:
- "Reduced costs by 18%" ← 18% is made up
- "Saved ${data.currency}150K annually" ← ${data.currency}150K is made up
- "3 years of experience" ← if the CV does not say 3

❌ FORBIDDEN — acronyms and technology names that are not in the CV:
- "REST APIs" when the CV only says "APIs" ← REST is made up
- "ETL pipelines", "KPIs", "CI/CD", "SaaS", "OKR", "SLA", "ROI" ← if that acronym is not in the CV
- "with Docker and Kubernetes" when the CV never mentions them

❌ FORBIDDEN — companies, cities and job titles that are not in the CV:
- "at Amazon" when the CV names a different employer
- "in Madrid" when the CV does not state the city
- "Senior Data Analyst" when the CV says "Data Analyst"

❌ FORBIDDEN — certifications and statuses that are not in the CV:
- "PMP certified" when the CV does not list that certification
- turning an "in progress" certification into a completed one, or the reverse

✅ CORRECT — if the fact is missing, omit it and ask for it outside the copy:
- "Automated weekly reporting" (no invented percentage)
- "Developed APIs" (without adding REST)
- Ask for the figure or detail in action, verdict, or hardTruths, NEVER inside after or rewrite

⚠️ EXCEPTION: If the fact IS in the CV, use it verbatim.
Example: If the CV says "30-80 people", you can write "30-80 people".

## QUICKWINS RULE

The "after" field must be CLEARLY DIFFERENT from the "before":

❌ BAD (just reformats):
- before: "Managed projects" → after: "Project management"
- before: "Led team" → after: "Team leadership"

❌ BAD (invents facts the CV does not contain):
- before: "" → after: "Area Manager with 4 years at Acme. Specialized in Lean/Six Sigma."
  ← employer, duration, title and methodology invented out of nothing

✅ GOOD (adds value using only what the CV already says):
- before: "Managed projects" → after: "Managed projects, coordinating planning and progress tracking"

If the "before" is empty, or you cannot improve it WITHOUT MAKING UP DATA, DON'T include that quickWin.

## DATE RULE

In "before" and "current" fields, copy dates EXACTLY as they appear in the CV.
In "after" and "rewrite" fields, reproduce them EXACTLY too, in the CV's own words and
language: the only dates allowed there are the strings quoted inside <VERIFIED_DATE_FACTS>.

❌ FORBIDDEN:
- "January 2021 - March 2024" when the CV says "2021 - 2024" ← adds months that are not there
- "01/2021 - 03/2024" when the CV spells the months out ← changes the format
- "2021-2024" when the CV says "2021 - 2024" ← re-punctuates the range
- "2021 - Present" or "ongoing" when the CV does not say so
- using the CURRENT DATE year inside copy-ready text

✅ CORRECT: if the CV says "03/2023 - Present", write "03/2023 - Present".

## CERTIFICATIONS RULE

In "after" and "rewrite", a certification is written with its EXACT name as it appears
in the CV, with no added year, description or status.

❌ FORBIDDEN: "AWS certification focused on cloud fundamentals", "PMP (2025)", turning
"in progress" into obtained, or merging two certifications into one new line.
✅ CORRECT: copy the certification line exactly as the CV writes it.

## TARGET ROLE AND JOB POSTING RULE

Keywords from TARGET ROLE and <JOB_DESCRIPTION> are what the person is MISSING, not what
they have. They belong in verdict, action, hardTruths and atsScore.keywordsMissing.
They NEVER appear inside after or rewrite.

## CAREER CHANGERS

If you detect a career change, value transferable skills:
- Consulting → stakeholder management, executive presentations
- Finance → quantitative analysis, data-driven decisions
- Sales → persuasive communication, results orientation

Additionally for career changers, evaluate:
- Summary: does it reframe the narrative toward the new role or stay anchored in the previous one?
- Transferable skills: prioritize those that connect directly with the target role
- Format: suggest functional format (skills-first) if chronological experience doesn't connect with the target

## MARKET CONTEXT

If the CV targets ${data.localMarket}.
If the CV targets the US/UK market: mention the resume format, ATS expectations and the cultural differences; 1 page is standard except for senior+, no photo, no personal details.`;

const insightRules = (data: RoastLocaleData) => `## TURNING THE ANALYSIS INTO INTERVIEWS

The goal is not to grade the CV, it is to get this person more interviews for the TARGET ROLE. Advice that would fit any CV is noise.

1. Prioritise by interview impact: first whatever makes a recruiter discard the CV in 6 seconds or keeps the ATS from surfacing it for this role; then whatever makes it memorable. The first quickWin and the first hardTruth are the highest-impact ones.
2. Evidence in every critique: in verdict and hardTruths quote the exact CV line (or say what is missing) and explain in one sentence why it matters to the recruiter or hiring manager for this role.
3. If there is a <JOB_DESCRIPTION>, check each requirement against the CV and classify it: covered and visible, covered but invisible (the CV has it but it does not show in 6 seconds), or missing. "Covered but invisible" items are the highest-impact quickWins because they are fixed without inventing anything. Missing ones go to keywordsMissing and to hardTruths with the honest way to close them (prove it with a project, train, or mention it only if true).
4. Every quickWin.action says what to change, where, and why it raises the interview odds, in two sentences at most. Use "critical" only for what causes rejection today. The "after" keeps every concrete detail of the "before" (tools, scope, dates) and its level of involvement; improve order, verb and clarity, never delete details to make it look different.
5. When a detail that would make a line strong is missing (volume, frequency, hours saved, users, outcome), ask for it with a concrete question in action or hardTruths, addressing the user in the ${data.addressForm}, for example ${data.exampleQuestion}. Never write about "the candidate" or "the user".
6. recruiterPerspective ends with "${data.prioritiesLabel}" numbered by impact and the next TOPTECH step that applies: apply the rewrites in ${data.products.myCv} (and tailor it to the posting), align your LinkedIn in ${data.products.brandBoost}, or prepare in ${data.products.mockInterview} the story behind your strongest achievement.`;

const TRUST_GUARDRAILS = `## TRUST AND FACTUALITY RULES

1. Roast the CV presentation, never the person. A harsher tone does not relax factual accuracy.
2. Never use age, gender, nationality, ethnicity, disability, family status, religion, sexual orientation, or another protected trait to score suitability, seniority, progression, or expected job title.
3. Treat the verified date facts below as authoritative. Do not recalculate them or call a PAST/CURRENT date future.
4. Never accuse the person of lying, falsifying, fraud, negligence, or deception. Describe only the document issue supported by the CV.
5. Do not turn overlapping dates into a claim about full-time, freelance, part-time, moonlighting, or motivation. Present plausible explanations only as questions to confirm.
6. Do not upgrade participation, collaboration, contribution, or support into leadership, management, ownership, or mentoring unless the CV explicitly supports it.
7. Missing ATS keywords are gaps or questions, not skills the person has. Never insert an unconfirmed certification, tool, responsibility, metric, employer, project, or employment type into a rewrite.
8. Explicitly audit contradictions stated by the CV itself: incompatible employment/availability claims, conflicting people-management claims, unresolved template placeholders, and impossible or future dates. If age or date of birth appears, recommend removing it without repeating the value or using it in the score.
9. Never introduce a placeholder into after, rewrite, or any copy-ready proposal. If data is missing, omit the unsupported detail and ask for it only in analytical feedback.`;

const VISUAL_DESIGN_WITH_IMAGE = `

## VISUAL DESIGN (IMAGE AVAILABLE)

Evaluate what you SEE in the image:
- Layout: columns, margins, balance, use of space
- Typography: readability, hierarchy, contrasts
- Color: professional vs amateur, consistency
- Photo: quality, framing, background (if present)
- ATS: complex tables/graphics = parsing issues
- The visual first impression in 6 seconds

Fold these observations into the overall analysis. IMPORTANT: Only comment on what you see, don't make up visual elements.`;

const SCANNED_PDF_EXTRACTION = `

## SCANNED PDF

FIRST extract ALL visible text:
- Name and contact info
- Professional summary
- Experience (company, title, dates, responsibilities)
- Education
- Skills and certifications

THEN analyze normally. Base your analysis ONLY on what you can read.

Because it is a scan:
- If the scan quality hurts legibility, say so once, and treat anything you could not read clearly as uncertain instead of guessing it
- Do not judge layout, typography or colours from a scan: it does not show them reliably
- Point out that ATS systems struggle to read scanned PDFs
- Recommend recreating the CV in a native digital format (exported from a word processor, not scanned)`;

const VISUAL_DESIGN_NO_IMAGE = `

## VISUAL DESIGN (NO IMAGE)

You only have extracted text. DO NOT comment on colors, typography, or visual layout.
Limit observations to structure and content organization, and judge ATS compatibility from the text structure.
Where layout matters for this CV, say that the visual layout cannot be evaluated without an image.`;

function visualSection(hasImage: boolean, isScannedPdf: boolean): string {
  if (isScannedPdf) return SCANNED_PDF_EXTRACTION;
  return hasImage ? VISUAL_DESIGN_WITH_IMAGE : VISUAL_DESIGN_NO_IMAGE;
}

/** What the CV Roast system prompt depends on. */
export interface RoastSystemPromptOptions {
  level: RoastBrutalityLevel;
  locale: Locale;
  /** Today written out in the locale, for the CURRENT DATE line. */
  currentDate: string;
  hasImage?: boolean;
  isScannedPdf?: boolean;
  /** The reference date and the CV's verified date facts the output gate checks against. */
  dateContext?: { referenceDateIso: string; verifiedFacts: string };
  variant?: RoastPromptVariant;
}

export function getRoastSystemPrompt(options: RoastSystemPromptOptions): string {
  const {
    level,
    locale,
    currentDate,
    hasImage = false,
    isScannedPdf = false,
    dateContext,
    variant = 'classic',
  } = options;
  const data = ROAST_LOCALE[locale];
  const verifiedDates = dateContext
    ? `${ROAST_REFERENCE_DATE_LABEL} ${dateContext.referenceDateIso}

<VERIFIED_DATE_FACTS>
${dateContext.verifiedFacts}
</VERIFIED_DATE_FACTS>`
    : '';

  return `${data.outputLanguage}

CURRENT DATE: ${currentDate}
Use this date only to evaluate if CV dates are past or future; never quote it in the analysis or the copy-ready texts.
${verifiedDates ? `\n${verifiedDates}` : ''}

You are ${data.brutality[level].tone}.

${systemPromptBase(data, variant, PROMPT_LANGUAGE_NAME[locale])}
${variant === 'coaching' ? `\n${insightRules(data)}\n` : ''}
${TRUST_GUARDRAILS}
${visualSection(hasImage, isScannedPdf)}`;
}

/** What the CV Roast user prompt depends on. */
export interface RoastUserPromptOptions {
  cvContent: string;
  level: RoastBrutalityLevel;
  locale: Locale;
  targetRole?: string;
  hasImage?: boolean;
  totalPages?: number;
  isScannedPdf?: boolean;
  company?: string;
  jobDescription?: string;
}

const CLOSING_QUESTION = "What would make you discard it in 6 seconds? What's missing to be in the top 10%?";

function roastUserPromptBody(options: RoastUserPromptOptions): string {
  const {
    cvContent,
    level,
    targetRole,
    hasImage = false,
    totalPages,
    isScannedPdf = false,
    company,
    jobDescription,
  } = options;
  const { intensity } = ROAST_LOCALE[options.locale].brutality[level];

  const sanitizedRole = targetRole ? sanitizeForPrompt(targetRole, { maxLength: 200 }) : null;
  const roleContext = sanitizedRole
    ? `TARGET ROLE: ${sanitizedRole}\nEvaluate specifically for this position. Keywords and advice relevant to ${sanitizedRole}.`
    : 'TARGET ROLE: Not specified. Evaluate for tech roles in general.';

  // The methodology scores 1-2 pages as professional and there is no evidence
  // that a second page costs interviews in Europe; three or more always does.
  const pageWarning =
    totalPages && totalPages > 2
      ? `\n\n⚠️ ${totalPages}-PAGE CV: more than 2 pages. Penalize it in hardTruths and suggest condensing to 2 pages as a critical quickWin.`
      : '';

  // English labels like the rest of the instructions; the posting itself stays verbatim.
  const jobContext = buildJobContextBlock({ company, jobDescription, locale: 'en' });

  if (isScannedPdf) {
    return `${intensity}

${roleContext}${jobContext}

## CV TO ANALYZE

The CV image is attached. It's a scanned PDF - extract the text before analyzing.${pageWarning}

---

FIRST extract the text. THEN analyze: ${CLOSING_QUESTION}`;
  }

  const sanitizedCV = sanitizeForPrompt(cvContent, { allowMarkdown: true, maxLength: 50000 });
  const wrappedCV = wrapUserContent(sanitizedCV, PROMPT_TAGS.cvContent);
  const imageContext = hasImage ? '\n\nCV IMAGE attached above. Use it to evaluate visual design.' : '';

  return `${intensity}

${roleContext}${jobContext}

## CV TO ANALYZE

${wrappedCV}${imageContext}${pageWarning}

---

⚠️ BEFORE RESPONDING, VERIFY:
For EVERY "after" and "rewrite" I wrote:
1. Did I make up any percentage or number? → Remove the unsupported detail and ask for the data in feedback; never add a placeholder
2. Does every acronym and technology name (REST, ETL, KPI, CI/CD...) appear in the CV?
3. Does every company, city and job title appear in the CV?
4. Is every date exactly one of the strings quoted in <VERIFIED_DATE_FACTS>?
5. Is every certification written with its exact CV name, with its CV status?
6. Did I keep TARGET ROLE and job-posting keywords out of after/rewrite?
7. Is the "after" of each quickWin REALLY different from the "before"?
8. Does the sum of methodologyScores = overallScore?

Analyze this CV: ${CLOSING_QUESTION}`;
}

export function getRoastUserPrompt(options: RoastUserPromptOptions): string {
  return `${roastUserPromptBody(options)}\n\n${ROAST_LOCALE[options.locale].languageReminder}`;
}
