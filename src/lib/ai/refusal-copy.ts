import { ConvexError } from 'convex/values';
import es from '@/../messages/es.json';
import en from '@/../messages/en.json';
import fr from '@/../messages/fr.json';
import it from '@/../messages/it.json';
import { AI_REFUSALS, type AiRefusalCode } from '@/lib/constants/ai-job-errors';
import { AI_DISABLED_CODE } from './kill-switch';

/**
 * Server-side copy for the AI refusals (failed-attempt cap, usage ceiling, kill
 * switch) in the caller's locale, from messages/*.json like the rest of the UI
 * copy. API routes have no next-intl request context, so they look it up here.
 */

const MESSAGES = { es, en, fr, it } as const;
type AppLocale = keyof typeof MESSAGES;

export type AiRefusalCopyCode = AiRefusalCode | typeof AI_DISABLED_CODE;

const REFUSAL_CODES: readonly string[] = Object.values(AI_REFUSALS);

function appLocale(locale: string | undefined): AppLocale {
  return locale && locale in MESSAGES ? (locale as AppLocale) : 'es';
}

/** The user-facing sentence for a refusal code, in `locale` (Spanish when unknown). */
export function aiRefusalMessage(code: AiRefusalCopyCode, locale: string | undefined): string {
  const messages = MESSAGES[appLocale(locale)];
  switch (code) {
    case AI_REFUSALS.failedJobCap:
      return messages.errors.jobError.failedJobCap;
    case AI_REFUSALS.usageCeiling:
      return messages.errors.jobError.usageCeiling;
    case AI_DISABLED_CODE:
      return messages.shell.assistant.paused;
  }
}

/** The refusal code Convex threw (`ConvexError(code)`), or null for any other error. */
export function aiRefusalCode(error: unknown): AiRefusalCode | null {
  const data = error instanceof ConvexError ? (error.data as unknown) : undefined;
  return typeof data === 'string' && REFUSAL_CODES.includes(data) ? (data as AiRefusalCode) : null;
}
