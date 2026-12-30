import 'server-only';

import { z } from 'zod';
import type { GenericValidator } from 'convex/values';
import { CURRENCY_CODES, PAY_PERIODS, SALARY_COUNTRY_CODES } from '@/lib/constants/form-options';
import { SALARY_LOCALES } from '@/lib/salary/config';
import { LINKEDIN_HEADLINE_FOCUSES } from '@/lib/ai/utils/linkedin-headline';
import { LOCALES } from '@/i18n/locales';
import {
  RESUME_CAREER_LEVELS,
  RESUME_DOCUMENT_LIMITS as RD,
  RESUME_TEMPLATES,
  resumeDocumentContentValidator,
  type ResumeDocumentContent,
} from '../../../convex/lib/resumeDocumentValidators';
import { PDF_FILENAME_MAX_LENGTH, type PdfRenderKind, type PdfRenderRequest } from './types';

/**
 * Bounds for what /api/pdf renders. Every AI result is re-checked here because
 * the client sends it back; nested objects drop keys they do not know
 * (`.strip()`, zod's default), so a new field in an AI result never makes the
 * export fail. Only the descriptor and its payload are strict: their keys are
 * the API.
 */

const MAX_LABEL_LENGTH = 500;
const MAX_KEYWORD_LENGTH = 200;
const MAX_PARAGRAPH_LENGTH = 8_000;
const MAX_LONG_TEXT_LENGTH = 32_000;
const MAX_LIST_ITEMS = 100;
const MAX_SECTIONS = 40;

const filenameSchema = z.string().min(1).max(PDF_FILENAME_MAX_LENGTH);
const labelSchema = z.string().max(MAX_LABEL_LENGTH);
const keywordSchema = z.string().max(MAX_KEYWORD_LENGTH);
const paragraphSchema = z.string().max(MAX_PARAGRAPH_LENGTH);
const longTextSchema = z.string().max(MAX_LONG_TEXT_LENGTH);
const scoreSchema = z.number().finite().min(0).max(100);
const moneySchema = z.number().finite().min(0).max(1_000_000_000);
const pdfLocaleSchema = z.enum(LOCALES).optional();

function boundedStringArray(itemSchema = paragraphSchema, maxItems = MAX_LIST_ITEMS) {
  return z.array(itemSchema).max(maxItems);
}

const cvRoastResultSchema = z
  .object({
    atsScore: z.object({
      score: scoreSchema,
      keywordsFound: boundedStringArray(keywordSchema),
      keywordsMissing: boundedStringArray(keywordSchema),
      formatIssues: boundedStringArray(paragraphSchema),
    }),
    overallScore: scoreSchema,
    sixSecondVerdict: paragraphSchema,
    sections: z
      .array(
        z.object({
          name: labelSchema,
          score: scoreSchema,
          current: longTextSchema.optional(),
          verdict: paragraphSchema,
          rewrite: longTextSchema.optional(),
        }),
      )
      .max(MAX_SECTIONS),
    hardTruths: boundedStringArray(paragraphSchema),
    quickWins: z
      .array(
        z.object({
          title: labelSchema.optional(),
          action: paragraphSchema,
          before: longTextSchema.optional(),
          after: longTextSchema,
          impact: z.enum(['critical', 'high', 'medium']),
        }),
      )
      .max(MAX_LIST_ITEMS),
    recruiterPerspective: longTextSchema,
    methodologyScores: z
      .object({
        atsCompatibility: scoreSchema,
        firstImpression: scoreSchema,
        contentAchievements: scoreSchema,
        professionalism: scoreSchema,
      })
      .optional(),
  })
  .strip();

const salaryRangeSchema = z.object({
  low: moneySchema,
  high: moneySchema,
});

const salaryResultSchema = z
  .object({
    baseRange: z.object({
      low: moneySchema,
      median: moneySchema,
      high: moneySchema,
    }),
    totalCompRange: salaryRangeSchema,
    byCompanyType: z
      .array(
        z.object({
          type: labelSchema,
          baseRange: salaryRangeSchema,
          notes: paragraphSchema,
        }),
      )
      .max(MAX_SECTIONS),
    negotiationTips: boundedStringArray(paragraphSchema),
    marketContext: longTextSchema,
    narrative: longTextSchema.optional(),
    equityContext: longTextSchema.optional(),
    disclaimer: paragraphSchema.optional(),
  })
  .strip();

const brandBoostResultSchema = z
  .object({
    overallScore: scoreSchema,
    sevenSecondVerdict: paragraphSchema,
    subscores: z.object({
      firstImpression: scoreSchema,
      recruiterAppeal: scoreSchema,
      keywordOptimization: scoreSchema,
    }),
    sections: z
      .array(
        z.object({
          name: labelSchema,
          score: scoreSchema,
          current: longTextSchema.optional(),
          goods: boundedStringArray(paragraphSchema),
          issues: boundedStringArray(paragraphSchema),
          suggestions: boundedStringArray(paragraphSchema),
        }),
      )
      .max(MAX_SECTIONS),
    keywordAnalysis: z.object({
      found: boundedStringArray(keywordSchema),
      missing: boundedStringArray(keywordSchema),
      tip: paragraphSchema,
    }),
    quickWins: z
      .array(
        z.object({
          action: paragraphSchema,
          time: labelSchema,
          impact: labelSchema,
        }),
      )
      .max(MAX_LIST_ITEMS),
    visualAnalysis: z
      .object({
        bannerScore: scoreSchema,
        bannerFeedback: paragraphSchema,
        photoScore: scoreSchema,
        photoFeedback: paragraphSchema,
        visualCoherence: scoreSchema,
        visualTip: paragraphSchema,
      })
      .optional(),
    benchmarks: z
      .object({
        vsIndustryAverage: z.enum(['below', 'average', 'above', 'top']),
        vsTopPerformers: z.enum(['far', 'gaps', 'competitive', 'top']),
        strengths: boundedStringArray(paragraphSchema),
        gaps: boundedStringArray(paragraphSchema),
      })
      .optional(),
    rewrites: z
      .object({
        // Saved reviews store the headline text only; fresh results carry the focus.
        headlines: z
          .array(
            z.union([
              paragraphSchema,
              z.object({
                text: paragraphSchema,
                focus: z.enum(LINKEDIN_HEADLINE_FOCUSES),
              }),
            ]),
          )
          .max(MAX_SECTIONS),
        about: longTextSchema,
        experience: z
          .array(
            z.object({
              role: labelSchema,
              company: labelSchema,
              rewrite: longTextSchema,
            }),
          )
          .max(MAX_SECTIONS),
      })
      .optional(),
    networkingTips: boundedStringArray(paragraphSchema).optional(),
  })
  .strip();

const coverLetterResultSchema = z
  .object({
    letter: longTextSchema,
    keyMatches: boundedStringArray(paragraphSchema),
    suggestions: boundedStringArray(paragraphSchema),
  })
  .strip();

const analysisSectionSchema = z.object({
  score: scoreSchema,
  feedback: boundedStringArray(paragraphSchema),
});

const mockInterviewResultSchema = z
  .object({
    overallScore: scoreSchema,
    verdict: paragraphSchema,
    contentAnalysis: analysisSectionSchema.extend({
      relevance: paragraphSchema,
      depth: paragraphSchema,
      examples: paragraphSchema,
    }),
    structureAnalysis: analysisSectionSchema.extend({
      starMethod: paragraphSchema,
      clarity: paragraphSchema,
      flow: paragraphSchema,
    }),
    impactAnalysis: analysisSectionSchema.extend({
      metrics: paragraphSchema,
      results: paragraphSchema,
      learnings: paragraphSchema,
    }),
    companyFitAnalysis: analysisSectionSchema.extend({
      alignment: paragraphSchema,
      values: boundedStringArray(paragraphSchema),
    }),
    improvements: z
      .array(
        z.object({
          category: labelSchema,
          original: longTextSchema,
          improved: longTextSchema,
          tip: paragraphSchema,
        }),
      )
      .max(MAX_LIST_ITEMS),
    improvedResponse: longTextSchema,
    actionItems: boundedStringArray(paragraphSchema),
    deliveryTips: paragraphSchema.optional(),
  })
  .strip();

/** Bounds per field name of the Mi CV document, from RESUME_DOCUMENT_LIMITS. */
const RESUME_ARRAY_LIMITS: Record<string, number> = {
  experiences: RD.experiences,
  bullets: RD.bulletsPerExperience,
  education: RD.education,
  skills: RD.skills,
  languages: RD.languages,
  certifications: RD.certifications,
  customSections: RD.customSections,
  items: RD.customItems,
};

function resumeStringLimit(key: string, inList: string | undefined): number {
  if (key === 'summary') return RD.summary;
  if (key === 'startDate' || key === 'endDate') return RD.date;
  if (inList === 'bullets' || inList === 'items') return RD.bullet;
  if (inList) return RD.listItem;
  return RD.headerField;
}

/**
 * The zod twin of a Convex validator for the Mi CV document, so the PDF takes
 * exactly the shape the `resumeDocuments` table stores (a field added there is
 * accepted here with no edit), bounded by RESUME_DOCUMENT_LIMITS.
 */
function resumeZod(validator: GenericValidator, key = '', inList?: string): z.ZodType {
  const node = validator as GenericValidator & {
    fields?: Record<string, GenericValidator>;
    element?: GenericValidator;
  };
  let schema: z.ZodType;
  if (node.kind === 'object') {
    schema = z.object(
      Object.fromEntries(Object.entries(node.fields ?? {}).map(([name, field]) => [name, resumeZod(field, name)])),
    );
  } else if (node.kind === 'array') {
    schema = z.array(resumeZod(node.element!, key, key)).max(RESUME_ARRAY_LIMITS[key] ?? MAX_LIST_ITEMS);
  } else if (node.kind === 'string') {
    schema = z.string().max(resumeStringLimit(key, inList));
  } else {
    throw new Error(`resumeZod: unsupported validator kind ${node.kind}`);
  }
  return node.isOptional === 'optional' ? schema.optional() : schema;
}

const resumeDocumentResultSchema = resumeZod(resumeDocumentContentValidator) as z.ZodType<ResumeDocumentContent>;

type PayloadOf<K extends PdfRenderKind> = Extract<PdfRenderRequest, { kind: K }>['payload'];

/** The payload each kind accepts; keys outside it are refused. */
export const PDF_PAYLOAD_SCHEMAS: { [K in PdfRenderKind]: z.ZodType<PayloadOf<K>> } = {
  cvRoast: z.strictObject({ result: cvRoastResultSchema, targetRole: labelSchema.optional(), locale: pdfLocaleSchema }),
  resumeDocument: z.strictObject({
    result: resumeDocumentResultSchema,
    title: z.string().max(RD.title).optional(),
    locale: pdfLocaleSchema,
    template: z.enum(RESUME_TEMPLATES).optional(),
    careerLevel: z.enum(RESUME_CAREER_LEVELS).optional(),
  }),
  salary: z.strictObject({
    result: salaryResultSchema,
    targetRole: labelSchema.optional(),
    countryCode: z.enum(SALARY_COUNTRY_CODES).optional(),
    currencyCode: z.enum(CURRENCY_CODES).optional(),
    payPeriod: z.enum(PAY_PERIODS).optional(),
    currentSalary: moneySchema.optional(),
    locale: z.enum(SALARY_LOCALES).optional(),
  }),
  brandBoost: z.strictObject({ result: brandBoostResultSchema, locale: pdfLocaleSchema }),
  coverLetter: z.strictObject({
    result: coverLetterResultSchema,
    company: labelSchema.optional(),
    role: labelSchema.optional(),
    locale: pdfLocaleSchema,
  }),
  mockInterview: z.strictObject({
    result: mockInterviewResultSchema,
    question: paragraphSchema.optional(),
    company: labelSchema.optional(),
    locale: pdfLocaleSchema,
  }),
};

export const pdfFilenameSchema = filenameSchema;
