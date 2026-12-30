export const ANIMATION = {
  duration: {
    fast: 0.2,
    normal: 0.3,
    slow: 0.5,
  },
  entrance: {
    y: 20,
    stagger: 0.1,
  },
  reveal: {
    duration: 0.5,
    offset: 40,
  },
  ease: {
    default: [0.25, 0.4, 0.25, 1] as const,
    smooth: [0.4, 0, 0.2, 1] as const,
    hero: [0.16, 1, 0.3, 1] as const,
  },
} as const;

// Semantic tones. The visual identity has three colours (off-white, dark grey,
// teal); the status tones are the only other colours in the UI and always mean
// the same thing. Explicit class strings keep Tailwind's scanner working.
export const STATUS_COLORS = {
  success: {
    text: 'text-success',
    bg: 'bg-success',
    bgSubtle: 'bg-success/10',
    bgHover: 'hover:bg-success/20',
    border: 'border-success/30',
    ring: 'ring-success/30',
    stroke: 'stroke-success',
  },
  warning: {
    text: 'text-warning',
    bg: 'bg-warning',
    bgSubtle: 'bg-warning/10',
    bgHover: 'hover:bg-warning/20',
    border: 'border-warning/30',
    ring: 'ring-warning/30',
    stroke: 'stroke-warning',
  },
  danger: {
    text: 'text-destructive',
    bg: 'bg-destructive',
    bgSubtle: 'bg-destructive/10',
    bgHover: 'hover:bg-destructive/20',
    border: 'border-destructive/30',
    ring: 'ring-destructive/30',
    stroke: 'stroke-destructive',
  },
  accent: {
    text: 'text-accent-link',
    bg: 'bg-accent',
    bgSubtle: 'bg-accent/10',
    bgHover: 'hover:bg-accent/20',
    border: 'border-accent/30',
    ring: 'ring-accent/30',
    stroke: 'stroke-accent',
  },
  neutral: {
    text: 'text-muted-foreground',
    bg: 'bg-muted-foreground',
    bgSubtle: 'bg-muted',
    bgHover: 'hover:bg-muted-foreground/15',
    border: 'border-border',
    ring: 'ring-border',
    stroke: 'stroke-muted-foreground',
  },
} as const;

export type StatusColorKey = keyof typeof STATUS_COLORS;
export type StatusColorValue = (typeof STATUS_COLORS)[StatusColorKey];
export type ScoreTone = 'success' | 'warning' | 'danger';

/** Single threshold rule for every 0–100 score in the product. */
export function getScoreTone(score: number): ScoreTone {
  if (score >= 70) return 'success';
  if (score >= 50) return 'warning';
  return 'danger';
}

export function getScoreColors(score: number): StatusColorValue {
  return STATUS_COLORS[getScoreTone(score)];
}

// Feature (tool) keys. Every tool shares the brand accent; the key is kept so
// call sites stay descriptive and a tool can be restyled in one place.
export type FeatureKey =
  | 'cv'
  | 'salary'
  | 'linkedin'
  | 'interview'
  | 'coverLetter'
  | 'resume'
  | 'selfMap'
  | 'jobTracker'
  | 'profile'
  | 'resources';

export interface FeatureColorConfig {
  text: string;
  bg: string;
  bgSubtle: string;
  border: string;
  borderSubtle: string;
  hoverBorder: string;
}

const ACCENT_FEATURE_COLORS: FeatureColorConfig = {
  text: 'text-accent-link',
  bg: 'bg-accent',
  bgSubtle: 'bg-accent/10',
  border: 'border-accent',
  borderSubtle: 'border-accent/30',
  hoverBorder: 'hover:border-accent/50',
};

export const FEATURE_COLORS: Record<FeatureKey, FeatureColorConfig> = {
  cv: ACCENT_FEATURE_COLORS,
  salary: ACCENT_FEATURE_COLORS,
  linkedin: ACCENT_FEATURE_COLORS,
  interview: ACCENT_FEATURE_COLORS,
  coverLetter: ACCENT_FEATURE_COLORS,
  resume: ACCENT_FEATURE_COLORS,
  selfMap: ACCENT_FEATURE_COLORS,
  jobTracker: ACCENT_FEATURE_COLORS,
  profile: ACCENT_FEATURE_COLORS,
  resources: ACCENT_FEATURE_COLORS,
};

export const SPACING = {
  section: {
    sm: 'py-10 md:py-14',
  },
  card: {
    sm: 'p-4',
    md: 'p-4 sm:p-6',
    lg: 'p-4 sm:p-6 md:p-8',
  },
} as const;
