import type { Id } from '../../../../convex/_generated/dataModel';
import type { ResumeJobContext } from '../../../../convex/lib/resumeDocumentValidators';
import type { SalaryAnalysisContext } from '../../salary/config';
import type { Locale } from '../../../i18n/locales';
import { getIntlLocale, localized } from '../../utils/locale';

/** The serialized AI call a Convex `aiJobs` row stores and `executeAiCall` replays. */
export interface AiJobParams {
  systemPrompt: string;
  /** JSON array of content blocks; `executeAiCall` parses it back. */
  userMessage: string;
  /** JSON of the tool definition. */
  toolDefinition: string;
  /** `tool` forces `toolChoiceName`; `any` lets the model pick its only tool. */
  toolChoiceType: string;
  toolChoiceName?: string;
  maxTokens: number;
  temperature: number;
  salaryContext?: SalaryAnalysisContext;
  resumeContext?: ResumeJobContext;
  /** Images stored in Convex Storage that `processJob` prepends to the user message. */
  imageStorageIds?: Id<'_storage'>[];
}

export type ImageMediaType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';

export type MessageContent =
  | { type: 'image'; source: { type: 'base64'; media_type: ImageMediaType; data: string } }
  | { type: 'text'; text: string };

/**
 * `aiJobs.create` requires a temperature, but no model the registry runs accepts
 * sampling parameters (`acceptsSamplingParams: false` in `ai-models.ts`), so the
 * value never reaches a provider. One constant until a model that takes it returns.
 */
export const AI_SAMPLING_TEMPERATURE = 0.3;

/**
 * The call fields every feature shares: the content serialized as stored blocks,
 * the tool, and the tool choice named after the tool itself (`forceTool: false`
 * lets the model pick, for the one-tool extraction jobs).
 */
export function toolJobParams(options: {
  systemPrompt: string;
  content: string | MessageContent[];
  tool: { name: string };
  maxTokens: number;
  forceTool?: boolean;
}): Pick<
  AiJobParams,
  'systemPrompt' | 'userMessage' | 'toolDefinition' | 'toolChoiceType' | 'toolChoiceName' | 'maxTokens' | 'temperature'
> {
  const { systemPrompt, content, tool, maxTokens, forceTool = true } = options;
  const blocks: MessageContent[] = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
  return {
    systemPrompt,
    userMessage: JSON.stringify(blocks),
    toolDefinition: JSON.stringify(tool),
    toolChoiceType: forceTool ? 'tool' : 'any',
    ...(forceTool && { toolChoiceName: tool.name }),
    maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
  };
}

/** Appends the onboarding profile block to a system prompt when there is one. */
export function appendProfileContext(systemPrompt: string, profileContext?: string): string {
  return profileContext ? systemPrompt + profileContext : systemPrompt;
}

/** Today's date written out in the locale ("martes, 24 de noviembre de 2026"). */
export function longDate(locale: string, referenceDate: Date = new Date()): string {
  return referenceDate.toLocaleDateString(getIntlLocale(locale), {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/** The "Current date: ..." line that opens the salary and LinkedIn system prompts. */
export function getDateHeader(locale: Locale): string {
  const prefix = localized(locale, { en: 'Current date', fr: 'Date actuelle', es: 'Fecha actual', it: 'Data attuale' });
  return `${prefix}: ${longDate(locale)}`;
}
