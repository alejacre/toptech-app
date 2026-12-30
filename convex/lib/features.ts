import type { PrepStep } from './tables';

/**
 * The product's tools and the names each subsystem stores for them. The
 * stored names differ for history (Brand Boost is `linkedin` in events and
 * error logs, `brandBoost` in feedback and badges); they are persisted, so
 * they stay, and every list below derives from this one catalogue.
 */
interface Tool {
  label: string;
  /** `featureEvents.feature` and `errorLogs.feature`; the admin funnel rows. */
  event: string;
  /** `feedback.feature`, for the tools with a feedback prompt. */
  feedback?: string;
  /** `achievements.checkAndAward` trigger: the tool's first run earns `firstUseBadge`. */
  trigger?: string;
  firstUseBadge?: string;
  prepStep?: PrepStep;
}

export const TOOLS = {
  cvRoast: {
    label: 'CV Roast',
    event: 'cvRoast',
    feedback: 'cvRoast',
    trigger: 'cvRoast',
    firstUseBadge: 'first_roast',
    prepStep: 'cvRoast',
  },
  salary: {
    label: 'Salary',
    event: 'salary',
    feedback: 'salaryRadar',
    trigger: 'salary',
    firstUseBadge: 'first_salary',
    prepStep: 'salary',
  },
  brandBoost: {
    label: 'Brand Boost',
    event: 'linkedin',
    feedback: 'brandBoost',
    trigger: 'brandBoost',
    firstUseBadge: 'brand_boost',
  },
  mockInterview: {
    label: 'Mock Interview',
    event: 'mockInterview',
    trigger: 'mockInterview',
    firstUseBadge: 'first_interview',
    prepStep: 'mockInterview',
  },
  coverLetter: {
    label: 'Cover Letter',
    event: 'coverLetter',
    trigger: 'coverLetter',
    firstUseBadge: 'first_cover_letter',
    prepStep: 'coverLetter',
  },
  resumeBuilder: {
    label: 'Resume Builder',
    event: 'resumeBuilder',
    feedback: 'resumeBuilder',
    trigger: 'resume',
    firstUseBadge: 'first_resume',
    prepStep: 'resume',
  },
  jobFit: { label: 'Job Fit', event: 'jobFit' },
  selfMapping: { label: 'Self Mapping', event: 'selfMapping' },
} as const satisfies Record<string, Tool>;

type Tools = typeof TOOLS;
type ToolId = keyof Tools;
type Field<K extends keyof Tool> = { [T in ToolId]: Tools[T] extends Record<K, infer V> ? V : never }[ToolId];

const toolList = Object.values(TOOLS) as Tool[];

/** Features of the admin funnel (`featureEvents.track`), in display order. */
export const FUNNEL_FEATURES = toolList.map((tool) => tool.event) as Field<'event'>[];
export type FunnelFeature = Field<'event'>;

/** Feedback topics: the tools with a feedback prompt plus `general`. */
export const FEEDBACK_FEATURES = [...toolList.flatMap((tool) => (tool.feedback ? [tool.feedback] : [])), 'general'] as (
  Field<'feedback'> | 'general'
)[];
export type FeedbackFeature = (typeof FEEDBACK_FEATURES)[number];

/** First-use badge of each tool trigger. */
export const FIRST_USE_BADGES: Readonly<Record<string, string>> = Object.fromEntries(
  toolList.flatMap((tool) => (tool.trigger && tool.firstUseBadge ? [[tool.trigger, tool.firstUseBadge]] : [])),
);

/** Tool triggers of `achievements.checkAndAward`, besides `jobApplication` and `streak`. */
export const TOOL_TRIGGERS = toolList.flatMap((tool) => (tool.trigger ? [tool.trigger] : [])) as Field<'trigger'>[];

/** Readable name of a stored event or error-log feature. */
export function featureLabel(event: string): string | undefined {
  return toolList.find((tool) => tool.event === event)?.label;
}
