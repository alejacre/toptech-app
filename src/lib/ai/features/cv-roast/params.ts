import { AI_CONFIG } from '../../../constants/api';
import type { ModelTier } from '../../../constants/ai-models';
import { MIN_CV_TEXT_LENGTH } from '../../../resume/cv-text';
import type { Locale } from '../../../../i18n/locales';
import {
  type RoastBrutalityLevel,
  getRoastSystemPrompt,
  roastPromptVariantForTier,
  getRoastUserPrompt,
} from '../../prompts/cv-roast-prompts';
import { CV_ROAST_TOOL } from '../../prompts/cv-roast-tool';
import { buildVerifiedDateFacts, formatLocalIsoDate } from '../../utils/cv-date-facts';
import {
  appendProfileContext,
  longDate,
  toolJobParams,
  type AiJobParams,
  type ImageMediaType,
  type MessageContent,
} from '../job-params';

type CvImage = { base64: string; mediaType: ImageMediaType; totalPages: number };

/**
 * A scanned CV: the page image is the CV and its text layer is too short to
 * read (the browser sends a placeholder such as `[SCANNED_PDF]`). Decided here,
 * from what the request carries, rather than trusted from a client flag.
 */
export function isScannedCv(cvContent: string, cvImage: CvImage | null | undefined): boolean {
  return Boolean(cvImage) && cvContent.trim().length < MIN_CV_TEXT_LENGTH;
}

export function buildCVRoastJobParams(options: {
  cvContent: string;
  brutalityLevel: RoastBrutalityLevel;
  targetRole?: string;
  cvImage?: CvImage | null;
  locale: Locale;
  company?: string;
  jobDescription?: string;
  profileContext?: string;
  /** Factual onboarding subset, wrapped as <USER_CONFIRMED_FACTS>. */
  confirmedFacts?: string;
  referenceDate?: Date;
  /**
   * Tier of the model that will run the job. Picks the prompt variant: the
   * paid tier gets the coaching prompt, the free tier the classic one. Defaults
   * to the free tier so a caller that forgets it never pays the extra latency.
   */
  modelTier?: ModelTier;
  /**
   * Whether the image bytes ride inside `userMessage`. The API route stores the
   * image in Convex Storage and passes `imageStorageIds` instead, because an
   * `aiJobs` row is capped at 1 MiB and a rendered CV page can exceed it. The
   * prompt still knows an image is present. Defaults to inline for the
   * synchronous (MCP) path, which never sends images anyway.
   */
  inlineImage?: boolean;
}): AiJobParams {
  const {
    cvContent,
    brutalityLevel,
    targetRole,
    cvImage,
    locale,
    company,
    jobDescription,
    profileContext,
    confirmedFacts,
    referenceDate = new Date(),
    modelTier = 'haiku',
    inlineImage = true,
  } = options;
  const hasImage = Boolean(cvImage);
  const isScannedPdf = isScannedCv(cvContent, cvImage);

  const content: MessageContent[] = [];
  if (cvImage && inlineImage) {
    content.push({ type: 'image', source: { type: 'base64', media_type: cvImage.mediaType, data: cvImage.base64 } });
  }
  // Facts the user confirmed at onboarding. They ride in the user message (not
  // only the system prompt) so the output gate can treat them as source
  // evidence instead of reporting a rewrite that used them as fabricated.
  // They go before the prompt, which ends with the analysis language: the last
  // instruction is the one the model follows when the CV is in another language.
  if (confirmedFacts) content.push({ type: 'text', text: confirmedFacts });
  content.push({
    type: 'text',
    text: getRoastUserPrompt({
      cvContent,
      level: brutalityLevel,
      targetRole,
      hasImage,
      totalPages: cvImage?.totalPages,
      isScannedPdf,
      locale,
      company,
      jobDescription,
    }),
  });

  const systemPrompt = appendProfileContext(
    getRoastSystemPrompt({
      level: brutalityLevel,
      locale,
      currentDate: longDate(locale, referenceDate),
      hasImage,
      isScannedPdf,
      dateContext: {
        referenceDateIso: formatLocalIsoDate(referenceDate),
        verifiedFacts: buildVerifiedDateFacts(cvContent, referenceDate),
      },
      variant: roastPromptVariantForTier(modelTier),
    }),
    profileContext,
  );

  return toolJobParams({ systemPrompt, content, tool: CV_ROAST_TOOL, maxTokens: AI_CONFIG.cvRoast.maxTokens });
}
