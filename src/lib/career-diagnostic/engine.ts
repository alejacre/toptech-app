/**
 * Career diagnostic engine: the question sets and the pure segment/score logic.
 * Shared by the pages, the API route and `convex/careerDiagnosticLeads.ts`
 * (which recomputes the result instead of trusting the client), so keep it
 * free of `@/` aliases and I/O. Two forms: the short one (three one-click
 * questions, segment by vote) and the long one (twelve screens, segment by
 * ordered rules, plus a second brake and the salary gap).
 */

/**
 * A Invisible, B Puerta equivocada, C Sin dirección, D Se cae al final,
 * E Cómodo pero estancado, M Dinero sobre la mesa (short form only).
 */
export const SEGMENTS = ['A', 'B', 'C', 'D', 'E', 'M'] as const;
export type Segment = (typeof SEGMENTS)[number];

export type Classification = 'hot' | 'warm' | 'cold';

/** The free tool each segment is sent to, stored as the lead's `nextStep`. */
export type DiagnosticTool = 'cvRoast' | 'mockInterview' | 'salaryRadar' | 'resources';

export const SEGMENT_TOOL: Record<Segment, DiagnosticTool> = {
  A: 'cvRoast',
  B: 'resources',
  C: 'salaryRadar',
  D: 'mockInterview',
  E: 'salaryRadar',
  M: 'salaryRadar',
};

/** Long form only: one extra block on the result, money first when both apply. */
export type SecondBrake = 'money' | 'english';

export const SECOND_BRAKE_TOOL: Record<SecondBrake, DiagnosticTool> = {
  money: 'salaryRadar',
  english: 'mockInterview',
};

/**
 * Every weight in one place so the scoring can be retuned. Classification is
 * for the admin panel only; the visitor never sees it.
 */
const SCORING_WEIGHTS = {
  segment: { C: 3, D: 2, A: 1, M: 2 } as Partial<Record<Segment, number>>,
  urgency: { lt3m: 3, m3to6: 2, m6to12: 1, noDate: 0 } as Record<string, number>,
  seniority: { y0to2: 1, y3to5: 2, y6to9: 3, y10plus: 3 } as Record<string, number>,
  classification: { hotMin: 7, warmMin: 4 },
} as const;

/** Long form: five criteria worth 0-3 each, out of 15. */
const LONG_SCORING_WEIGHTS = {
  /** From the stage (out of work) or, else, the timeline. */
  urgency: { unemployed: 3, lt3m: 3, m3to6: 2, m6to12: 1, noDate: 0 } as Record<string, number>,
  seniority: { y0to2: 1, y3to5: 2, y6to9: 3, y10to15: 3, y15plus: 3 } as Record<string, number>,
  segment: { B: 3, C: 3, D: 2, M: 2, A: 1, E: 1 } as Partial<Record<Segment, number>>,
  targetSalary: { lt25: 0, s25to40: 1, s40to60: 2, s60to80: 3, gt80: 3 } as Record<string, number>,
  budget: { free: 0, lt200: 0, b200to600: 1, b600to1500: 2, b1500to3000: 3, gt3000: 3 } as Record<string, number>,
  criterionMax: 3,
  classification: { hotMin: 11, warmMin: 7 },
} as const;

/** Gross yearly salary bands (P10), lowest first, with the midpoint used for the gap. */
const SALARY_BAND_MIDPOINTS: Record<string, number> = {
  lt25: 20_000,
  s25to40: 32_500,
  s40to60: 50_000,
  s60to80: 70_000,
  gt80: 90_000,
};
const SALARY_BANDS = Object.keys(SALARY_BAND_MIDPOINTS);

type Dimension = 'segment' | 'urgency' | 'seniority';

interface DiagnosticOption {
  id: string;
  /** Required on `segment` questions: the segment this answer points to. */
  segment?: Segment;
}

interface DiagnosticQuestion {
  id: string;
  dimension: Dimension;
  options: readonly DiagnosticOption[];
}

export interface ShortDiagnosticForm {
  kind: 'short';
  version: string;
  questions: readonly DiagnosticQuestion[];
}

/** A long-form question; `max` above 1 makes it multi-select, `exclusive` cannot be combined. */
export interface LongQuestion {
  id: string;
  options: readonly string[];
  max?: number;
  exclusive?: string;
}

/** One long-form screen: one or two questions, or the free-text box. */
export interface LongScreen {
  id: string;
  questions: readonly LongQuestion[];
  /** Skippable as a whole: either every question is answered or none. */
  optional?: true;
  /** Shown only to people already searching (stage is not `notStarted`). */
  searchOnly?: true;
  freeText?: true;
}

export interface LongDiagnosticForm {
  kind: 'long';
  version: string;
  screens: readonly LongScreen[];
}

export type DiagnosticForm = ShortDiagnosticForm | LongDiagnosticForm;

/** One row per answered option: a multi-select question gives one row per pick. */
export interface DiagnosticAnswer {
  questionId: string;
  optionId: string;
}

export interface DiagnosticResult {
  segment: Segment;
  score: number;
  maxScore: number;
  classification: Classification;
  nextStep: DiagnosticTool;
  secondBrake?: SecondBrake;
  /** Euros a year between the target and current salary midpoints; only when positive. */
  salaryGap?: number;
}

/** One click per question, about a minute. Copy lives in `./copy.ts`. */
export const SHORT_FORM: ShortDiagnosticForm = {
  kind: 'short',
  version: 'short-v2',
  questions: [
    {
      id: 'breakpoint',
      dimension: 'segment',
      options: [
        { id: 'notCalled', segment: 'A' },
        { id: 'failInterviews', segment: 'D' },
        { id: 'underpaid', segment: 'M' },
        { id: 'noDirection', segment: 'C' },
      ],
    },
    {
      id: 'timeline',
      dimension: 'urgency',
      options: [{ id: 'lt3m' }, { id: 'm3to6' }, { id: 'm6to12' }, { id: 'noDate' }],
    },
    {
      id: 'experience',
      dimension: 'seniority',
      options: [{ id: 'y0to2' }, { id: 'y3to5' }, { id: 'y6to9' }, { id: 'y10plus' }],
    },
  ],
};

/** The newsletter version, about four minutes. P4-P6 only for people already searching. */
export const LONG_FORM: LongDiagnosticForm = {
  kind: 'long',
  version: 'long-v2',
  screens: [
    {
      id: 'p1',
      questions: [
        {
          id: 'area',
          options: [
            'operations',
            'product',
            'engineering',
            'data',
            'marketingSales',
            'financeConsulting',
            'hr',
            'legal',
            'other',
          ],
        },
        { id: 'experience', options: ['y0to2', 'y3to5', 'y6to9', 'y10to15', 'y15plus'] },
      ],
    },
    {
      id: 'p2',
      questions: [
        {
          id: 'motivation',
          max: 2,
          options: ['earnMore', 'remote', 'undervalued', 'grow', 'changeSector', 'roleChangeFear', 'layoff'],
        },
      ],
    },
    { id: 'p3', questions: [{ id: 'stage', options: ['notStarted', 'casual', 'active', 'unemployed'] }] },
    {
      id: 'p4',
      searchOnly: true,
      questions: [
        { id: 'applications', options: ['a0', 'a1to10', 'a11to30', 'a31to60', 'a60plus'] },
        { id: 'interviews', options: ['i0', 'i1to2', 'i3to5', 'i6plus'] },
      ],
    },
    {
      id: 'p5',
      searchOnly: true,
      questions: [{ id: 'channel', options: ['portals', 'companySite', 'referral', 'outreach', 'inbound'] }],
    },
    {
      id: 'p6',
      searchOnly: true,
      questions: [
        { id: 'breakpoint', options: ['notCalled', 'firstInterview', 'finals', 'offerNotWorth', 'noDirection'] },
      ],
    },
    {
      id: 'p7',
      questions: [
        {
          id: 'brakes',
          max: 2,
          exclusive: 'none',
          options: ['layoffs', 'seniority', 'slowProcesses', 'noDirection', 'englishInterviews', 'none'],
        },
      ],
    },
    { id: 'p8', questions: [{ id: 'timeline', options: ['lt3m', 'm3to6', 'm6to12', 'noDate'] }] },
    {
      id: 'p9',
      questions: [{ id: 'ai', options: ['unrecognized', 'fearReplaced', 'empowered', 'unaffected'] }],
    },
    {
      id: 'p10',
      optional: true,
      questions: [
        { id: 'currentSalary', options: SALARY_BANDS },
        { id: 'targetSalary', options: SALARY_BANDS },
      ],
    },
    {
      id: 'p11',
      questions: [{ id: 'budget', options: ['free', 'lt200', 'b200to600', 'b600to1500', 'b1500to3000', 'gt3000'] }],
    },
    { id: 'p12', optional: true, freeText: true, questions: [] },
  ],
};

/**
 * Every version the server accepts and can score, so stored leads keep their
 * result. v2 is the client-voice copy (#259): same questions, options and
 * rules as v1, new wording, so both versions share one definition.
 */
export const DIAGNOSTIC_FORMS: Record<string, DiagnosticForm> = {
  'short-v1': { ...SHORT_FORM, version: 'short-v1' },
  'short-v2': { ...SHORT_FORM, version: 'short-v2' },
  'long-v1': { ...LONG_FORM, version: 'long-v1' },
  'long-v2': { ...LONG_FORM, version: 'long-v2' },
};

function classify(
  score: number,
  thresholds: { hotMin: number; warmMin: number } = SCORING_WEIGHTS.classification,
): Classification {
  if (score >= thresholds.hotMin) return 'hot';
  if (score >= thresholds.warmMin) return 'warm';
  return 'cold';
}

/**
 * Score a complete set of answers. Returns null when an answer is missing,
 * repeated, unknown or breaks the form's rules (multi-select caps, skip logic).
 */
export function scoreDiagnostic(form: DiagnosticForm, answers: readonly DiagnosticAnswer[]): DiagnosticResult | null {
  return form.kind === 'short' ? scoreShort(form, answers) : scoreLong(form, answers);
}

function optionPoints(question: DiagnosticQuestion, option: DiagnosticOption): number {
  if (question.dimension === 'segment') return option.segment ? (SCORING_WEIGHTS.segment[option.segment] ?? 0) : 0;
  const table = question.dimension === 'urgency' ? SCORING_WEIGHTS.urgency : SCORING_WEIGHTS.seniority;
  return table[option.id] ?? 0;
}

/** One answer per question; with several segment questions the most voted segment wins, ties by `SEGMENTS` order. */
function scoreShort(form: ShortDiagnosticForm, answers: readonly DiagnosticAnswer[]): DiagnosticResult | null {
  if (answers.length !== form.questions.length) return null;
  const byQuestion = new Map(answers.map((answer) => [answer.questionId, answer.optionId]));
  if (byQuestion.size !== answers.length) return null;

  let score = 0;
  let maxScore = 0;
  const votes = new Map<Segment, number>();
  for (const question of form.questions) {
    const option = question.options.find((candidate) => candidate.id === byQuestion.get(question.id));
    if (!option) return null;
    score += optionPoints(question, option);
    maxScore += Math.max(...question.options.map((candidate) => optionPoints(question, candidate)));
    if (option.segment) votes.set(option.segment, (votes.get(option.segment) ?? 0) + 1);
  }

  const segment = [...SEGMENTS].sort((a, b) => (votes.get(b) ?? 0) - (votes.get(a) ?? 0))[0];
  if (!votes.has(segment)) return null;
  return { segment, score, maxScore, classification: classify(score), nextStep: SEGMENT_TOOL[segment] };
}

/** The screens a visitor at this stage answers: P4-P6 drop out for people not searching yet. */
export function visibleScreens(form: LongDiagnosticForm, stage: string | undefined): LongScreen[] {
  return form.screens.filter((screen) => !(screen.searchOnly && stage === 'notStarted'));
}

/** Answers grouped by question, in the order given. */
function answersByQuestion(answers: readonly DiagnosticAnswer[]): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const { questionId, optionId } of answers)
    grouped.set(questionId, [...(grouped.get(questionId) ?? []), optionId]);
  return grouped;
}

/** Midpoint difference between two salary bands, or undefined unless both are set and the target is higher. */
export function salaryGap(current: string | undefined, target: string | undefined): number | undefined {
  const from = current ? SALARY_BAND_MIDPOINTS[current] : undefined;
  const to = target ? SALARY_BAND_MIDPOINTS[target] : undefined;
  if (from === undefined || to === undefined || to <= from) return undefined;
  return to - from;
}

function isValidPick(question: LongQuestion, picks: readonly string[]): boolean {
  if (picks.length === 0 || picks.length > (question.max ?? 1)) return false;
  if (new Set(picks).size !== picks.length) return false;
  if (!picks.every((pick) => question.options.includes(pick))) return false;
  return !(question.exclusive && picks.length > 1 && picks.includes(question.exclusive));
}

/** Validates the answers against the visible screens; returns them grouped, or null. */
function readLongAnswers(form: LongDiagnosticForm, answers: readonly DiagnosticAnswer[]): Map<string, string[]> | null {
  const grouped = answersByQuestion(answers);
  const stage = grouped.get('stage');
  const visible = visibleScreens(form, stage?.length === 1 ? stage[0] : undefined);
  const expected = new Set(visible.flatMap((screen) => screen.questions.map((question) => question.id)));
  if ([...grouped.keys()].some((questionId) => !expected.has(questionId))) return null;

  for (const screen of visible) {
    const answered = screen.questions.filter((question) => grouped.has(question.id));
    if (answered.length === 0 && screen.optional) continue;
    if (answered.length !== screen.questions.length) return null;
    if (!answered.every((question) => isValidPick(question, grouped.get(question.id) ?? []))) return null;
  }
  return grouped;
}

const LAID_BACK_TIMELINES = ['m6to12', 'noDate'];
const MANY_APPLICATIONS = ['a11to30', 'a31to60', 'a60plus'];

/** The ordered rules of the long form; the first match wins and C catches the rest. */
function longSegment(one: (id: string) => string | undefined, brakes: readonly string[]): Segment {
  const breakpoint = one('breakpoint');
  const heldBack = brakes.includes('layoffs') || brakes.includes('seniority');
  if (one('stage') === 'notStarted' || (heldBack && LAID_BACK_TIMELINES.includes(one('timeline') ?? ''))) return 'E';
  if (breakpoint === 'noDirection' || brakes.includes('noDirection')) return 'C';
  const unanswered =
    breakpoint === 'notCalled' || (one('interviews') === 'i0' && MANY_APPLICATIONS.includes(one('applications') ?? ''));
  if (unanswered && one('channel') === 'portals') return 'B';
  if (breakpoint === 'notCalled') return 'A';
  if (breakpoint === 'firstInterview' || breakpoint === 'finals') return 'D';
  // An offer that pays no more than today is a money problem, not an interview one (Laura's tree, 6/11/2026).
  if (breakpoint === 'offerNotWorth') return 'M';
  return 'C';
}

function scoreLong(form: LongDiagnosticForm, answers: readonly DiagnosticAnswer[]): DiagnosticResult | null {
  const grouped = readLongAnswers(form, answers);
  if (!grouped) return null;
  const one = (id: string) => grouped.get(id)?.[0];
  const brakes = grouped.get('brakes') ?? [];
  const weights = LONG_SCORING_WEIGHTS;

  const segment = longSegment(one, brakes);
  const gap = salaryGap(one('currentSalary'), one('targetSalary'));
  // An offer that does not pay is already the M root cause: the second brake is another one.
  const money = segment !== 'M' && (gap !== undefined || one('ai') === 'unrecognized');
  const secondBrake: SecondBrake | undefined = money
    ? 'money'
    : brakes.includes('englishInterviews')
      ? 'english'
      : undefined;

  const urgency = weights.urgency[one('stage') === 'unemployed' ? 'unemployed' : (one('timeline') ?? '')] ?? 0;
  const score =
    urgency +
    (weights.seniority[one('experience') ?? ''] ?? 0) +
    (weights.segment[segment] ?? 0) +
    (weights.targetSalary[one('targetSalary') ?? ''] ?? 0) +
    (weights.budget[one('budget') ?? ''] ?? 0);

  let classification = classify(score, weights.classification);
  const hotBlocked = (segment === 'E' && urgency < weights.criterionMax) || one('budget') === 'free';
  if (classification === 'hot' && hotBlocked) classification = 'warm';

  return {
    segment,
    score,
    maxScore: weights.criterionMax * 5,
    classification,
    nextStep: SEGMENT_TOOL[segment],
    ...(secondBrake ? { secondBrake } : {}),
    ...(gap !== undefined ? { salaryGap: gap } : {}),
  };
}

/** The result funnel, shared by both forms: everything before the break works, everything after waits. */
export const FUNNEL_STAGES = ['decision', 'direction', 'application', 'interview', 'offer'] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

const SEGMENT_STAGE: Record<Segment, FunnelStage> = {
  E: 'decision',
  C: 'direction',
  A: 'application',
  B: 'application',
  D: 'interview',
  M: 'offer',
};

/** Where the search breaks. */
export function breakStage(segment: Segment): FunnelStage {
  return SEGMENT_STAGE[segment];
}

/** `pro`: the Pro plan on /pricing; `tool`: the segment's free tool. */
export type CtaTarget = 'pro' | 'tool';

/** Long form only: the result CTAs by lead temperature. Cold leads start with the free tool. */
export interface CtaPlan {
  primary: CtaTarget;
  secondary: CtaTarget;
}

export function ctaRouting(classification: Classification): CtaPlan {
  if (classification === 'cold') return { primary: 'tool', secondary: 'pro' };
  return { primary: 'pro', secondary: 'tool' };
}

/**
 * What `/api/career-diagnostic` sends. Long-form tabs still on the previous
 * bundle only map call/offer/tool, so `pro` travels as the legacy `offer`
 * (which that bundle links to /oferta, redirected to the Pro plan).
 * TODO(#304, remove after 2026-12-31): send `pro` and drop `offer`.
 */
type WireCtaTarget = CtaTarget | 'offer';
export interface WireCtaPlan {
  primary: WireCtaTarget;
  secondary: WireCtaTarget;
}

const toWire = (target: CtaTarget): WireCtaTarget => (target === 'pro' ? 'offer' : target);

export function toWireCta(plan: CtaPlan): WireCtaPlan {
  return { primary: toWire(plan.primary), secondary: toWire(plan.secondary) };
}
