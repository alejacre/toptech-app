import type {
  CoverLetterResponse,
  CVRoastResponse,
  LinkedInReviewResponse,
  MockInterviewResponse,
  SalaryInsightsResponse,
} from '@/lib/types';
import type { CurrencyCode, PayPeriod, SalaryCountryCode } from '@/lib/constants/form-options';
import type { SalaryLocale } from '@/lib/salary/config';
import type { Locale } from '@/i18n/locales';
import type {
  ResumeCareerLevel,
  ResumeDocumentContent,
  ResumeTemplate,
} from '../../../convex/lib/resumeDocumentValidators';

/** Languages a rendered PDF can be titled and labelled in: every app locale. */
export type PdfLocale = Locale;

/** Longest descriptor filename /api/pdf accepts; the client trims to it before posting. */
export const PDF_FILENAME_MAX_LENGTH = 160;

export const PDF_ERROR_CODES = [
  'unauthorized',
  'upgradeRequired',
  'blocked',
  'entitlementUnavailable',
  'rateLimited',
  'renderLimitReached',
  'serviceUnavailable',
  'payloadTooLarge',
  'invalidPayload',
  'unsupportedKind',
  'generationFailed',
  'downloadFailed',
] as const;

export type PdfErrorCode = (typeof PDF_ERROR_CODES)[number];

export type CvRoastPdfResult = Pick<
  CVRoastResponse,
  | 'atsScore'
  | 'overallScore'
  | 'sixSecondVerdict'
  | 'sections'
  | 'hardTruths'
  | 'quickWins'
  | 'recruiterPerspective'
  | 'methodologyScores'
>;

export type ResumeDocumentPdfResult = ResumeDocumentContent;
/** Older saved analyses predate `narrative` and `disclaimer` (optional in convex/schema.ts), so the PDF omits them when absent. */
export type SalaryPdfResult = Omit<SalaryInsightsResponse, 'narrative' | 'disclaimer'> &
  Partial<Pick<SalaryInsightsResponse, 'narrative' | 'disclaimer'>>;
export type BrandBoostPdfResult = Pick<
  LinkedInReviewResponse,
  | 'overallScore'
  | 'sevenSecondVerdict'
  | 'subscores'
  | 'sections'
  | 'keywordAnalysis'
  | 'quickWins'
  | 'visualAnalysis'
  | 'benchmarks'
  | 'rewrites'
  | 'networkingTips'
>;
export type CoverLetterPdfResult = CoverLetterResponse;
/** Older saved evaluations have no `deliveryTips` (optional in convex/schema.ts). */
export type MockInterviewPdfResult = Omit<MockInterviewResponse, 'percentile' | 'deliveryTips'> &
  Partial<Pick<MockInterviewResponse, 'deliveryTips'>>;

/**
 * What the browser posts to /api/pdf. Each kind's bounds, template, fallback
 * filename and plan gate live in one record, `PDF_KINDS` (kinds.tsx).
 */
type PdfRequestBase = {
  filename: string;
};

export type PdfRenderRequest =
  | (PdfRequestBase & {
      kind: 'cvRoast';
      payload: { result: CvRoastPdfResult; targetRole?: string; locale?: PdfLocale };
    })
  | (PdfRequestBase & {
      kind: 'resumeDocument';
      payload: {
        result: ResumeDocumentPdfResult;
        title?: string;
        locale?: PdfLocale;
        template?: ResumeTemplate;
        careerLevel?: ResumeCareerLevel;
      };
    })
  | (PdfRequestBase & {
      kind: 'salary';
      payload: {
        result: SalaryPdfResult;
        targetRole?: string;
        countryCode?: SalaryCountryCode;
        currencyCode?: CurrencyCode;
        payPeriod?: PayPeriod;
        currentSalary?: number;
        locale?: SalaryLocale;
      };
    })
  | (PdfRequestBase & {
      kind: 'brandBoost';
      payload: { result: BrandBoostPdfResult; locale?: PdfLocale };
    })
  | (PdfRequestBase & {
      kind: 'coverLetter';
      payload: { result: CoverLetterPdfResult; company?: string; role?: string; locale?: PdfLocale };
    })
  | (PdfRequestBase & {
      kind: 'mockInterview';
      payload: { result: MockInterviewPdfResult; question?: string; company?: string; locale?: PdfLocale };
    });

export type PdfRenderKind = PdfRenderRequest['kind'];

/**
 * What the browser and the route both need to know about each kind; the
 * server-only half (bounds, template) is `PDF_KINDS` in kinds.tsx, which spreads
 * this. `free`: whether a free plan may render it. The AI reports are a paid
 * perk; a user's own CV is theirs to download (only the AI assists that improve
 * it are metered). `fallbackFilename`: the download name when the requested one
 * sanitises to nothing.
 */
export const PDF_KIND_META: { [K in PdfRenderKind]: { free: boolean; fallbackFilename: string } } = {
  cvRoast: { free: false, fallbackFilename: 'cv-roast' },
  resumeDocument: { free: true, fallbackFilename: 'cv' },
  salary: { free: false, fallbackFilename: 'salary-radar' },
  brandBoost: { free: false, fallbackFilename: 'brand-boost' },
  coverLetter: { free: false, fallbackFilename: 'cover-letter' },
  mockInterview: { free: false, fallbackFilename: 'mock-interview' },
};

/** Kinds every authenticated user may render, plan or not (`PDF_KIND_META[kind].free`). */
export const FREE_PDF_KINDS: ReadonlySet<PdfRenderKind> = new Set(
  (Object.keys(PDF_KIND_META) as PdfRenderKind[]).filter((kind) => PDF_KIND_META[kind].free),
);
