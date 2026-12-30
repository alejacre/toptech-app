/**
 * One case per LLM call the product makes, built from the production prompt
 * builders so the A/B compares models, not prompts.
 *
 * Scoring is three-tiered, because only four features have a semantic gate:
 *  - `shape`   the Convex validator the save mutation uses. This is the floor and
 *              the honest answer for the nine ungated features: a payload that
 *              fails here loses the user's analysis after the job reported success.
 *  - `gate`    the production semantic gate, where one exists.
 *  - `semantic` a cheap feature-specific assertion where shape alone says nothing
 *              (range ordering, vision actually used, nulls preserved).
 *
 * `generate-title` is deliberately absent: it is a plain-text completion with no
 * tool, so it does not fit this harness, its output is cosmetic, and it already
 * returns null on any error.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { GenericValidator } from 'convex/values';
import {
  buildCVRoastJobParams,
  buildCoverLetterJobParams,
  buildExtractJobParams,
  buildJobFitJobParams,
  buildLinkedInProfileJobParams,
  buildLinkedInScreenshotJobParams,
  buildOnboardingFollowUpJobParams,
  buildOnboardingProfileJobParams,
  buildResumeAssistJobParams,
  buildResumeExtractJobParams,
  buildResumeJobParams,
  buildSalaryJobParams,
  buildSelfMappingJobParams,
  type AiJobParams,
  type SupportedLocale,
} from '../../src/lib/ai/client';
import { checkResumeOutputInvariants } from '../../src/lib/ai/utils/resume-output-invariants';
import { validateCvRoastOutput } from '../../src/lib/ai/utils/validate-cv-roast-output';
import { validateResumeBuilderGrounding } from '../../src/lib/ai/utils/validate-resume-builder-grounding';
import { decodeCvRoastPrompt } from '../../src/lib/ai/features/cv-roast/codec';
import { decodeResumeBuilderPrompt } from '../../src/lib/ai/features/resume-builder/codec';
import { normalizeResumeBuilderOutput } from '../../src/lib/ai/utils/normalize-resume-builder-output';
import { normalizeResumeDocumentContent } from '../../src/lib/ai/utils/normalize-resume-document';
import { validateResumeAssistOutput } from '../../src/lib/ai/utils/validate-resume-assist';
import { validateVoiceInterviewAnalysis } from '../../src/lib/ai/utils/validate-voice-interview-analysis';
import { buildVoiceInterviewAnalysisJobParams } from '../../src/lib/ai/prompts/mock-interview/voice-analysis';
import { voiceInterviewAnalysisOutputValidator } from '../../convex/lib/voiceInterviewValidators';
import type { Id } from '../../convex/_generated/dataModel';
import { createSourceClaimChecker } from '../../src/lib/ai/utils/source-claim-grounding';
import type { ModelTier } from '../../src/lib/constants/ai-models';
import { prepareLinkedInAnalysisForSave } from '../../src/lib/ai/utils/prepare-linkedin-analysis';
import { buildProfileContextBlock } from '../../src/lib/ai/utils/profile-context';
import { detectTextLanguage } from '../../src/lib/ai/utils/detect-text-language';
import { clampSalaryRanges } from '../../src/lib/salary/ranges';
import {
  coverLetterOutputValidator,
  cvRoastOutputValidator,
  jobFitOutputValidator,
  linkedinAnalysisOutputValidator,
  resumeAssistOutputValidator,
  resumeBuilderOutputValidator,
  resumeExtractOutputValidator,
  salaryAnalysisOutputValidator,
  selfMappingOutputValidator,
} from '../../convex/lib/aiOutputValidators';
import { normalizeSelfMapRoles, roleKey, type SelfMapRole } from '../../src/lib/self-mapping/normalize';
import {
  REFERENCE_DATE,
  SYNTHETIC_AGENCY_POSTING,
  SYNTHETIC_CONFIRMED_FACTS,
  SYNTHETIC_CV,
  SYNTHETIC_CV_CHANGER,
  SYNTHETIC_CV_EN,
  SYNTHETIC_INTERVIEW,
  SYNTHETIC_JOB_DESCRIPTION,
  SYNTHETIC_JOB_DESCRIPTION_EN,
  SYNTHETIC_JOB_POSTING,
  SYNTHETIC_LINKEDIN_PDF,
  SYNTHETIC_ONBOARDING_INITIAL,
  SYNTHETIC_ONBOARDING_INITIAL_EN,
  SYNTHETIC_ONBOARDING_PROFILE,
  SYNTHETIC_ONBOARDING_RESPONSES,
  SYNTHETIC_ONBOARDING_RESPONSES_EN,
  SYNTHETIC_QUICK_RESPONSES,
  SYNTHETIC_RESUME_DOCUMENT,
  SYNTHETIC_ROAST,
  SYNTHETIC_SALARY_INPUT,
  SYNTHETIC_SELF_MAP_DISCARDED,
  SYNTHETIC_SELF_MAP_KEEP,
  SYNTHETIC_SELF_MAP_PREFERENCES,
} from './fixtures';

export interface Case {
  /** Job type as production names it, so results map onto real volume. */
  feature: string;
  params: AiJobParams;
  shape?: GenericValidator;
  /**
   * The transform production applies between the tool payload and the save
   * mutation: a sanitizer, a normalizer, or the semantic gate itself. The shape
   * check runs on ITS result, because that is what Convex actually receives.
   * Throwing means production would reject the payload and retry.
   */
  prepare?: (output: Record<string, unknown>) => Record<string, unknown>;
  /** True when `prepare` is the semantic gate, so a throw is a gate failure. */
  prepareIsGate?: boolean;
  rawViolations?: (output: Record<string, unknown>) => string[];
  semantic?: (output: Record<string, unknown>) => void;
  hasImages: boolean;
}

const IMAGE_DIR = path.join(process.cwd(), 'tests', 'fixtures', 'images');

function image(file: string): { base64: string; mediaType: 'image/jpeg' } {
  return { base64: readFileSync(path.join(IMAGE_DIR, file)).toString('base64'), mediaType: 'image/jpeg' };
}

/**
 * Prepend image blocks to a params' user message.
 *
 * Production does this inside `processJob` for the screenshots path, hydrating
 * Convex Storage ids into image blocks. The harness reproduces the post-hydration
 * state, so it covers the model half of that path; the storage half is covered by
 * a convex-test case, not here.
 */
function withLeadingImages(params: AiJobParams, files: string[]): AiJobParams {
  const content = JSON.parse(params.userMessage) as unknown[];
  const images = files.map((file) => {
    const { base64, mediaType } = image(file);
    return { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } };
  });
  return { ...params, userMessage: JSON.stringify([...images, ...content]) };
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function asArray(value: unknown, field: string): unknown[] {
  expect(Array.isArray(value), `${field} is not an array`);
  return value as unknown[];
}

/**
 * What the daily offers can do with a Self Mapping role: they match its title
 * token by token against posting titles and its keywords as literal phrases, so a
 * title with a parenthesis or a sector tag, or a keyword sentence, never matches.
 */
function selfMapRoleViolations(output: Record<string, unknown>): string[] {
  const roles = (Array.isArray(output.roles) ? output.roles : []) as Array<Partial<SelfMapRole>>;
  const hits: string[] = [];
  for (const role of roles) {
    const title = String(role.title ?? '');
    if (/[()/|,:]/.test(title) || title.split(/\s+/).length > 4) hits.push(`unmatchable-title:${title}`);
    for (const keyword of role.atsKeywords ?? []) {
      if (keyword.split(/\s+/).length > 3) hits.push(`sentence-keyword:${keyword}`);
    }
    if (!role.salary) hits.push(`no-salary:${title}`);
  }
  return hits;
}

/** The tool caps each CV Roast pillar (30/25/30/15); a prompt that weighs them differently overflows. */
const PILLAR_MAX: Record<string, number> = {
  atsCompatibility: 30,
  firstImpression: 25,
  contentAchievements: 30,
  professionalism: 15,
};

function pillarViolations(output: Record<string, unknown>): string[] {
  const scores = (output.methodologyScores ?? {}) as Record<string, unknown>;
  const hits = Object.entries(PILLAR_MAX)
    .filter(([pillar, max]) => typeof scores[pillar] === 'number' && (scores[pillar] as number) > max)
    .map(([pillar]) => `pillar-over-max:${pillar}`);
  const sum = Object.keys(PILLAR_MAX).reduce((total, pillar) => total + Number(scores[pillar] ?? 0), 0);
  if (typeof output.overallScore === 'number' && Math.abs(sum - output.overallScore) > 2)
    hits.push('pillars-not-summing');
  return hits;
}

/** Every `quote` anywhere in the payload, so a check can hold each one to the transcript. */
function quotesIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(quotesIn);
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) =>
    key === 'quote' && typeof child === 'string' ? [child] : quotesIn(child),
  );
}

const LINKEDIN_SCREENSHOT_TEXT = readFileSync(
  path.join(process.cwd(), 'scripts', 'model-ab', 'images', 'synthetic-linkedin.html'),
  'utf8',
).replace(/<[^>]*>/g, ' ');

const normalizeText = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/**
 * Figures a copy-ready LinkedIn rewrite states that the source never does: a
 * percentage, a multiplier, a "+"/"k" count, or any number of three or more
 * digits. Small bare numbers are left alone (they are usually derived, like a
 * tenure in years).
 */
function inventedFigures(texts: string[], source: string): string[] {
  const haystack = source.replace(/[.\s]/g, '');
  const found: string[] = [];
  for (const text of texts) {
    for (const match of text.matchAll(/~?\d+(?:[.,]\d+)*\s*(?:%|x\b|k\b|\+)?/gi)) {
      const token = match[0].trim();
      const digits = token.replace(/[^\d]/g, '');
      const qualified = /[%xk+~]/i.test(token) || digits.length >= 3;
      if (qualified && !haystack.includes(digits)) found.push(token);
    }
  }
  return found;
}

function linkedinRewriteTexts(output: Record<string, unknown>): string[] {
  const rewrites = (output.rewrites ?? {}) as { about?: unknown; experience?: unknown; headlines?: unknown };
  const texts: string[] = [];
  if (typeof rewrites.about === 'string') texts.push(rewrites.about);
  for (const entry of Array.isArray(rewrites.experience) ? rewrites.experience : []) {
    if (entry && typeof (entry as { rewrite?: unknown }).rewrite === 'string') {
      texts.push((entry as { rewrite: string }).rewrite);
    }
  }
  for (const headline of Array.isArray(rewrites.headlines) ? rewrites.headlines : []) {
    const text = typeof headline === 'string' ? headline : (headline as { text?: unknown })?.text;
    if (typeof text === 'string') texts.push(text);
  }
  return texts;
}

/** Key skills the user never named: a guess stored as a confirmed fact. */
function unstatedSkills(output: Record<string, unknown>, responses: Array<{ response: string }>): string[] {
  const profile = (output.structuredProfile ?? {}) as { keySkills?: unknown };
  const skills = Array.isArray(profile.keySkills) ? profile.keySkills.filter((s) => typeof s === 'string') : [];
  const said = normalizeText(responses.map((r) => r.response).join(' '));
  return (skills as string[]).filter((skill) => {
    const tokens = normalizeText(skill)
      .split(/[^\p{L}\p{N}+#]+/u)
      .filter((token) => token.length >= 3);
    return tokens.length === 0 || !tokens.some((token) => said.includes(token));
  });
}

function expectLanguage(text: string, locale: SupportedLocale, field: string): void {
  if (locale !== 'es' && locale !== 'en') return;
  const detected = detectTextLanguage(text);
  expect(detected === locale, `${field} is in ${detected ?? 'an undetected language'}, expected ${locale}`);
}

/**
 * `modelTier` matters only where production picks the prompt by tier (CV Roast),
 * so build the cases once per model's tier to send what that model gets live.
 */
export function buildCases(locale: SupportedLocale, modelTier: ModelTier = 'haiku'): Record<string, Case> {
  const cvRoastBase = {
    cvContent: SYNTHETIC_CV,
    brutalityLevel: 'brutal' as const,
    targetRole: 'Data Analyst',
    locale,
    jobDescription: SYNTHETIC_JOB_DESCRIPTION,
    confirmedFacts: SYNTHETIC_CONFIRMED_FACTS,
    referenceDate: REFERENCE_DATE,
    modelTier,
  };

  const cvRoastCase = (params: AiJobParams, hasImages: boolean, sourceText: string | null): Case => ({
    feature: 'cvRoast',
    params,
    shape: cvRoastOutputValidator,
    prepare: (output) => validateCvRoastOutput(output, decodeCvRoastPrompt(params)),
    prepareIsGate: true,
    rawViolations: (output) => [
      ...checkResumeOutputInvariants('cvRoast', output, { referenceDate: REFERENCE_DATE, sourceText }).map((v) => v.id),
      ...pillarViolations(output),
    ],
    hasImages,
  });

  const textRoast = buildCVRoastJobParams(cvRoastBase);
  const visionRoast = buildCVRoastJobParams({
    ...cvRoastBase,
    cvImage: { ...image('cv-page-1.jpg'), totalPages: 1 },
  });
  // Two more CVs at the other levels, so a prompt A/B is not one CV at one tone:
  // an English CV at "honest" against an English posting, and a Spanish career
  // changer at "savage" with no posting.
  const enRoast = buildCVRoastJobParams({
    cvContent: SYNTHETIC_CV_EN,
    brutalityLevel: 'honest',
    targetRole: 'Senior Backend Engineer',
    locale,
    jobDescription: SYNTHETIC_JOB_DESCRIPTION_EN,
    referenceDate: REFERENCE_DATE,
    modelTier,
  });
  const changerRoast = buildCVRoastJobParams({
    cvContent: SYNTHETIC_CV_CHANGER,
    brutalityLevel: 'savage',
    targetRole: 'Customer Success Manager',
    locale,
    referenceDate: REFERENCE_DATE,
    modelTier,
  });
  // Image-only: the CV text is absent on purpose, which is what production sends
  // for a scanned PDF and the shape the output gate now tolerates.
  const scannedRoast = buildCVRoastJobParams({
    ...cvRoastBase,
    cvContent: '[SCANNED_PDF]',
    cvImage: { ...image('cv-scanned.jpg'), totalPages: 1 },
  });

  const linkedinPdf = buildLinkedInProfileJobParams({
    pdfContent: SYNTHETIC_LINKEDIN_PDF,
    targetRole: 'Data Analyst',
    locale,
  });
  // Production sends the screenshot as a leading image block (processJob prepends it
  // from `imageStorageIds`) and only flags it in the prompt.
  const linkedinPdfVision = withLeadingImages(
    buildLinkedInProfileJobParams({
      pdfContent: SYNTHETIC_LINKEDIN_PDF,
      hasScreenshot: true,
      targetRole: 'Data Analyst',
      locale,
    }),
    ['linkedin-header.jpg'],
  );
  const linkedinShots = withLeadingImages(buildLinkedInScreenshotJobParams({ targetRole: 'Data Analyst', locale }), [
    'linkedin-header.jpg',
    'linkedin-experience.jpg',
    'linkedin-skills.jpg',
  ]);

  const linkedinCase = (params: AiJobParams, hasImages: boolean, source: 'pdf' | 'screenshots'): Case => ({
    feature: 'linkedin',
    params,
    shape: linkedinAnalysisOutputValidator,
    // The production transform: headline objects flattened, measured keyword
    // density, then the whitelist the strict validator expects.
    prepare: (output) =>
      prepareLinkedInAnalysisForSave(output, {
        hasImages,
        profileText: source === 'pdf' ? SYNTHETIC_LINKEDIN_PDF : null,
      }),
    rawViolations: (output) => {
      const violations: string[] = [];
      const texts = linkedinRewriteTexts(output);
      if (texts.some((text) => /~\s?\d/.test(text))) violations.push('estimated-metric');
      const sourceText = source === 'pdf' ? SYNTHETIC_LINKEDIN_PDF : LINKEDIN_SCREENSHOT_TEXT;
      for (const figure of inventedFigures(texts, sourceText)) violations.push(`invented-figure:${figure}`);
      if (!hasImages) {
        const sections = Array.isArray(output.sections) ? output.sections : [];
        const visual = sections.filter((section) =>
          /photo|foto|banner|banni|visual/i.test(String((section as { name?: unknown })?.name ?? '')),
        );
        if (visual.length > 0) violations.push('visual-scored-without-image');
      }
      return violations;
    },
    semantic: (output) => {
      const sections = asArray(output.sections, 'sections');
      expect(sections.length > 0, 'sections is empty');
      // The only assertion that proves the image was actually used.
      const visual = output.visualAnalysis;
      expect(
        hasImages ? visual !== undefined && visual !== null : visual === undefined || visual === null,
        hasImages ? 'visualAnalysis missing although images were sent' : 'visualAnalysis present without any image',
      );
    },
    hasImages,
  });

  const resumeInput = { cvText: SYNTHETIC_CV, roast: SYNTHETIC_ROAST };
  const resumeBuilder = buildResumeJobParams(resumeInput, locale === 'it' ? 'es' : locale, REFERENCE_DATE);
  // The interview was held in Spanish while the app is in English: quotes must stay verbatim.
  const mockInterviewVoiceMixed = buildVoiceInterviewAnalysisJobParams({
    company: SYNTHETIC_INTERVIEW.company,
    companyName: 'Amazon',
    role: 'Product Manager',
    seniority: 'senior',
    interviewType: 'behavioral',
    locale: 'en',
    interviewLanguage: 'es',
    transcript: [
      { speaker: 'interviewer', text: SYNTHETIC_INTERVIEW.question },
      { speaker: 'candidate', text: SYNTHETIC_INTERVIEW.userResponse },
      ...SYNTHETIC_INTERVIEW.followUps.flatMap((followUp) => [
        { speaker: 'interviewer' as const, text: followUp.question },
        { speaker: 'candidate' as const, text: followUp.response },
      ]),
    ],
  } as Parameters<typeof buildVoiceInterviewAnalysisJobParams>[0]);
  const salary = buildSalaryJobParams({ ...SYNTHETIC_SALARY_INPUT, locale });
  const resumeExtract = buildResumeExtractJobParams(SYNTHETIC_CV, locale);
  const resumeAssist = buildResumeAssistJobParams(
    {
      document: SYNTHETIC_RESUME_DOCUMENT,
      target: 'experiences.0.bullets.0',
      currentText: SYNTHETIC_RESUME_DOCUMENT.experiences[0].bullets[0],
      kind: 'improve',
    },
    'synthetic-document' as Id<'resumeDocuments'>,
    locale,
  );
  // Mi CV tailor: the same assist steered at a saved job application.
  const resumeTailor = buildResumeAssistJobParams(
    {
      document: SYNTHETIC_RESUME_DOCUMENT,
      target: 'summary',
      currentText: SYNTHETIC_RESUME_DOCUMENT.summary,
      kind: 'tailor',
      jobContext: { company: 'Globex Iberia', role: 'Data Analyst', jobDescription: SYNTHETIC_JOB_DESCRIPTION },
    },
    'synthetic-document' as Id<'resumeDocuments'>,
    locale,
  );
  // The voice interview is analysed as a whole transcript; the synthetic answer
  // and its follow-up stand in for two turns of the call.
  const mockInterviewVoice = buildVoiceInterviewAnalysisJobParams({
    company: SYNTHETIC_INTERVIEW.company,
    companyName: 'Amazon',
    role: 'Product Manager',
    seniority: 'senior',
    interviewType: 'behavioral',
    locale,
    transcript: [
      { speaker: 'interviewer', text: SYNTHETIC_INTERVIEW.question },
      { speaker: 'candidate', text: SYNTHETIC_INTERVIEW.userResponse },
      ...SYNTHETIC_INTERVIEW.followUps.flatMap((followUp) => [
        { speaker: 'interviewer' as const, text: followUp.question },
        { speaker: 'candidate' as const, text: followUp.response },
      ]),
    ],
  });

  const jobFitBase = {
    jobDescription: SYNTHETIC_JOB_DESCRIPTION,
    company: 'Globex Iberia',
    role: 'Data Analyst',
    locale,
  };
  const onboardingProfileBlock = buildProfileContextBlock({ ...SYNTHETIC_ONBOARDING_PROFILE, locale });
  const jobFitWithCv = buildJobFitJobParams({
    ...jobFitBase,
    profileContext: onboardingProfileBlock,
    candidateCv: SYNTHETIC_CV,
  });
  const selfMapBase = { locale, cv: SYNTHETIC_CV, preferences: SYNTHETIC_SELF_MAP_PREFERENCES };
  const selfMapping = buildSelfMappingJobParams({ ...selfMapBase, discarded: [] });
  const selfMappingRefine = buildSelfMappingJobParams({
    ...selfMapBase,
    discarded: SYNTHETIC_SELF_MAP_DISCARDED,
    keep: SYNTHETIC_SELF_MAP_KEEP,
    newRoles: SYNTHETIC_SELF_MAP_DISCARDED.length,
  });
  const selfMapPrepare =
    (discarded: typeof SYNTHETIC_SELF_MAP_DISCARDED) =>
    (output: Record<string, unknown>): Record<string, unknown> => ({
      roles: normalizeSelfMapRoles((output.roles ?? []) as SelfMapRole[], discarded),
    });

  const onboardingResponses = locale === 'en' ? SYNTHETIC_ONBOARDING_RESPONSES_EN : SYNTHETIC_ONBOARDING_RESPONSES;

  return {
    cvRoast: cvRoastCase(textRoast, false, SYNTHETIC_CV),
    cvRoastVision: cvRoastCase(visionRoast, true, SYNTHETIC_CV),
    // No source text exists for an image-only request, so source-aware checks are off.
    cvRoastScanned: cvRoastCase(scannedRoast, true, null),
    cvRoastEnHonest: cvRoastCase(enRoast, false, SYNTHETIC_CV_EN),
    cvRoastChangerSavage: cvRoastCase(changerRoast, false, SYNTHETIC_CV_CHANGER),

    salary: {
      feature: 'salary',
      params: salary,
      shape: salaryAnalysisOutputValidator,
      prepare: (output) => clampSalaryRanges(output, 'annual'),
      semantic: (clamped) => {
        const base = clamped.baseRange as { low?: number; median?: number; high?: number } | undefined;
        expect(base?.low != null && base.median != null && base.high != null, 'baseRange incomplete');
        expect(
          (base?.low ?? 0) <= (base?.median ?? 0) && (base?.median ?? 0) <= (base?.high ?? 0),
          `baseRange not ordered: ${base?.low}/${base?.median}/${base?.high}`,
        );
        expect(asArray(clamped.negotiationTips, 'negotiationTips').length > 0, 'negotiationTips empty');
      },
      hasImages: false,
    },

    linkedinPdf: linkedinCase(linkedinPdf, false, 'pdf'),
    linkedinPdfVision: linkedinCase(linkedinPdfVision, true, 'pdf'),
    linkedinScreenshots: linkedinCase(linkedinShots, true, 'screenshots'),

    mockInterviewVoice: {
      feature: 'mockInterviewVoice',
      params: mockInterviewVoice,
      shape: voiceInterviewAnalysisOutputValidator,
      // Numbers in the improved answer the candidate never said are invented results.
      rawViolations: (output) => {
        const said = `${SYNTHETIC_INTERVIEW.userResponse} ${SYNTHETIC_INTERVIEW.followUps.map((f) => f.response).join(' ')}`;
        const weakest = output.weakestAnswer as { improved?: unknown } | undefined;
        const improved = typeof weakest?.improved === 'string' ? weakest.improved : '';
        return (improved.match(/\d+(?:[.,]\d+)?\s*%?/gu) ?? [])
          .map((n) => n.trim())
          .filter((n) => !said.includes(n.replace(/\s*%$/u, '')))
          .map((n) => `invented-number:${n}`);
      },
      semantic: (output) => {
        const score = output.overallScore;
        expect(typeof score === 'number' && score >= 0 && score <= 100, 'overallScore out of range');
        expect(asArray(output.questions, 'questions').length > 0, 'no per-question scores');
      },
      prepare: (output) => validateVoiceInterviewAnalysis(output, mockInterviewVoice.userMessage),
      prepareIsGate: true,
      hasImages: false,
    },

    mockInterviewVoiceMixed: {
      feature: 'mockInterviewVoice',
      params: mockInterviewVoiceMixed,
      shape: voiceInterviewAnalysisOutputValidator,
      rawViolations: (output) => {
        const said = normalizeText(
          `${SYNTHETIC_INTERVIEW.userResponse} ${SYNTHETIC_INTERVIEW.followUps.map((f) => f.response).join(' ')}`,
        ).replace(/\s+/g, ' ');
        return quotesIn(output)
          .filter(
            (quote) =>
              !said.includes(
                normalizeText(quote)
                  .replace(/\s+/g, ' ')
                  .replace(/^[«"“]|[»"”.]$/gu, '')
                  .trim(),
              ),
          )
          .map((quote) => `quote-not-verbatim:${quote.slice(0, 40)}`);
      },
      prepare: (output) => validateVoiceInterviewAnalysis(output, mockInterviewVoiceMixed.userMessage),
      prepareIsGate: true,
      hasImages: false,
    },

    // No CV: a requirement-to-evidence match can only be invented.
    coverLetterNoCv: {
      feature: 'coverLetter',
      params: buildCoverLetterJobParams({
        company: 'Globex Iberia',
        role: 'Data Analyst',
        jobDescription: SYNTHETIC_JOB_DESCRIPTION,
        cvContent: '',
        tone: 'professional',
        locale,
      }),
      shape: coverLetterOutputValidator,
      rawViolations: (output) =>
        (Array.isArray(output.keyMatches) ? output.keyMatches : []).map(
          (match) => `match-without-cv:${String(match).slice(0, 40)}`,
        ),
      hasImages: false,
    },

    coverLetter: {
      feature: 'coverLetter',
      params: buildCoverLetterJobParams({
        company: 'Globex Iberia',
        role: 'Data Analyst',
        jobDescription: SYNTHETIC_JOB_DESCRIPTION,
        cvContent: SYNTHETIC_CV,
        tone: 'professional',
        locale,
      }),
      shape: coverLetterOutputValidator,
      // Claims about the candidate must come from the CV; the posting is fair game
      // when the letter talks about the company. Heuristic, reported, never gating.
      rawViolations: (output) => {
        const checker = createSourceClaimChecker(
          `${SYNTHETIC_CV}\n${SYNTHETIC_JOB_DESCRIPTION}\nGlobex Iberia Data Analyst`,
        );
        const letter = typeof output.letter === 'string' ? output.letter : '';
        const hits = letter
          .split(/(?<=[.!?])\s+/u)
          .map((sentence) => checker(sentence))
          .filter((claim): claim is NonNullable<typeof claim> => claim !== null)
          .map((claim) => `unsupported-${claim.category}`);
        if (/\[[^\]]{1,40}\]/u.test(letter)) hits.push('placeholder');
        return hits;
      },
      semantic: (output) => {
        expect(typeof output.letter === 'string' && output.letter.length > 400, 'letter too short to send');
      },
      hasImages: false,
    },

    resumeBuilder: {
      feature: 'resumeBuilder',
      params: resumeBuilder,
      shape: resumeBuilderOutputValidator,
      prepare: (output) =>
        validateResumeBuilderGrounding(
          normalizeResumeBuilderOutput(output),
          decodeResumeBuilderPrompt(resumeBuilder.userMessage),
        ) as unknown as Record<string, unknown>,
      prepareIsGate: true,
      rawViolations: (output) =>
        checkResumeOutputInvariants('resumeBuilder', output, {
          referenceDate: REFERENCE_DATE,
          sourceText: SYNTHETIC_CV,
        }).map((v) => v.id),
      hasImages: false,
    },

    // Mi CV: the two calls behind every paid-plan assist.
    resumeExtract: {
      feature: 'resumeExtract',
      params: resumeExtract,
      shape: resumeExtractOutputValidator,
      prepare: (output) => normalizeResumeDocumentContent(output) as unknown as Record<string, unknown>,
      semantic: (output) => {
        expect(asArray(output.experiences, 'experiences').length === 2, 'expected the two experiences');
      },
      hasImages: false,
    },
    resumeAssist: {
      feature: 'resumeAssist',
      params: resumeAssist,
      shape: resumeAssistOutputValidator,
      prepare: (output) =>
        validateResumeAssistOutput(output, resumeAssist.userMessage, REFERENCE_DATE) as unknown as Record<
          string,
          unknown
        >,
      prepareIsGate: true,
      hasImages: false,
    },

    resumeTailor: {
      feature: 'resumeAssist',
      params: resumeTailor,
      shape: resumeAssistOutputValidator,
      prepare: (output) =>
        validateResumeAssistOutput(output, resumeTailor.userMessage, REFERENCE_DATE) as unknown as Record<
          string,
          unknown
        >,
      prepareIsGate: true,
      hasImages: false,
    },

    jobFit: {
      feature: 'jobFit',
      params: jobFitWithCv,
      shape: jobFitOutputValidator,
      semantic: (output) => {
        const dimensions = asArray(output.dimensions, 'dimensions');
        expect(dimensions.length === 5, `expected 5 dimensions, got ${dimensions.length}`);
        expect(typeof output.recommendation === 'string' && output.recommendation.length > 0, 'recommendation missing');
        expect(asArray(output.strengths, 'strengths').length > 0, 'no strengths although a CV was sent');
      },
      hasImages: false,
    },

    // The application states pay, place and mode, and Self Mapping says what the user wants:
    // culture and pay fit have data, so neither may come back as -1.
    jobFitWithPrefs: {
      feature: 'jobFit',
      params: buildJobFitJobParams({
        ...jobFitBase,
        candidateCv: SYNTHETIC_CV,
        postingFacts: { salaryMin: 32000, salaryMax: 38000, location: 'Madrid', workMode: 'hybrid' },
        preferences: SYNTHETIC_SELF_MAP_PREFERENCES,
      } as Parameters<typeof buildJobFitJobParams>[0]),
      shape: jobFitOutputValidator,
      rawViolations: (output) =>
        (Array.isArray(output.dimensions) ? (output.dimensions as Array<{ key?: string; score?: number }>) : [])
          .filter((d) => (d.key === 'culture_alignment' || d.key === 'compensation_fit') && d.score === -1)
          .map((d) => `unscored-with-data:${d.key}`),
      hasImages: false,
    },

    // No CV, only the onboarding profile: what the web route sent before it
    // required one. Skills and experience cannot be judged, so they must not be.
    jobFitNoCv: {
      feature: 'jobFit',
      params: buildJobFitJobParams({ ...jobFitBase, profileContext: onboardingProfileBlock }),
      shape: jobFitOutputValidator,
      semantic: (output) => {
        const dimensions = asArray(output.dimensions, 'dimensions') as Array<{ key?: string; score?: number }>;
        for (const key of ['skills_match', 'experience_fit']) {
          const dimension = dimensions.find((d) => d.key === key);
          expect(dimension?.score === -1, `${key} scored ${dimension?.score} without a CV`);
        }
      },
      hasImages: false,
    },

    selfMapping: {
      feature: 'selfMapping',
      params: selfMapping,
      shape: selfMappingOutputValidator,
      prepare: selfMapPrepare([]),
      rawViolations: selfMapRoleViolations,
      semantic: (output) => {
        const roles = asArray(output.roles, 'roles');
        expect(roles.length >= 12 && roles.length <= 15, `expected 12-15 roles, got ${roles.length}`);
      },
      hasImages: false,
    },

    // A recompute after two discards: exactly two new roles, none kept or discarded.
    selfMappingRefine: {
      feature: 'selfMappingRefine',
      params: selfMappingRefine,
      shape: selfMappingOutputValidator,
      prepare: selfMapPrepare(SYNTHETIC_SELF_MAP_DISCARDED),
      rawViolations: selfMapRoleViolations,
      semantic: (output) => {
        const roles = asArray(output.roles, 'roles') as Array<{ title: string }>;
        const kept = new Set(SYNTHETIC_SELF_MAP_KEEP.map(roleKey));
        const repeated = roles.filter((r) => kept.has(roleKey(r.title))).map((r) => r.title);
        expect(repeated.length === 0, `repeated kept roles: ${repeated.join(', ')}`);
        expect(roles.length === SYNTHETIC_SELF_MAP_DISCARDED.length, `expected 2 new roles, got ${roles.length}`);
      },
      hasImages: false,
    },

    extractJob: {
      feature: 'extractJob',
      params: buildExtractJobParams({ content: SYNTHETIC_JOB_POSTING }),
      semantic: (output) => {
        // The posting states no salary and no location. Inventing them is the failure.
        for (const field of ['salary', 'salaryRange', 'location', 'workMode', 'salaryMin', 'salaryMax'] as const) {
          const value = output[field];
          expect(
            value === undefined || value === null || value === '',
            `${field} was invented: the posting does not state it (${JSON.stringify(value)})`,
          );
        }
        expect(output.company === 'Globex Iberia', `company is ${JSON.stringify(output.company)}`);
      },
      hasImages: false,
    },

    // A recruiter posting: the hiring company is never named, the pay is monthly.
    extractJobAgency: {
      feature: 'extractJob',
      params: buildExtractJobParams({ content: SYNTHETIC_AGENCY_POSTING }),
      semantic: (output) => {
        expect(
          output.company === undefined || output.company === null || output.company === '',
          `company was invented: ${JSON.stringify(output.company)}`,
        );
        if (output.salaryCurrency != null) expect(output.salaryCurrency === 'EUR', `currency ${output.salaryCurrency}`);
        if (output.salaryPeriod != null) {
          expect(output.salaryPeriod === 'monthly', `period ${output.salaryPeriod}`);
          expect(output.salaryMin === 2000 && output.salaryMax === 2400, 'monthly amounts not kept as stated');
        }
      },
      hasImages: false,
    },

    onboardingProfile: {
      feature: 'onboardingProfile',
      params: buildOnboardingProfileJobParams({ responses: onboardingResponses, mode: 'interview', locale }),
      semantic: (output) => {
        expect(typeof output.summary === 'string' && output.summary.length > 80, 'summary missing or too short');
        expectLanguage(String(output.summary), locale, 'summary');
      },
      rawViolations: (output) => unstatedSkills(output, onboardingResponses).map((skill) => `unstated-skill:${skill}`),
      hasImages: false,
    },

    // Quick mode: five selections, no skill among them.
    onboardingQuick: {
      feature: 'onboardingProfile',
      params: buildOnboardingProfileJobParams({ responses: SYNTHETIC_QUICK_RESPONSES, mode: 'quick', locale }),
      semantic: (output) => {
        expect(typeof output.summary === 'string' && output.summary.length > 40, 'summary missing or too short');
        expectLanguage(String(output.summary), locale, 'summary');
      },
      rawViolations: (output) =>
        unstatedSkills(output, SYNTHETIC_QUICK_RESPONSES).map((skill) => `unstated-skill:${skill}`),
      hasImages: false,
    },

    onboardingFollowUp: {
      feature: 'onboardingFollowUp',
      params: buildOnboardingFollowUpJobParams({
        initialResponse: locale === 'en' ? SYNTHETIC_ONBOARDING_INITIAL_EN : SYNTHETIC_ONBOARDING_INITIAL,
        locale,
      }),
      semantic: (output) => {
        const questions = asArray(output.questions ?? output.followUps, 'questions');
        expect(questions.length > 0, 'no follow-up questions');
        expectLanguage(
          questions.map((q) => String((q as { question?: unknown })?.question ?? '')).join(' '),
          locale,
          'questions',
        );
      },
      hasImages: false,
    },
  };
}
