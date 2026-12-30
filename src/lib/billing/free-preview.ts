// No `@/` imports: Convex bundles this module (aiJobs.completeJob), and Convex
// resolves no `@/` aliases.
import { asList } from '../ai/utils/as-list';
import { FREE_PREVIEW_JOB_TYPES, type FreePreviewJobType } from '../constants/ai-job-types';

export type { FreePreviewJobType };

/**
 * Partial results of the free plan. A free CV Roast shows the whole score and
 * every problem but only the first rewrites; a free Brand Boost shows the score
 * and the top priorities. The rest is cut here, on the server, before the job
 * result or the saved row is written, so the locked text never exists anywhere
 * the browser or the user's MCP connection can read.
 */

/** Rewrites a free CV Roast shows (quick wins first, then the CV sections). */
export const FREE_PREVIEW_CV_ROAST_REWRITES = 3;
/** Priorities (quick wins) a free Brand Boost shows. */
export const FREE_PREVIEW_BRAND_BOOST_PRIORITIES = 3;

/** Whether the job type runs as a free preview for free-plan accounts (`AI_JOB_TYPE_SPECS`). */
export function isFreePreviewJobType(type: string): type is FreePreviewJobType {
  return (FREE_PREVIEW_JOB_TYPES as readonly string[]).includes(type);
}

/**
 * Stored next to a partial result: how many items were cut, for the "unlock"
 * copy, and (CV Roast) which rewrites, so the page marks those and not a
 * section that simply had none.
 */
export interface FreePreview {
  lockedCount: number;
  lockedQuickWins?: number[];
  lockedSections?: number[];
}

type Dict = Record<string, unknown>;

/** The list's objects; the model sometimes sends a list as JSON text, and the savers parse it, so the cut must too. */
function asArray(value: unknown): Dict[] {
  return asList(value).filter((item): item is Dict => !!item && typeof item === 'object');
}

function truncateCvRoast(raw: Dict): { result: Dict; freePreview: FreePreview } {
  let visible = FREE_PREVIEW_CV_ROAST_REWRITES;
  const lockedQuickWins: number[] = [];
  const lockedSections: number[] = [];
  const quickWins = asArray(raw.quickWins).map((item, index) => {
    if (typeof item.after === 'string' && item.after.trim()) {
      if (visible > 0) {
        visible--;
        return item;
      }
      lockedQuickWins.push(index);
    }
    return { ...item, after: '' };
  });
  const sections = asArray(raw.sections).map((item, index) => {
    const { rewrite, ...rest } = item;
    if (typeof rewrite === 'string' && rewrite.trim()) {
      if (visible > 0) {
        visible--;
        return item;
      }
      lockedSections.push(index);
    }
    return rest;
  });
  return {
    result: { ...raw, quickWins, sections },
    freePreview: { lockedCount: lockedQuickWins.length + lockedSections.length, lockedQuickWins, lockedSections },
  };
}

function truncateLinkedIn(raw: Dict): { result: Dict; freePreview: FreePreview } {
  const priorities = asArray(raw.quickWins);
  // Allowlist, not denylist: a field the model adds later stays locked.
  const result: Dict = {
    overallScore: raw.overallScore,
    subscores: raw.subscores,
    quickWins: priorities.slice(0, FREE_PREVIEW_BRAND_BOOST_PRIORITIES),
    sevenSecondVerdict: '',
    sections: [],
    keywordAnalysis: { found: [], missing: [], tip: '' },
    headlineSuggestions: [],
  };
  return {
    result,
    freePreview: { lockedCount: Math.max(0, priorities.length - FREE_PREVIEW_BRAND_BOOST_PRIORITIES) },
  };
}

/**
 * The free-plan version of a job result. Types without a preview pass through
 * untouched (and without `freePreview`).
 */
export function truncateForFreePreview(type: string, raw: Dict): { result: Dict; freePreview?: FreePreview } {
  return isFreePreviewJobType(type) ? FREE_PREVIEW_CUTS[type](raw) : { result: raw };
}

const FREE_PREVIEW_CUTS: Record<FreePreviewJobType, (raw: Dict) => { result: Dict; freePreview: FreePreview }> = {
  cvRoast: truncateCvRoast,
  linkedin: truncateLinkedIn,
};

/** The preview of a job result with `freePreview` attached, for the page's locked state. */
export function withFreePreview(type: string, result: unknown): unknown {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return result;
  const preview = truncateForFreePreview(type, result as Dict);
  return preview.freePreview ? { ...preview.result, freePreview: preview.freePreview } : preview.result;
}
