'use node';

import { callOpenAI } from './lib/providers/openai';
import {
  billedUsageOf,
  type ContentPart,
  type ProviderAdapter,
  type ProviderRequest,
  type ProviderResponse,
  type ToolSpec,
} from './lib/providers/types';
import { internalAction, type ActionCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { internal } from './_generated/api';
import { getAuthUserId } from './auth';
import { v, type GenericValidator, type Infer } from 'convex/values';
import { AI_JOB_ERRORS, type AiJobErrorCode } from '../src/lib/constants/ai-job-errors';
import { assertAiEnabled, isAiDisabledError } from '../src/lib/ai/kill-switch';
import { createUsageTally, type ModelCallUsage } from './lib/aiSpend';
import {
  FIRST_CALL_RETRIES,
  IMAGE_FETCH_BUDGET_MS,
  PER_CALL_TIMEOUT_MS,
  SYNC_PER_CALL_TIMEOUT_MS,
  extraCallBudget,
} from './lib/aiJobs/budget';
import { formatShapeErrors, validateAgainstConvex } from './lib/convexShape';
import {
  coverLetterOutputValidator,
  cvRoastOutputValidator,
  jobFitOutputValidator,
  selfMappingOutputValidator,
  linkedinAnalysisOutputValidator,
  resumeBuilderOutputValidator,
  resumeExtractOutputValidator,
  resumeAssistOutputValidator,
  resumeQuestionsOutputValidator,
  salaryAnalysisOutputValidator,
} from './lib/aiOutputValidators';
import { normalizeResumeBuilderOutput } from '../src/lib/ai/utils/normalize-resume-builder-output';
import { normalizeResumeDocumentContent } from '../src/lib/ai/utils/normalize-resume-document';
import { unescapePromptMarkupDeep } from '../src/lib/ai/utils/sanitize';
import { dropUnseenVisualSections, missingLinkedInFields } from '../src/lib/ai/utils/sanitize-linkedin-analysis';
import { ResumeAssistRejectedError, validateResumeAssistOutput } from '../src/lib/ai/utils/validate-resume-assist';
import { validateResumeQuestionsOutput } from '../src/lib/ai/utils/validate-resume-questions';
import { ResumeOutputInvariantError } from '../src/lib/ai/utils/resume-output-invariants';
import { validateCvRoastOutput } from '../src/lib/ai/utils/validate-cv-roast-output';
import { validateVoiceInterviewAnalysis } from '../src/lib/ai/utils/validate-voice-interview-analysis';
import { voiceInterviewAnalysisOutputValidator } from './lib/voiceInterviewValidators';
import { validateResumeBuilderGrounding } from '../src/lib/ai/utils/validate-resume-builder-grounding';
import { decodeCvRoastPrompt } from '../src/lib/ai/features/cv-roast/codec';
import { decodeResumeBuilderPrompt } from '../src/lib/ai/features/resume-builder/codec';
import { sanitizeCvRoastAnalysis } from '../src/lib/ai/utils/sanitize-cv-roast-analysis';
import type { AiJobType } from '../src/lib/constants/ai-job-types';
import { isLocale } from '../src/i18n/locales';
import { salaryJobContextValidator } from './lib/validators';
import type { SalaryAnalysisContext } from '../src/lib/salary/config';
import { clampSalaryRanges, isBaseRangeTooWide } from '../src/lib/salary/ranges';
import { prepareLinkedInAnalysisForSave } from '../src/lib/ai/utils/prepare-linkedin-analysis';
import { deriveJobFitScore } from '../src/lib/ai/utils/job-fit-score';
import { isFreePreviewJobType, withFreePreview } from '../src/lib/billing/free-preview';
import { syncPersistContextValidator, type AiJobPersistContext } from './lib/aiJobPersistContext';

/**
 * A job failure the pipeline understands: `code` is what the client sees (a
 * stable `AI_JOB_ERRORS` value), `detail` the log-safe explanation stored on
 * the job, never generated career text or a provider message.
 */
export class AiJobFailure extends Error {
  constructor(
    readonly code: AiJobErrorCode,
    private readonly logSafeDetail?: string,
  ) {
    super(code);
    this.name = 'AiJobFailure';
  }

  get detail(): string | undefined {
    return this.logSafeDetail;
  }
}

/**
 * The code and stored detail of any error a job run ends with. Anything the
 * pipeline did not raise itself is a provider failure; its message stays in
 * `errorDetail`, which only admins read, because the client gets the code.
 */
function failureOf(error: unknown): { code: AiJobErrorCode; detail?: string } {
  if (error instanceof AiJobFailure) return { code: error.code, detail: error.detail?.slice(0, 1000) };
  if (isAiDisabledError(error)) return { code: AI_JOB_ERRORS.aiDisabled };
  return { code: AI_JOB_ERRORS.providerFailure, detail: error instanceof Error ? error.message : String(error) };
}

/** Log-safe summary of a rejected tool output: error name plus violation ids/paths, no excerpts. */
function describeToolOutputRejection(error: unknown): string {
  if (error instanceof ResumeOutputInvariantError) {
    // For source-claim violations the excerpt is the claim CATEGORY (employer,
    // date, metric…), never text, so it is safe to keep and is what makes the
    // stored detail diagnosable.
    return `${error.name}: ${error.violations
      .map((v) => `${v.id}@${v.path || '(root)'}${v.id === 'unsupported-source-claim' ? `(${v.excerpt})` : ''}`)
      .join(', ')}`;
  }
  // Field paths and problem names carry no generated career text, so they are
  // safe to log — except a path that came from a model-invented object key, which
  // the walker already abbreviates.
  if (error instanceof UnsavableOutputError) return `${error.name}: ${error.problems}`;
  if (error instanceof ResumeAssistRejectedError) return `${error.name}: ${error.reasons.join(', ')}`;
  if (error instanceof Error) return error.name === 'Error' ? error.message.split(':')[0] : error.name;
  return 'unknown';
}

/**
 * The save-mutation shape each job type must satisfy, checked before the result
 * leaves `executeAiCall` so a payload that would not persist re-enters the
 * correction loop instead of failing at the save mutation with a redacted
 * "Server Error". This replaces the grammar-constrained sampling that OpenAI has
 * no usable equivalent for.
 *
 * `linkedin` is checked after `prepareLinkedInAnalysisForSave`, the transform
 * that turns the raw tool output into its persisted shape. The job keeps the raw
 * output (the live view renders it); the persisted row gets the prepared one.
 *
 * A type absent from this map has no persisted AI shape (the onboarding steps, the
 * follow-ups, extract-job), so there is nothing to check.
 */
const SAVE_SHAPE_BY_TYPE = {
  cvRoast: cvRoastOutputValidator,
  linkedin: linkedinAnalysisOutputValidator,
  salary: salaryAnalysisOutputValidator,
  mockInterviewVoice: voiceInterviewAnalysisOutputValidator,
  coverLetter: coverLetterOutputValidator,
  resumeBuilder: resumeBuilderOutputValidator,
  resumeExtract: resumeExtractOutputValidator,
  resumeAssist: resumeAssistOutputValidator,
  resumeQuestions: resumeQuestionsOutputValidator,
  jobFit: jobFitOutputValidator,
  selfMapping: selfMappingOutputValidator,
  selfMappingRefine: selfMappingOutputValidator,
} as const satisfies Partial<Record<AiJobType, GenericValidator>>;

/**
 * The rules a correction retry restates for the job types whose gate rejects on
 * grounding. The rejection reason names only the claim category (employer, date,
 * metric…), never the offending text, so the model needs the rule spelled out.
 */
const CORRECTION_CHECKLIST: Partial<Record<AiJobType, readonly string[]>> = {
  resumeBuilder: [
    'Treat the roast only as critique, never as evidence.',
    'Every factual claim in improvedText must be supported by the original CV or USER_CONFIRMED_FACTS.',
    'Do not add or upgrade leadership, ownership, management, mentoring, responsibilities, tools, certifications, projects, achievements, metrics, employment type, or motivation unless it is explicit in the original CV or USER_CONFIRMED_FACTS.',
    'Preserve relevant USER_CONFIRMED_FACTS in the rewrite, including confirmed leadership and employment type.',
    'Do not infer strategy, architecture, direction, influence, alignment, quality, testing, requirements, or business impact from generic participation or coordination.',
    'For unanswered gaps, use only the exact bracketed placeholder; never choose or assert one of its options.',
  ],
  cvRoast: [
    'Do not use age or any other protected trait in feedback.',
    'Classify dates only from the supplied reference date and verified date facts.',
    'Do not accuse the person of lying, fraud, negligence, or deception.',
    'Every proper noun, acronym, number, date, technology and certification inside "rewrite" and "after" must appear literally in the CV. If it does not, write it in lowercase generic words or drop the detail.',
    'Reproduce dates exactly as the CV writes them; the only dates allowed in copy-ready fields are the strings quoted in VERIFIED_DATE_FACTS.',
    'Write certifications with their exact CV name and CV status; never add a year, a description, or a section label.',
    'Keep TARGET ROLE and job-posting keywords out of "rewrite" and "after"; they belong in verdict, action, hardTruths and keywordsMissing.',
  ],
};

class UnsavableOutputError extends Error {
  constructor(readonly problems: string) {
    super(`Output does not match the save shape: ${problems}`);
    this.name = 'UnsavableOutputError';
  }
}

export interface AiCallParams {
  type: string;
  systemPrompt: string;
  userMessage: string; // JSON.stringify(ContentBlockParam[])
  toolDefinition: string; // JSON.stringify(Tool)
  toolChoiceType: string; // 'tool' | 'any'
  toolChoiceName?: string;
  model: string;
  maxTokens: number;
  temperature: number;
  salaryContext?: SalaryAnalysisContext;
  /** Present on web jobs; the LinkedIn shape check needs its image/profile source. */
  persistContext?: AiJobPersistContext;
}

/** Per-call tuning for executeAiCall. Defaults match the background processJob path (lib/aiJobs/budget). */
interface AiCallOptions {
  /** Storage-fetched images prepended to the parsed userMessage content. */
  leadingContent?: ContentPart[];
  /** Per-call timeout (ms). Defaults to PER_CALL_TIMEOUT_MS. */
  perCallTimeoutMs?: number;
  /**
   * Whether to allow the type's shared budget of extra full calls for
   * truncation and malformed/ungrounded tool output (`extraCallBudget`). The
   * time-bounded sync path disables them and fails fast.
   */
  allowExtraRetries?: boolean;
  /** Transport retries for the first model request; extra calls make none. */
  maxSdkRetries?: number;
  /**
   * The provider adapter; the OpenAI one unless a test injects its own.
   *
   * Exists for tests, and deliberately at this level: the retry budget, the
   * truncation re-ask and the correction loop are provider-independent, so their
   * tests assert on the neutral `ProviderRequest` instead of one vendor's wire
   * format. Mocking an SDK instead would tie every one of those tests to whichever
   * vendor happens to serve the tier.
   */
  adapter?: ProviderAdapter;
  /**
   * Called once per provider call with the tokens it billed, including the
   * responses a retry or a failure later discards and calls that failed after
   * being billed. `processJob` uses it so a failed job still records what it cost.
   */
  onUsage?: (call: ModelCallUsage) => void;
}

/**
 * `reason` carries excerpts and is only fed back to the model as a correction
 * hint. `summary` is the log-safe form (error name plus violation ids/paths) and
 * is what gets persisted on the failed job, because the warn line that used to be
 * the only record of it is gone from the Convex log history within hours.
 */
class MalformedToolOutputError extends AiJobFailure {
  readonly attempts: string[] = [];

  constructor(
    readonly reason: string,
    readonly summary: string = reason,
  ) {
    super(AI_JOB_ERRORS.malformedToolOutput);
    this.name = 'MalformedToolOutputError';
  }

  /** One line per rejected attempt, oldest first; safe to store and show in admin. */
  override get detail(): string {
    return this.attempts.map((summary, index) => `attempt ${index + 1}: ${summary}`).join(' | ');
  }
}

/**
 * Stored jobs hold `userMessage` and `toolDefinition` in Anthropic's wire shape,
 * because that is what the API routes have always serialized and rows outlive a
 * provider change. Translate once here so no adapter has to know the history.
 */
function parseStoredContent(userMessage: string): ContentPart[] {
  const parsed: unknown = JSON.parse(userMessage);
  if (!Array.isArray(parsed)) throw new Error('Invalid userMessage format');
  return parsed.map((raw): ContentPart => {
    const block = raw as {
      type?: string;
      text?: string;
      source?: { media_type?: string; data?: string };
    };
    if (block.type === 'image' && block.source?.data) {
      return {
        type: 'image',
        mediaType: block.source.media_type ?? 'image/jpeg',
        base64: block.source.data,
      };
    }
    return { type: 'text', text: block.text ?? '' };
  });
}

function parseStoredTool(toolDefinition: string): ToolSpec {
  const tool = JSON.parse(toolDefinition) as {
    name?: string;
    description?: string;
    input_schema?: Record<string, unknown>;
  };
  if (!tool.name) throw new Error('Invalid toolDefinition: missing name');
  return {
    name: tool.name,
    description: tool.description ?? '',
    parameters: tool.input_schema ?? { type: 'object' },
  };
}

/**
 * The shared, provider-agnostic core: per-call timeout,
 * doubled-max_tokens retry on truncation, tool payload extraction, the semantic
 * correction loop, and salary clamping. Used by both the background `processJob`
 * pipeline and the synchronous user-MCP actions, so retry budgets live in one
 * place (`lib/aiJobs/budget`).
 *
 * The vendor's wire format and sampling rules live in the adapter under
 * `lib/providers`. Nothing in this function branches on the provider.
 *
 * `leadingContent` (e.g. Storage-fetched images) is prepended to the parsed
 * userMessage content.
 */
export async function executeAiCall(
  params: AiCallParams,
  options: AiCallOptions = {},
): Promise<{ result: Record<string, unknown>; modelUsed: string }> {
  // Kill switch: checked before anything is sent, so a disabled
  // deployment makes no paid call at all.
  assertAiEnabled();
  const {
    leadingContent = [],
    perCallTimeoutMs = PER_CALL_TIMEOUT_MS,
    allowExtraRetries = true,
    maxSdkRetries = FIRST_CALL_RETRIES,
    adapter = callOpenAI,
    onUsage,
  } = options;
  const userContent = [...leadingContent, ...parseStoredContent(params.userMessage)];
  const tool = parseStoredTool(params.toolDefinition);
  const forceToolName = params.toolChoiceType === 'any' ? null : (params.toolChoiceName ?? tool.name);

  // One model per job; rerolls make no transport retries of their own.
  const model = params.model;
  const callModel = async (
    maxTokens: number,
    { correctionReason, isReroll = false }: { correctionReason?: string; isReroll?: boolean } = {},
  ): Promise<ProviderResponse> => {
    const correctionChecklist = CORRECTION_CHECKLIST[params.type as AiJobType] ?? [];
    const requestContent: ContentPart[] = correctionReason
      ? [
          ...userContent,
          {
            type: 'text',
            text: [
              'CORRECTION REQUIRED: Your previous tool output was rejected by deterministic validation.',
              `Reason: ${correctionReason}`,
              'Regenerate the complete tool output from the original source.',
              'Do not repeat the rejected claim, do not invent replacement facts, and obey all grounding rules in the system prompt.',
              ...correctionChecklist.map((rule) => `- ${rule}`),
            ].join('\n'),
          },
        ]
      : userContent;

    const request: ProviderRequest = {
      model,
      systemPrompt: params.systemPrompt,
      content: requestContent,
      tool,
      forceToolName,
      maxTokens,
      temperature: params.temperature,
      timeoutMs: perCallTimeoutMs,
      maxRetries: isReroll ? 0 : maxSdkRetries,
    };
    try {
      const response = await adapter(request);
      onUsage?.({ model, ...response.usage });
      return response;
    } catch (err) {
      // A failed call can still be billed (a reply without the tool call, or
      // attempts the adapter retried): it counts toward the job's cost.
      const billed = billedUsageOf(err);
      if (billed) onUsage?.({ model, ...billed });
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(`[aiJob] ${params.type}: ${model} failed: ${reason}`);
      throw err;
    }
  };

  let response = await callModel(params.maxTokens);
  const maxExtraFullCalls = allowExtraRetries ? extraCallBudget(params.type) : 0;
  let remainingExtraFullCalls = maxExtraFullCalls;
  // The ceiling every later call uses: doubled once the first answer was truncated.
  let effectiveMaxTokens = params.maxTokens;

  if (response.truncated) {
    if (remainingExtraFullCalls === 0) throw new AiJobFailure(AI_JOB_ERRORS.cvTooLong);
    remainingExtraFullCalls -= 1;
    effectiveMaxTokens = params.maxTokens * 2;
    console.warn(`[aiJob] ${params.type}: truncated at ${params.maxTokens}, retrying with ${effectiveMaxTokens}`);
    response = await callModel(effectiveMaxTokens, { isReroll: true });
    if (response.truncated) {
      throw new AiJobFailure(AI_JOB_ERRORS.cvTooLong);
    }
  }

  const extractToolInput = (provided: ProviderResponse): Record<string, unknown> => {
    if (!provided.toolInput) throw new MalformedToolOutputError('No tool payload in response');
    return provided.toolInput;
  };

  /** Reject a payload that does not match `shape`; one that passes has the validator's type. */
  const assertShape = <V extends GenericValidator>(shape: V, payload: Record<string, unknown>): Infer<V> => {
    const errors = validateAgainstConvex(shape, payload);
    if (errors.length > 0) throw new UnsavableOutputError(formatShapeErrors(errors));
    return payload as Infer<V>;
  };

  /** Reject a payload the save mutation would reject. */
  const assertSavable = (payload: Record<string, unknown>): Record<string, unknown> => {
    const shape = SAVE_SHAPE_BY_TYPE[params.type as keyof typeof SAVE_SHAPE_BY_TYPE];
    return shape ? assertShape(shape, payload) : payload;
  };

  /** A savable earlier answer to keep if a correction retry fails (salary width). */
  let savableFallback: Record<string, unknown> | undefined;

  const normalizeToolInput = (input: Record<string, unknown>): Record<string, unknown> => {
    try {
      if (params.type === 'cvRoast') {
        // The prompt is the record of what was asked; the job's own locale wins
        // when the row carries one (the sync MCP path has no row).
        const source = decodeCvRoastPrompt(params);
        const locale = params.persistContext?.feature === 'cvRoast' ? params.persistContext.locale : undefined;
        const validated = validateCvRoastOutput(
          input,
          { ...source, ...(isLocale(locale) && { locale }) },
          {
            // Give the model its correction attempt first. If the final
            // response still invents facts only inside optional copy-ready
            // carriers, drop those carriers rather than losing the whole
            // analysis. Required fields and every other invariant still fail.
            unsupportedSourceClaims: remainingExtraFullCalls === 0 ? 'drop' : 'reject',
          },
        );
        // Normalized to the saved row's shape here, so the live result is what gets saved.
        return sanitizeCvRoastAnalysis(assertShape(cvRoastOutputValidator, validated));
      }
      if (params.type === 'resumeBuilder') {
        return assertSavable(
          validateResumeBuilderGrounding(
            normalizeResumeBuilderOutput(input),
            decodeResumeBuilderPrompt(params.userMessage),
          ),
        );
      }
      if (params.type === 'resumeExtract') {
        // The strict tool emits "" for unknown scalars; the document stores them as
        // absent, so normalize before the shape check sees the payload.
        return assertSavable(normalizeResumeDocumentContent(unescapePromptMarkupDeep(input)));
      }
      if (params.type === 'resumeAssist') {
        // Per-proposal gate: ungrounded proposals are dropped, not shown and not
        // charged; only an empty survivor set re-enters the correction loop.
        return assertSavable({ ...validateResumeAssistOutput(input, params.userMessage) });
      }
      if (params.type === 'resumeQuestions') {
        // Never throws on content: an empty list is a valid answer ("nothing to ask").
        return assertSavable({ ...validateResumeQuestionsOutput(input, params.userMessage) });
      }
      if (params.type === 'linkedin') {
        const context = params.persistContext?.feature === 'linkedin' ? params.persistContext : undefined;
        // The sanitizer fills defaults, so the raw required fields are checked first.
        const missing = missingLinkedInFields(input, { hasImages: context?.hasImages ?? false });
        if (missing.length > 0) throw new UnsavableOutputError(`missing ${missing.join(', ')}`);
        assertSavable(prepareLinkedInAnalysisForSave(input, { hasImages: context?.hasImages ?? false, ...context }));
        // The live view and the PDF read this raw result: drop the unseen photo
        // and banner sections here too, so they match the saved review.
        return Array.isArray(input.sections)
          ? { ...input, sections: dropUnseenVisualSections(input.sections, context?.hasImages ?? false) }
          : input;
      }
      if (params.type === 'jobFit') {
        // Shape first, then derive the score the row will store, so the live view
        // shows what is saved (jobFitResults.insertJobFitResult derives it too).
        return deriveJobFitScore(assertShape(jobFitOutputValidator, input));
      }
      if (params.type === 'mockInterviewVoice') {
        return assertSavable(validateVoiceInterviewAnalysis(input, params.userMessage));
      }
      if (params.type === 'salary') {
        // Clamped here rather than after the loop so the shape check sees exactly
        // what will be saved, and so a salary payload that would not persist gets
        // the same correction retry as every other feature.
        if (remainingExtraFullCalls > 0 && isBaseRangeTooWide(input)) {
          // Keep the clamped answer: if the narrower retry fails or is unsavable,
          // the user still gets this one, as before the retry existed.
          try {
            savableFallback = assertSavable(clampSalaryRanges(input, params.salaryContext?.payPeriod));
          } catch {
            // Not savable either: nothing to fall back to.
          }
          throw new Error(
            'baseRange is wider than high/low = 1.30. Return a narrower base range and restate every figure in negotiationTips, marketContext and narrative inside it.',
          );
        }
        return assertSavable(clampSalaryRanges(input, params.salaryContext?.payPeriod));
      }
      return assertSavable(input);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // The reason (with excerpts) is only fed back to the model as a correction
      // hint; the log line must stay free of generated career text.
      const summary = describeToolOutputRejection(error);
      console.warn(`[aiJob] ${params.type} rejected tool output: ${summary}`);
      throw new MalformedToolOutputError(reason, summary);
    }
  };

  let result: Record<string, unknown> | undefined;
  const rejectedAttempts: string[] = [];

  while (!result) {
    try {
      result = normalizeToolInput(extractToolInput(response));
    } catch (error) {
      if (!(error instanceof MalformedToolOutputError)) throw error;
      rejectedAttempts.push(`${model}: ${error.summary}`);
      if (remainingExtraFullCalls === 0) {
        if (savableFallback) {
          result = savableFallback;
          break;
        }
        error.attempts.push(...rejectedAttempts);
        throw error;
      }
      const retryNumber = maxExtraFullCalls - remainingExtraFullCalls + 1;
      remainingExtraFullCalls -= 1;
      console.warn(
        `[aiJob] ${params.type}: ${model} returned malformed tool output, retrying (${retryNumber}/${maxExtraFullCalls})`,
      );
      try {
        response = await callModel(effectiveMaxTokens, { correctionReason: error.reason, isReroll: true });
      } catch (callError) {
        // A failed retry (429, 5xx, timeout) keeps a saved earlier answer when there is one.
        if (!savableFallback) throw callError;
        console.warn(
          `[aiJob] ${params.type}: retry call failed (${callError instanceof Error ? callError.name : 'error'}), keeping the clamped answer`,
        );
        result = savableFallback;
        break;
      }
      // With calls left, a truncated correction is just another rejected answer:
      // the loop asks again. With none left it is the same too-long answer as a
      // truncated first reply, not malformed output; a saved earlier answer still wins.
      if (response.truncated && remainingExtraFullCalls === 0) {
        if (!savableFallback) throw new AiJobFailure(AI_JOB_ERRORS.cvTooLong);
        result = savableFallback;
      }
    }
  }

  if (!result) throw new AiJobFailure(AI_JOB_ERRORS.malformedToolOutput);

  return { result, modelUsed: model };
}

/**
 * Screenshots live in Convex Storage, not on the job row: fetch them back so
 * they can be prepended, which is the state the A/B harness measures inline. A
 * file deleted since upload, or one Storage cannot serve, is skipped so the
 * analysis degrades instead of the job failing; once the shared budget is
 * spent the remaining files are skipped too.
 */
async function fetchStoredImages(ctx: ActionCtx, storageIds: Id<'_storage'>[]): Promise<ContentPart[]> {
  const deadline = AbortSignal.timeout(IMAGE_FETCH_BUDGET_MS);
  const images: ContentPart[] = [];
  for (const storageId of storageIds) {
    if (deadline.aborted) break;
    const url = await ctx.storage.getUrl(storageId);
    if (!url) continue;
    try {
      const response = await fetch(url, { signal: deadline });
      if (!response.ok) continue;
      const buffer = await response.arrayBuffer();
      images.push({
        type: 'image',
        mediaType: response.headers.get('content-type') || 'image/jpeg',
        base64: Buffer.from(buffer).toString('base64'),
      });
    } catch (error) {
      console.warn('[aiJob] screenshot skipped:', error instanceof Error ? error.name : 'unknown');
    }
  }
  return images;
}

export const processJob = internalAction({
  args: { jobId: v.id('aiJobs') },
  handler: async (ctx, { jobId }) => {
    const job = await ctx.runQuery(internal.aiJobs.getJob, { jobId });
    if (!job || job.status !== 'pending') return;

    const started = await ctx.runMutation(internal.aiJobs.updateStatus, {
      jobId,
      status: 'processing',
    });
    // Failed by the watchdog (or started by another run) since the read above.
    if (!started) return;

    // Every provider response is tallied as it arrives, so a job that fails
    // after paid calls still records what it cost.
    const tally = createUsageTally();
    try {
      const leadingContent = job.imageStorageIds ? await fetchStoredImages(ctx, job.imageStorageIds) : [];

      const { result, modelUsed } = await executeAiCall(job, { leadingContent, onUsage: tally.add });

      await ctx.runMutation(internal.aiJobs.completeJob, {
        jobId,
        result,
        modelUsed,
        usage: tally.totals,
      });
    } catch (err) {
      // `error` is returned to the client by aiJobs.getStatus, so it must be a
      // stable code, never the provider's message (which can echo request
      // bodies or internal identifiers). The raw text stays in errorDetail.
      const { code, detail } = failureOf(err);
      console.error(`[aiJob] ${job.type} failed:`, code, detail ?? '');
      await ctx.runMutation(internal.aiJobs.failJob, {
        jobId,
        error: code,
        errorDetail: detail,
        ...(tally.totals.inputTokens + tally.totals.outputTokens > 0 && { usage: tally.totals }),
      });
    }
  },
});

const syncCallParamsValidator = v.object({
  type: v.string(),
  systemPrompt: v.string(),
  userMessage: v.string(),
  toolDefinition: v.string(),
  toolChoiceType: v.string(),
  toolChoiceName: v.optional(v.string()),
  model: v.string(),
  // Ignored: kept so a caller still sending it is not refused.
  fallbackModel: v.optional(v.string()),
  maxTokens: v.number(),
  temperature: v.number(),
  salaryContext: v.optional(salaryJobContextValidator),
});

/**
 * One metered sync call: the failed-attempt cap first (as
 * aiJobs.create), then the bounded call, with its usage in the ledger success
 * or failure (no job row carries it) and a failure counted toward
 * the cap unless the kill switch caused it.
 */
async function runMeteredSyncCall(
  ctx: ActionCtx,
  userId: Id<'users'> | undefined,
  params: Infer<typeof syncCallParamsValidator>,
): Promise<{ result: Record<string, unknown>; modelUsed: string }> {
  if (userId) await ctx.runQuery(internal.aiJobs.checkFailedAttemptCap, { userId });
  const tally = createUsageTally();
  try {
    return await executeSyncAiCall(params, { onUsage: tally.add });
  } catch (error) {
    if (userId && !isAiDisabledError(error)) {
      await ctx.runMutation(internal.aiJobs.recordSyncFailure, { userId }).catch(() => undefined);
    }
    throw error;
  } finally {
    // Best effort: a ledger write must never replace the call's own outcome.
    if (tally.totals.inputTokens + tally.totals.outputTokens > 0) {
      await ctx.runMutation(internal.aiSpend.recordUsage, { userId, usage: tally.totals }).catch((error) => {
        console.error('[aiJob] sync usage not recorded:', error instanceof Error ? error.message : 'unknown');
      });
    }
  }
}

/**
 * A run_* tool of the user MCP, inline: one bounded call, and its result
 * persisted in Convex through the same feature-row path as a background job
 * (`aiJobSync.persistResult`), which admits the use and cuts a Free-plan
 * account's result to its preview. Returns the row id and what the tool may
 * show. Text only: the MCP tools never send images.
 *
 * The MCP route calls as the token's user (impersonated identity), so the user
 * is derived here, never taken from the arguments.
 */
export const runSyncAndSave = internalAction({
  args: { params: syncCallParamsValidator, persistContext: syncPersistContextValidator },
  returns: v.object({
    result: v.any(),
    modelUsed: v.string(),
    resultId: v.string(),
    jobApplicationId: v.optional(v.id('jobApplications')),
  }),
  handler: async (
    ctx,
    { params, persistContext },
  ): Promise<{ result: unknown; modelUsed: string; resultId: string; jobApplicationId?: Id<'jobApplications'> }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error('Not authenticated');
    if (params.type !== persistContext.feature) throw new Error('persistContext does not match the job type');
    const { result, modelUsed } = await runMeteredSyncCall(ctx, userId, params);
    const saved = await ctx.runMutation(internal.aiJobSync.persistResult, {
      persistContext,
      salaryContext: params.salaryContext,
      result,
      modelUsed,
    });
    return { ...saved, modelUsed };
  },
});

/**
 * The inline call without persistence, for a caller deployed before
 * `runSyncAndSave`: the raw result, cut to the preview for a Free-plan
 * account, for that caller to hand to the feature's `saveForUser`.
 */
export const runSync = internalAction({
  args: { params: syncCallParamsValidator },
  returns: v.object({ result: v.any(), modelUsed: v.string() }),
  handler: async (ctx, { params }): Promise<{ result: unknown; modelUsed: string }> => {
    const userId = (await getAuthUserId(ctx)) ?? undefined;
    const { result, modelUsed } = await runMeteredSyncCall(ctx, userId, params);
    const type = params.type;
    const freePreview: boolean =
      userId !== undefined &&
      isFreePreviewJobType(type) &&
      (await ctx.runQuery(internal.aiJobs.isFreePreviewUser, { userId, feature: type }));
    return { result: freePreview ? withFreePreview(type, result) : result, modelUsed };
  },
});

/** One-attempt AI call that fits inside the user-MCP route's 60-second deadline. */
export function executeSyncAiCall(
  params: AiCallParams,
  options: Pick<AiCallOptions, 'adapter' | 'onUsage'> = {},
): Promise<{ result: Record<string, unknown>; modelUsed: string }> {
  return executeAiCall(params, {
    perCallTimeoutMs: SYNC_PER_CALL_TIMEOUT_MS,
    allowExtraRetries: false,
    maxSdkRetries: 0,
    ...options,
  });
}
