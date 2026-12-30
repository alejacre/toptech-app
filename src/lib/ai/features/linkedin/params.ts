import { AI_CONFIG } from '../../../constants/api';
import type { Locale } from '../../../../i18n/locales';
import { localized } from '../../../utils/locale';
import { getLinkedInSystemPrompt } from '../../prompts/linkedin-prompts';
import { LINKEDIN_TOOL } from '../../prompts/linkedin-tool';
import { sanitizeForPrompt, wrapUserContent } from '../../utils/sanitize';
import { AI_SAMPLING_TEMPERATURE, appendProfileContext, getDateHeader, type AiJobParams } from '../job-params';

function getTargetRoleLabel(locale: Locale): string {
  return localized(locale, {
    en: '## Target role',
    fr: '## Rôle visé',
    es: '## Rol objetivo',
    it: '## Ruolo obiettivo',
  });
}

/**
 * Closing line of every LinkedIn user message. The profile is often in another
 * language than the UI, and a rule stated only in the system prompt lost to the
 * profile text in 5 of 18 English runs of the A/B; the last instruction wins.
 */
function linkedInLanguageReminder(locale: Locale): string {
  return localized(locale, {
    en: '\nWrite every analysis field in English, whatever the profile language; only the paste-ready rewrites stay in the profile language.\n',
    fr: "\nÉcris tous les champs d'analyse en français, quelle que soit la langue du profil ; seules les réécritures prêtes à coller restent dans la langue du profil.\n",
    es: '\nEscribe todos los campos de análisis en español, sea cual sea el idioma del perfil; solo los rewrites listos para pegar van en el idioma del perfil.\n',
    it: '\nScrivi tutti i campi di analisi in italiano, qualunque sia la lingua del profilo; solo le riscritture pronte da incollare restano nella lingua del profilo.\n',
  });
}

export function buildLinkedInProfileJobParams(options: {
  pdfContent: string;
  /** The screenshot itself rides in `imageStorageIds`; processJob prepends it. */
  hasScreenshot?: boolean;
  targetRole?: string;
  locale?: Locale;
  profileContext?: string;
}): AiJobParams {
  const { pdfContent, hasScreenshot = false, targetRole, locale = 'es', profileContext } = options;

  const sanitizedPdfContent = sanitizeForPrompt(pdfContent, { allowMarkdown: true, maxLength: 50000 });
  const sanitizedRole = targetRole ? sanitizeForPrompt(targetRole, { maxLength: 200 }) : null;

  let userPrompt = localized(locale, {
    en: `Analyze this LinkedIn profile applying the 7-SECOND RULE.\n\n`,
    fr: `Analyse ce profil LinkedIn en appliquant la RÈGLE DES 7 SECONDES.\n\n`,
    es: `Analiza este perfil de LinkedIn aplicando la REGLA DE LOS 7 SEGUNDOS.\n\n`,
    it: `Analizza questo profilo LinkedIn applicando la REGOLA DEI 7 SECONDI.\n\n`,
  });

  if (sanitizedRole) {
    const roleLabel = getTargetRoleLabel(locale);
    userPrompt += `${roleLabel}\n${sanitizedRole}\n\n`;
  }

  const wrappedContent = wrapUserContent(sanitizedPdfContent, 'LINKEDIN_PROFILE');
  userPrompt += `${localized(locale, { en: '## Profile content (extracted from LinkedIn PDF)', fr: '## Contenu du profil (extrait du PDF LinkedIn)', es: '## Contenido del perfil (extraido del PDF de LinkedIn)', it: '## Contenuto del profilo (estratto dal PDF di LinkedIn)' })}\n\n${wrappedContent}\n\n`;

  if (hasScreenshot) {
    userPrompt += localized(locale, {
      en: `I'm also providing a screenshot of the profile so you can analyze the visual elements.\n\n`,
      fr: `Je fournis aussi une capture du profil pour analyser les éléments visuels.\n\n`,
      es: `También te proporciono un screenshot del perfil para que analices los elementos visuales.\n\n`,
      it: `Ti fornisco anche uno screenshot del profilo per analizzare gli elementi visivi.\n\n`,
    });
  }

  userPrompt += localized(locale, {
    en: `Provide a complete analysis including 7-second verdict, section analysis with rewrites, keyword analysis, benchmarks, and networking tips.\n`,
    fr: `Fournis une analyse complète incluant verdict des 7 secondes, analyse de chaque section, mots-clés, benchmarks, et conseils de networking.\n`,
    es: `Proporciona un análisis completo incluyendo veredicto de los 7 segundos, análisis de cada sección con rewrites, keywords, benchmarks, y tips de networking.\n`,
    it: `Fornisci un'analisi completa con verdetto dei 7 secondi, analisi di ogni sezione con riscritture, parole chiave, benchmark e consigli di networking.\n`,
  });

  if (hasScreenshot) {
    userPrompt += localized(locale, {
      en: `- Detailed visual analysis (banner, photo, coherence)\n`,
      fr: `- Analyse visuelle détaillée (bannière, photo, cohérence)\n`,
      es: `- Análisis visual detallado (banner, foto, coherencia)\n`,
      it: `- Analisi visiva dettagliata (banner, foto, coerenza)\n`,
    });
  }

  userPrompt += linkedInLanguageReminder(locale);

  const systemPrompt = `${getDateHeader(locale)}\n\n${getLinkedInSystemPrompt({ includeVisualAnalysis: hasScreenshot, screenshotOnly: false }, locale)}`;

  return {
    systemPrompt: appendProfileContext(systemPrompt, profileContext),
    // Text-only: the screenshot, if any, is injected from Convex Storage by processJob.
    userMessage: JSON.stringify([{ type: 'text', text: userPrompt }]),
    toolDefinition: JSON.stringify(LINKEDIN_TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: LINKEDIN_TOOL.name,
    maxTokens: AI_CONFIG.linkedin.maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
  };
}

export function buildLinkedInScreenshotJobParams(options: {
  targetRole?: string;
  locale?: Locale;
  profileContext?: string;
}): AiJobParams {
  const { targetRole, locale = 'es', profileContext } = options;

  const sanitizedRole = targetRole ? sanitizeForPrompt(targetRole, { maxLength: 200 }) : null;

  let userPrompt = localized(locale, {
    en: `Analyze this LinkedIn profile from the provided screenshots.\n\n`,
    fr: `Analyse ce profil LinkedIn à partir des captures d'écran fournies.\n\n`,
    es: `Analiza este perfil de LinkedIn a partir de las capturas de pantalla proporcionadas.\n\n`,
    it: `Analizza questo profilo LinkedIn a partire dagli screenshot forniti.\n\n`,
  });

  if (sanitizedRole) {
    const roleLabel = getTargetRoleLabel(locale);
    userPrompt += `${roleLabel}\n${sanitizedRole}\n\n`;
  }

  userPrompt += localized(locale, {
    en: `## Instructions\n1. EXTRACT all visible text from the images\n2. ANALYZE each section of the profile\n3. EVALUATE visual elements (photo, banner)\n4. PROVIDE rewrites ready to copy and paste\n\nThe images show different sections of the user's LinkedIn profile.\n`,
    fr: `## Instructions\n1. EXTRAIS tout le texte visible des images\n2. ANALYSE chaque section du profil\n3. ÉVALUE les éléments visuels (photo, bannière)\n4. FOURNIS des réécritures prêtes à copier-coller\n\nLes images montrent différentes sections du profil LinkedIn de l'utilisateur.\n`,
    es: `## Instrucciones\n1. EXTRAE todo el texto visible de las imágenes\n2. ANALIZA cada sección del perfil\n3. EVALÚA los elementos visuales (foto, banner)\n4. PROPORCIONA rewrites listos para copiar y pegar\n\nLas imágenes muestran diferentes secciones del perfil de LinkedIn del usuario.\n`,
    it: `## Istruzioni\n1. ESTRAI tutto il testo visibile dalle immagini\n2. ANALIZZA ogni sezione del profilo\n3. VALUTA gli elementi visivi (foto, banner)\n4. FORNISCI riscritture pronte da copiare e incollare\n\nLe immagini mostrano diverse sezioni del profilo LinkedIn dell'utente.\n`,
  });

  userPrompt += linkedInLanguageReminder(locale);

  // Text-only userMessage (images will be injected from Convex Storage by processJob)
  const systemPrompt = `${getDateHeader(locale)}\n\n${getLinkedInSystemPrompt({ includeVisualAnalysis: true, screenshotOnly: true }, locale)}`;

  return {
    systemPrompt: appendProfileContext(systemPrompt, profileContext),
    userMessage: JSON.stringify([{ type: 'text', text: userPrompt }]),
    toolDefinition: JSON.stringify(LINKEDIN_TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: LINKEDIN_TOOL.name,
    maxTokens: AI_CONFIG.linkedin.maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
  };
}
