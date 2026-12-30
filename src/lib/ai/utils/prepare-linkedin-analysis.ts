import { calculateKeywordDensity } from './keyword-density';
import { sanitizeLinkedInAnalysis } from './sanitize-linkedin-analysis';

type Dict = Record<string, unknown>;

export interface LinkedInPersistSource {
  /** Whether the request carried images; a visual verdict without one is dropped. */
  hasImages: boolean;
  /** Raw profile text (PDF mode). When present, keyword density is measured, not estimated. */
  profileText?: string | null;
}

const toHeadlineString = (h: unknown): string => (typeof h === 'string' ? h : ((h as { text?: string })?.text ?? ''));
const parseDensity = (d: unknown): number => (typeof d === 'string' ? parseFloat(d) || 0 : Number(d) || 0);

function mapDensityKeywords(value: unknown): Array<{ keyword: string; count: number; density: number }> {
  if (!Array.isArray(value)) return [];
  return value.map((k: { keyword: string; count: number; density: unknown }) => ({
    keyword: k.keyword,
    count: k.count,
    density: parseDensity(k.density),
  }));
}

/**
 * Turn the raw LinkedIn tool output into the persisted `linkedinReviews.analysis`
 * shape: flatten headline rewrites to strings, derive `headlineSuggestions`,
 * prefer measured keyword density over the model's estimate, normalize the
 * benchmarks, then whitelist every field through `sanitizeLinkedInAnalysis`.
 */
export function prepareLinkedInAnalysisForSave(raw: Dict, source: LinkedInPersistSource): Dict {
  const keywordAnalysis = raw.keywordAnalysis as { found?: string[]; missing?: string[] } | undefined;
  const keywords = [...(keywordAnalysis?.found ?? []), ...(keywordAnalysis?.missing ?? [])];
  const measured =
    source.profileText && keywords.length > 0 ? calculateKeywordDensity(source.profileText, keywords) : undefined;

  const llmKeywordDensity = raw.keywordDensity as Dict | undefined;
  const keywordDensity = measured
    ? {
        overallDensityScore: measured.overallDensityScore,
        recommendations: [] as string[],
        roleKeywords: measured.roleKeywords,
        industryKeywords: [] as Array<{ keyword: string; count: number; density: number }>,
      }
    : llmKeywordDensity
      ? {
          overallDensityScore: Number(llmKeywordDensity.overallDensityScore) || 0,
          recommendations: Array.isArray(llmKeywordDensity.recommendations)
            ? (llmKeywordDensity.recommendations as string[])
            : [],
          roleKeywords: mapDensityKeywords(llmKeywordDensity.roleKeywords),
          industryKeywords: mapDensityKeywords(llmKeywordDensity.industryKeywords),
        }
      : undefined;

  const rawBenchmarks = raw.benchmarks as Dict | undefined;
  const benchmarks = rawBenchmarks
    ? {
        vsIndustryAverage: rawBenchmarks.vsIndustryAverage,
        vsTopPerformers: rawBenchmarks.vsTopPerformers,
        strengths: Array.isArray(rawBenchmarks.strengths) ? (rawBenchmarks.strengths as string[]) : [],
        gaps: Array.isArray(rawBenchmarks.gaps) ? (rawBenchmarks.gaps as string[]) : [],
      }
    : undefined;

  const rawRewrites = raw.rewrites as Dict | undefined;
  const headlines = ((rawRewrites?.headlines || []) as unknown[]).map(toHeadlineString);
  const rewrites = rawRewrites ? { ...rawRewrites, headlines } : undefined;

  return sanitizeLinkedInAnalysis(
    {
      overallScore: raw.overallScore,
      sevenSecondVerdict: raw.sevenSecondVerdict,
      sections: raw.sections,
      subscores: raw.subscores,
      keywordAnalysis: raw.keywordAnalysis,
      quickWins: raw.quickWins,
      headlineSuggestions: headlines,
      ...(rewrites && { rewrites }),
      ...(keywordDensity && { keywordDensity }),
      ...(benchmarks && { benchmarks }),
      ...(raw.visualAnalysis ? { visualAnalysis: raw.visualAnalysis } : {}),
      ...(raw.networkingTips ? { networkingTips: raw.networkingTips } : {}),
    },
    { hasImages: source.hasImages },
  );
}
