/**
 * Shape a LinkedIn analysis object to EXACTLY the fields the Convex
 * `linkedinReviews.save` validator accepts, before sending it over the wire.
 *
 * Why this exists (the "Server Error" incident):
 * The AI job stores Claude's raw tool output untouched, and the client hands it
 * to a strict Convex `v.object(...)` validator. Convex rejects both:
 *   1. `null` for an `v.optional(...)` field  (optional means *absent*, not *nullable*)
 *   2. any extra key not in the validator      ("Unexpected field `x` in object")
 * In production Convex redacts these ArgumentValidationErrors to a bare
 * "Server Error", so the failure is invisible to the user. LLM output drifts on
 * both axes (empty optionals emitted as null, occasional extra keys), so every
 * nested object must be whitelisted to a known shape here.
 *
 * This runs as a final pass over the already-transformed `analysisForConvex`
 * object: it does not re-derive values, only picks known keys and drops nullish
 * optionals. Keep the field lists in lockstep with `convex/schema.ts`
 * (`linkedinReviews.analysis`) and the `save` args validator.
 */
import { isRecord } from '../../utils/type-guards';
import { asList } from './as-list';

type Dict = Record<string, unknown>;

const strArr = (v: unknown): string[] => asList(v).filter((x): x is string => typeof x === 'string');
const INDUSTRY_BENCHMARKS = ['below', 'average', 'above', 'top'] as const;
const TOP_PERFORMER_BENCHMARKS = ['far', 'gaps', 'competitive', 'top'] as const;

function benchmarkValue(value: unknown, allowed: readonly string[]): string | number {
  if (typeof value === 'string' && allowed.includes(value)) return value;
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Whether the request that produced this analysis actually carried images.
 * Required, not defaulted: either default silently reintroduces a bug. Defaulting
 * to `true` keeps the invented visual verdict; defaulting to `false` throws away
 * a legitimate one.
 */
export interface LinkedInAnalysisSource {
  hasImages: boolean;
}

/**
 * Section names that can only be judged from a screenshot, in the four locales:
 * any name that mentions the photo or the banner ("Foto y banner", "Photo & Banner").
 */
const VISUAL_TERMS =
  /\b(?:profile|perfil|profil|profilo|photos?|fotos?|banner|bannière|portada|copertina|cover|imagen|image|immagine|de|del|di|the|and|y|et|e)\b|[&,/+·|-]/giu;
const VISUAL_WORD = /\b(?:photos?|fotos?|banner|bannière|portada|copertina)\b/iu;
/** Only about the photo or banner: a visual word and nothing else once those words and joiners go. */
const isVisualSection = (name: string) => VISUAL_WORD.test(name) && name.replace(VISUAL_TERMS, '').trim() === '';

/** Without an image, drop the sections about the photo or banner the model could not see. */
export function dropUnseenVisualSections<T>(sections: T[], hasImages: boolean): T[] {
  if (hasImages) return sections;
  return sections.filter((s) => {
    const name = isRecord(s) && typeof s.name === 'string' ? s.name : '';
    return !isVisualSection(name);
  });
}

const isScore = (v: unknown): boolean =>
  (typeof v === 'number' && Number.isFinite(v)) ||
  (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));
const isText = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '';

/**
 * The required fields the raw tool output must carry before it is sanitized.
 * `sanitizeLinkedInAnalysis` defaults every missing field (a 0 score, an empty
 * verdict, no sections), so its result always passes the save shape: checked
 * after it, an empty payload would be saved as a 0/100 review. Returns the
 * missing field paths; empty means the payload is complete.
 */
export function missingLinkedInFields(raw: unknown, source: LinkedInAnalysisSource): string[] {
  const r = isRecord(raw) ? raw : {};
  const missing: string[] = [];
  if (!isScore(r.overallScore)) missing.push('overallScore');
  if (!isText(r.sevenSecondVerdict)) missing.push('sevenSecondVerdict');
  const subscores = isRecord(r.subscores) ? r.subscores : {};
  for (const key of ['firstImpression', 'recruiterAppeal', 'keywordOptimization']) {
    if (!isScore(subscores[key])) missing.push(`subscores.${key}`);
  }
  // The sections that will be saved: the unseen photo/banner ones are dropped.
  const sections = dropUnseenVisualSections(asList(r.sections).filter(isRecord), source.hasImages);
  if (sections.length === 0) missing.push('sections');
  sections.forEach((s, index) => {
    if (!isText(s.name)) missing.push(`sections[${index}].name`);
    if (!isScore(s.score)) missing.push(`sections[${index}].score`);
  });
  return missing;
}

export function sanitizeLinkedInAnalysis(raw: unknown, source: LinkedInAnalysisSource): Dict {
  const r = isRecord(raw) ? raw : {};

  const analysis: Dict = {
    overallScore: Number(r.overallScore) || 0,
    sevenSecondVerdict: typeof r.sevenSecondVerdict === 'string' ? r.sevenSecondVerdict : '',
    subscores: {
      firstImpression: Number(isRecord(r.subscores) ? r.subscores.firstImpression : 0) || 0,
      recruiterAppeal: Number(isRecord(r.subscores) ? r.subscores.recruiterAppeal : 0) || 0,
      keywordOptimization: Number(isRecord(r.subscores) ? r.subscores.keywordOptimization : 0) || 0,
    },
    // Without an image the photo and banner cannot be judged; the prompt bans
    // these sections but the free model still writes them.
    sections: dropUnseenVisualSections(asList(r.sections).filter(isRecord), source.hasImages).map((s) => {
      const out: Dict = {
        name: typeof s.name === 'string' ? s.name : '',
        score: Number(s.score) || 0,
        goods: strArr(s.goods),
        issues: strArr(s.issues),
        suggestions: strArr(s.suggestions),
      };
      // `current` is optional  -  include only when non-nullish string
      if (typeof s.current === 'string') out.current = s.current;
      return out;
    }),
    keywordAnalysis: {
      found: strArr(isRecord(r.keywordAnalysis) ? r.keywordAnalysis.found : undefined),
      missing: strArr(isRecord(r.keywordAnalysis) ? r.keywordAnalysis.missing : undefined),
      tip: isRecord(r.keywordAnalysis) && typeof r.keywordAnalysis.tip === 'string' ? r.keywordAnalysis.tip : '',
    },
    headlineSuggestions: strArr(r.headlineSuggestions),
    quickWins: asList(r.quickWins)
      .filter(isRecord)
      .map((q) => ({
        action: typeof q.action === 'string' ? q.action : '',
        time: typeof q.time === 'string' ? q.time : '',
        impact: typeof q.impact === 'string' ? q.impact : '',
      })),
  };

  // Optional blocks: include only when present, with required fields defaulted.
  //
  // `visualAnalysis` additionally requires that an image was sent. Measured on a
  // text-only profile, gpt-5.6-luna scored a banner and a photo it never saw on
  // three of three calls and gpt-5.6-terra on one of three; Claude only avoids
  // it because grammar-constrained sampling is on, which cannot be used on
  // OpenAI. The request knows the truth, so it decides here rather than asking
  // the prompt to be trustworthy.
  if (source.hasImages && isRecord(r.visualAnalysis)) {
    const va = r.visualAnalysis;
    analysis.visualAnalysis = {
      bannerScore: Number(va.bannerScore) || 0,
      bannerFeedback: typeof va.bannerFeedback === 'string' ? va.bannerFeedback : '',
      photoScore: Number(va.photoScore) || 0,
      photoFeedback: typeof va.photoFeedback === 'string' ? va.photoFeedback : '',
      visualCoherence: Number(va.visualCoherence) || 0,
      visualTip: typeof va.visualTip === 'string' ? va.visualTip : '',
    };
  }

  if (isRecord(r.keywordDensity)) {
    const kd = r.keywordDensity;
    analysis.keywordDensity = {
      roleKeywords: asList(kd.roleKeywords)
        .filter(isRecord)
        .map((k) => ({
          keyword: typeof k.keyword === 'string' ? k.keyword : '',
          count: Number(k.count) || 0,
          density: Number(k.density) || 0,
        })),
      industryKeywords: asList(kd.industryKeywords)
        .filter(isRecord)
        .map((k) => ({
          keyword: typeof k.keyword === 'string' ? k.keyword : '',
          count: Number(k.count) || 0,
          density: Number(k.density) || 0,
        })),
      overallDensityScore: Number(kd.overallDensityScore) || 0,
      recommendations: strArr(kd.recommendations),
    };
  }

  if (isRecord(r.benchmarks)) {
    analysis.benchmarks = {
      vsIndustryAverage: benchmarkValue(r.benchmarks.vsIndustryAverage, INDUSTRY_BENCHMARKS),
      vsTopPerformers: benchmarkValue(r.benchmarks.vsTopPerformers, TOP_PERFORMER_BENCHMARKS),
      strengths: strArr(r.benchmarks.strengths),
      gaps: strArr(r.benchmarks.gaps),
    };
  }

  const networkingTips = strArr(r.networkingTips);
  if (networkingTips.length > 0) analysis.networkingTips = networkingTips;

  if (isRecord(r.rewrites)) {
    analysis.rewrites = {
      headlines: strArr(r.rewrites.headlines),
      about: typeof r.rewrites.about === 'string' ? r.rewrites.about : '',
      experience: asList(r.rewrites.experience)
        .filter(isRecord)
        .map((e) => ({
          role: typeof e.role === 'string' ? e.role : '',
          company: typeof e.company === 'string' ? e.company : '',
          rewrite: typeof e.rewrite === 'string' ? e.rewrite : '',
        })),
    };
  }

  return analysis;
}
