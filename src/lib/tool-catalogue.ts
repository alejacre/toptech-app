import {
  Briefcase,
  DollarSign,
  FileText,
  Flame,
  FolderOpen,
  Linkedin,
  Mail,
  Mic,
  Signpost,
  UserCircle,
  type LucideIcon,
} from 'lucide-react';
import type { FeatureKey } from '@/lib/constants/design-tokens';
import type { FeatureKey as PlanFeatureKey } from '@/lib/constants/plan-limits';
import type { AiJobType } from '@/lib/constants/ai-job-types';
import type { api } from '../../convex/_generated/api';

/**
 * The one list of the app's tools and journey steps. Every navigation surface
 * (sidebar, drawer, tools tab, journey strips, landing menus, sitemap), the
 * post-result suggestions and the assistant's page and result maps read it, so
 * a tool is added, renamed or moved in one place.
 */

export type History = typeof api.dashboard.getMyActivity._returnType;
export type MilestoneProgress = typeof api.milestones.getMyProgress._returnType;

export type ToolId =
  | 'selfMapping'
  | 'cvRoast'
  | 'resumeBuilder'
  | 'selfMap'
  | 'brandBoost'
  | 'firstApplication'
  | 'salary'
  | 'coverLetter'
  | 'mockInterview'
  | 'resources';

export type PhaseId = 'prepare' | 'execute' | 'practice';

/** Per-job preparation steps, as `jobApplications.getPreparationStatus` returns them. */
export type PrepKey = 'cvRoast' | 'resume' | 'coverLetter' | 'salary' | 'mockInterview';

/** Plan features a tool spends; job fit runs from a saved job, not from a tool of its own. */
export type BillingFeatureKey = Exclude<PlanFeatureKey, 'jobFit'>;

export interface ToolEntry {
  id: ToolId;
  href: string;
  icon: LucideIcon;
  /** Design-token key of the tool (colours, loading variant, PDF header). */
  featureKey: FeatureKey;
  /** Plan feature it meters, if any. */
  billingKey: BillingFeatureKey | null;
  /** `aiJobs.type` of its asynchronous run, when it has one (Mi CV runs several, none of them its own). */
  aiJobType?: AiJobType;
  /** Label under `nav`; journey-only steps (profile, first application) have none and stay out of the tool menus. */
  navLabelKey?: string;
  /** Label under `dashboard.journey`: the tool id. */
  labelKey: ToolId;
  /** Label under `landing.howItWorks.tools`, for the plan tools the landing lists. */
  landingLabelKey?: string;
  phase: PhaseId;
  /** Whether the user's activity completes the step; null for a step that never completes (Recursos). */
  completion: ((history: History, hasProfile: boolean) => boolean) | null;
  /** Where one saved result opens (`/cv-roast/<id>`). */
  resultHref?: (id: string) => string;
  /** Assistant tools whose saved result opens at `resultHref`. */
  resultTools?: readonly string[];
  /** Step of a job application's preparation this tool covers. */
  prepKey?: PrepKey;
  /** What the app suggests after a result of this tool. */
  nextAfterResult?: ToolId;
  /** `data-tour` value the guided tour highlights, when the tool has its own step. */
  tourAnchor?: string;
}

export interface PhaseEntry {
  id: PhaseId;
  /** Under `dashboard.journey`. */
  nameKey: string;
  descKey: string;
}

export const PHASE_LIST: readonly PhaseEntry[] = [
  { id: 'prepare', nameKey: 'phases.prepare', descKey: 'phases.prepareDesc' },
  { id: 'execute', nameKey: 'phases.execute', descKey: 'phases.executeDesc' },
  { id: 'practice', nameKey: 'phases.practice', descKey: 'phases.practiceDesc' },
];

/** In journey order: the order inside each phase is the order every surface shows. */
const TOOL_LIST: readonly Omit<ToolEntry, 'labelKey'>[] = [
  {
    id: 'selfMapping',
    href: '/onboarding',
    icon: UserCircle,
    featureKey: 'profile',
    billingKey: null,
    phase: 'prepare',
    completion: (_h, hasProfile) => hasProfile,
  },
  {
    id: 'cvRoast',
    href: '/cv-roast',
    icon: Flame,
    featureKey: 'cv',
    billingKey: 'cvRoast',
    aiJobType: 'cvRoast',
    navLabelKey: 'links.cvRoast',
    landingLabelKey: 'cvRoast',
    phase: 'prepare',
    completion: (h) => h.cvRoasts.length > 0,
    resultHref: (id) => `/cv-roast/${id}`,
    resultTools: ['run_cv_roast', 'run_cv_roast_from_saved'],
    prepKey: 'cvRoast',
    nextAfterResult: 'coverLetter',
  },
  {
    id: 'resumeBuilder',
    href: '/resume-builder',
    icon: FileText,
    featureKey: 'resume',
    billingKey: 'resumeBuilder',
    navLabelKey: 'links.resumeBuilder',
    landingLabelKey: 'resumeBuilder',
    phase: 'prepare',
    completion: (h) => h.resumeDocuments.length > 0 || h.generatedResumes.length > 0,
    resultHref: (id) => `/resume-builder/${id}`,
    // run_resume_builder is absent on purpose: its result is a legacy resume, not a
    // Mi CV document, so /resume-builder/<id> cannot open it (import_legacy_resume does).
    resultTools: [
      'create_resume_document',
      'duplicate_resume_document',
      'import_legacy_resume',
      'extract_resume_document',
    ],
    prepKey: 'resume',
    nextAfterResult: 'cvRoast',
  },
  {
    // Needs a CV, so it follows Mi CV. Not the onboarding "selfMapping" step above.
    id: 'selfMap',
    href: '/self-mapping',
    icon: Signpost,
    featureKey: 'selfMap',
    billingKey: 'selfMapping',
    aiJobType: 'selfMapping',
    navLabelKey: 'links.selfMap',
    phase: 'prepare',
    // `?? []`: during a release the new frontend can briefly meet the previous
    // Convex backend, whose activity has no `selfMaps` yet.
    completion: (h) => (h.selfMaps ?? []).length > 0,
  },
  {
    id: 'brandBoost',
    href: '/brand-boost',
    icon: Linkedin,
    featureKey: 'linkedin',
    billingKey: 'linkedin',
    aiJobType: 'linkedin',
    navLabelKey: 'links.brandBoost',
    landingLabelKey: 'linkedin',
    phase: 'prepare',
    completion: (h) => h.linkedinReviews.length > 0,
    resultHref: (id) => `/brand-boost/${id}`,
    resultTools: ['run_linkedin_review'],
    nextAfterResult: 'cvRoast',
  },
  {
    id: 'firstApplication',
    href: '/applications',
    icon: Briefcase,
    featureKey: 'jobTracker',
    billingKey: null,
    phase: 'execute',
    completion: (h) => h.jobApplications.length > 0,
  },
  {
    id: 'salary',
    href: '/salary',
    icon: DollarSign,
    featureKey: 'salary',
    billingKey: 'salary',
    aiJobType: 'salary',
    navLabelKey: 'links.salary',
    landingLabelKey: 'salary',
    phase: 'execute',
    completion: (h) => h.salaryAnalyses.length > 0,
    resultHref: (id) => `/salary/${id}`,
    resultTools: ['run_salary_analysis'],
    prepKey: 'salary',
    nextAfterResult: 'mockInterview',
  },
  {
    id: 'coverLetter',
    href: '/cover-letter',
    icon: Mail,
    featureKey: 'coverLetter',
    billingKey: 'coverLetter',
    aiJobType: 'coverLetter',
    navLabelKey: 'links.coverLetter',
    landingLabelKey: 'coverLetter',
    phase: 'execute',
    completion: (h) => h.coverLetters.length > 0,
    prepKey: 'coverLetter',
    nextAfterResult: 'mockInterview',
  },
  {
    id: 'mockInterview',
    href: '/mock-interview',
    icon: Mic,
    featureKey: 'interview',
    billingKey: 'mockInterview',
    aiJobType: 'mockInterviewVoice',
    navLabelKey: 'links.mockInterview',
    landingLabelKey: 'mockInterview',
    phase: 'practice',
    completion: (h) => h.mockInterviews.length > 0,
    resultHref: (id) => `/mock-interview/${id}`,
    resultTools: ['run_mock_interview'],
    prepKey: 'mockInterview',
    nextAfterResult: 'resumeBuilder',
  },
  {
    id: 'resources',
    href: '/resources',
    icon: FolderOpen,
    featureKey: 'resources',
    billingKey: null,
    navLabelKey: 'links.resources',
    phase: 'practice',
    completion: null,
    tourAnchor: 'resources',
  },
];

export const TOOLS: readonly ToolEntry[] = TOOL_LIST.map((tool) => ({ ...tool, labelKey: tool.id }));

const TOOL_BY_ID = new Map(TOOLS.map((tool) => [tool.id, tool]));
const TOOL_BY_FEATURE_KEY = new Map(TOOLS.map((tool) => [tool.featureKey, tool]));

export function getTool(id: ToolId): ToolEntry {
  const tool = TOOL_BY_ID.get(id);
  if (!tool) throw new Error(`Unknown tool ${id}`);
  return tool;
}

/** The tool behind a design-token key; the two vocabularies are one to one. */
export function toolByFeatureKey(featureKey: FeatureKey): ToolEntry {
  const tool = TOOL_BY_FEATURE_KEY.get(featureKey);
  if (!tool) throw new Error(`Unknown feature key ${featureKey}`);
  return tool;
}

/** The tool whose pages live under a locale-free path's first segment (`/cv-roast/<id>?jobId=…` is CV Roast). */
export function toolOfPath(path: string): ToolEntry | undefined {
  const section = path.split(/[?#]/)[0].split('/').find(Boolean);
  return section ? TOOLS.find((tool) => tool.href === `/${section}`) : undefined;
}

/** What the app suggests after a result of `id`, if anything. */
export function nextToolAfterResult(id: ToolId): ToolEntry | null {
  const next = TOOL_BY_ID.get(id)?.nextAfterResult;
  return next ? getTool(next) : null;
}

/** A tool that covers one step of a job application's preparation. */
export type JobPrepTool = ToolEntry & { prepKey: PrepKey };

/** Per-job preparation in the order the app walks it (checklist, assistant). */
export const JOB_PREP_TOOLS: readonly JobPrepTool[] = (
  ['cvRoast', 'resumeBuilder', 'coverLetter', 'salary', 'mockInterview'] as const
)
  .map(getTool)
  .filter((tool): tool is JobPrepTool => tool.prepKey !== undefined);

/** `href` opening the tool for a job; only job preparation steps open for one (Brand Boost reviews a profile). */
export function toolHrefForJob(tool: ToolEntry, jobId?: string | null): string {
  return jobId && tool.prepKey ? `${tool.href}?jobId=${jobId}` : tool.href;
}

// ── Navigation model ───────────────────────────────────────────────

export interface NavTool {
  id: ToolId;
  href: string;
  /** Under `nav`. */
  labelKey: string;
  icon: LucideIcon;
  featureKey: FeatureKey;
  tourAnchor?: string;
}

export interface NavCategory {
  /** Under `dashboard.journey`. */
  labelKey: string;
  /** `data-tour` value of the phase's group in the navigation: the phase id. */
  tourAnchor: PhaseId;
  tools: NavTool[];
}

/**
 * Tool groups of the sidebar, the drawer and the tools tab, in the journey's
 * phases. Profile and first application are journey steps, not tools: the
 * shell shows them as top-level entries instead.
 */
export const NAV_CATEGORIES: readonly NavCategory[] = PHASE_LIST.map((phase) => ({
  labelKey: phase.nameKey,
  tourAnchor: phase.id,
  tools: TOOLS.filter((tool) => tool.phase === phase.id && tool.navLabelKey).map((tool) => ({
    id: tool.id,
    href: tool.href,
    labelKey: tool.navLabelKey as string,
    icon: tool.icon,
    featureKey: tool.featureKey,
    ...(tool.tourAnchor && { tourAnchor: tool.tourAnchor }),
  })),
}));

/** Every tool with a menu entry, in journey order. */
export const NAV_TOOLS: readonly NavTool[] = NAV_CATEGORIES.flatMap((category) => category.tools);

// ── Journey progress ───────────────────────────────────────────────

export interface Phase extends PhaseEntry {
  tools: ToolEntry[];
}

/** The journey grouped by phase; the strips and the dashboard read it. */
export const PHASES: Phase[] = PHASE_LIST.map((phase) => ({
  ...phase,
  tools: TOOLS.filter((tool) => tool.phase === phase.id),
}));

/** Steps the journey counts (everything but Recursos). */
export const COMPLETABLE_TOOLS: readonly ToolEntry[] = TOOLS.filter((tool) => tool.completion !== null);

const PRIMARY_RECOMMENDATION_ORDER: readonly ToolId[] = ['selfMapping', 'cvRoast', 'brandBoost', 'firstApplication'];

/**
 * Keep the core journey stable even if secondary tools move between phases.
 * Once the foundation is complete, fall back to the visual phase order.
 */
const RECOMMENDATION_ORDER: readonly ToolEntry[] = [
  ...PRIMARY_RECOMMENDATION_ORDER.map(getTool),
  ...COMPLETABLE_TOOLS.filter((tool) => !PRIMARY_RECOMMENDATION_ORDER.includes(tool.id)),
];

function isToolCompleted(tool: ToolEntry, history: History, hasProfile: boolean): boolean {
  return tool.completion?.(history, hasProfile) ?? false;
}

export function getCompletedToolIds(history: History, hasProfile: boolean): ToolId[] {
  return COMPLETABLE_TOOLS.filter((tool) => isToolCompleted(tool, history, hasProfile)).map((tool) => tool.id);
}

/**
 * The one answer to "what should I do next?" on the journey. `justDone` is a
 * step the user finished a moment ago, which the activity query may not show yet.
 */
export function getNextRecommendedTool(history: History, hasProfile: boolean, justDone?: ToolId): ToolEntry | null {
  return (
    RECOMMENDATION_ORDER.find((tool) => tool.id !== justDone && !isToolCompleted(tool, history, hasProfile)) ?? null
  );
}

// ── Billing ────────────────────────────────────────────────────────

/** Plan feature behind each design-token key (null: not metered). */
export const UI_TO_BILLING_KEY = Object.fromEntries(TOOLS.map((tool) => [tool.featureKey, tool.billingKey])) as Record<
  FeatureKey,
  BillingFeatureKey | null
>;
