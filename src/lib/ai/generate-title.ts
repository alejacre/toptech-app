import { MODELS_BY_TIER } from '../constants/ai-models';
import { localized } from '../utils/locale';
import { completeText } from './text-completion';
import { sanitizeForPrompt } from './utils/sanitize';
import type { Locale } from '../../i18n/locales';

/** Titles run on the cheap tier and are optional, so a slow call is abandoned. */
const TITLE_TIMEOUT_MS = 15_000;

export type SessionTitleToolType = 'cvRoast' | 'salary' | 'linkedin' | 'interview';

function buildContext(toolType: SessionTitleToolType, ctx: Record<string, unknown>): string {
  // Free-text fields come from the user; keep them on one short line.
  const free = (value: unknown) =>
    typeof value === 'string' ? sanitizeForPrompt(value, { maxLength: 80, preserveNewlines: false }) : value;
  ctx = {
    ...ctx,
    targetRole: free(ctx.targetRole),
    role: free(ctx.role),
    location: free(ctx.location),
    company: free(ctx.company),
  };
  const contexts = {
    cvRoast: `CV roast (${ctx.brutalityLevel}), score: ${ctx.overallScore}/100${ctx.targetRole ? `, target: ${ctx.targetRole}` : ''}`,
    salary: `Salary analysis for ${ctx.role}${ctx.location ? ` in ${ctx.location}` : ''} (${ctx.countryCode ?? 'ES'}), range: ${ctx.salaryLow}-${ctx.salaryHigh} ${ctx.currencyCode ?? 'EUR'} per ${ctx.payPeriod ?? 'annual'}`,
    linkedin: `LinkedIn review, score: ${ctx.overallScore}/100${ctx.targetRole ? `, target: ${ctx.targetRole}` : ''}`,
    interview: `Mock interview at ${ctx.company}, category: ${ctx.questionCategory}, score: ${ctx.overallScore}/100`,
  };

  return contexts[toolType];
}

/**
 * Generate a short catchy title for an analysis session.
 * Returns null on any error — never throws.
 */
export async function generateSessionTitle(
  toolType: SessionTitleToolType,
  context: Record<string, unknown>,
  locale: Locale = 'es',
  onUsage?: Parameters<typeof completeText>[0]['onUsage'],
): Promise<string | null> {
  try {
    const summary = buildContext(toolType, context);

    const systemPrompt = localized(locale, {
      en: 'You are a copywriter for TopTech. Generate concise, catchy titles in casual English. Reply with ONLY the title, no quotes or extra punctuation.',
      fr: 'Tu es un copywriter pour TopTech. Génère des titres concis et accrocheurs en français décontracté. Réponds UNIQUEMENT avec le titre, sans guillemets ni ponctuation supplémentaire.',
      it: 'Sei un copywriter per TopTech. Genera titoli concisi e accattivanti in italiano informale. Rispondi SOLO con il titolo, senza virgolette o punteggiatura aggiuntiva.',
      es: 'Eres un copywriter para TopTech. Genera títulos concisos y llamativos en español casual. Responde SOLO con el título, sin comillas ni puntuación extra.',
    });

    const userPrompt = localized(locale, {
      en: `Generate a catchy 3-6 word title for this analysis session. Context: ${summary}.`,
      fr: `Génère un titre accrocheur de 3-6 mots pour cette session d'analyse. Contexte : ${summary}.`,
      it: `Genera un titolo accattivante di 3-6 parole per questa sessione di analisi. Contesto: ${summary}.`,
      es: `Genera un título llamativo de 3-6 palabras para esta sesión de análisis. Contexto: ${summary}.`,
    });

    const raw = await completeText({
      model: MODELS_BY_TIER.haiku,
      systemPrompt,
      userPrompt,
      // gpt-6-luna is a reasoning model: reasoning tokens count against this cap, and at 50
      // they used all of it, so every title came back empty (null).
      maxTokens: 600,
      temperature: 0.5,
      timeoutMs: TITLE_TIMEOUT_MS,
      onUsage,
    });

    // Clean up the title: remove quotes and limit length
    const title = raw
      .trim()
      .replace(/^["']|["']$/g, '')
      .slice(0, 60);

    return title || null;
  } catch (err) {
    console.error('[generateSessionTitle] Failed:', err);
    return null;
  }
}
