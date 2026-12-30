/**
 * Shape of the resumable onboarding draft, shared by the client wizard and
 * `convex/onboarding.ts`. Only enumerated answer codes and indices are ever
 * stored; free-text interview answers live in `aiJobs` and are never copied.
 * Keep this file free of `@/` aliases and React imports: Convex bundles it.
 */

export const QUICK_QUESTION_IDS = ['sector', 'experience', 'level', 'role', 'goal'] as const;
export const ASPIRATION_QUESTION_IDS = ['trackPreference', 'targetRole', 'targetSeniority'] as const;

export const DRAFT_STEPS = ['quickMode', 'aspirations', 'addFirstJob'] as const;
const DRAFT_MODES = ['quick', 'interview'] as const;

export type OnboardingDraftStep = (typeof DRAFT_STEPS)[number];
type OnboardingDraftMode = (typeof DRAFT_MODES)[number];

/** Longest enumerated option value in the questionnaire is well under this. */
export const MAX_DRAFT_VALUE_LENGTH = 40;

export interface OnboardingDraft {
  mode: OnboardingDraftMode;
  step: OnboardingDraftStep;
  quickModeAnswers: Record<string, string>;
  aspirationAnswers: Record<string, string>;
  currentQuickIndex: number;
  currentAspirationIndex: number;
}

function pickAnswers(input: unknown, allowedIds: readonly string[]): Record<string, string> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (!allowedIds.includes(key)) return null;
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_DRAFT_VALUE_LENGTH) return null;
    out[key] = value;
  }
  return out;
}

function pickIndex(value: unknown, max: number): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) return null;
  return value;
}

/**
 * Returns a clean draft or null when the input is not a valid draft. Unknown
 * question ids, non-string or oversized values and out-of-range indices are
 * rejected outright rather than trimmed, so nothing unexpected is persisted.
 */
export function sanitizeOnboardingDraft(input: unknown): OnboardingDraft | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;

  const mode = DRAFT_MODES.find((m) => m === raw.mode);
  const step = DRAFT_STEPS.find((s) => s === raw.step);
  if (!mode || !step) return null;

  const quickModeAnswers = pickAnswers(raw.quickModeAnswers ?? {}, QUICK_QUESTION_IDS);
  const aspirationAnswers = pickAnswers(raw.aspirationAnswers ?? {}, ASPIRATION_QUESTION_IDS);
  if (!quickModeAnswers || !aspirationAnswers) return null;

  const currentQuickIndex = pickIndex(raw.currentQuickIndex ?? 0, QUICK_QUESTION_IDS.length - 1);
  const currentAspirationIndex = pickIndex(raw.currentAspirationIndex ?? 0, ASPIRATION_QUESTION_IDS.length - 1);
  if (currentQuickIndex === null || currentAspirationIndex === null) return null;

  return { mode, step, quickModeAnswers, aspirationAnswers, currentQuickIndex, currentAspirationIndex };
}
