/** The three tools charted on the admin dashboard, in stacking order. */
export const TOOL_SERIES_KEYS = ['cv', 'salary', 'linkedin'] as const;

export type ToolSeriesKey = (typeof TOOL_SERIES_KEYS)[number];

/** Every tool shares the brand accent, so the series differ by strength, not hue. */
export const TOOL_SERIES_COLORS: Record<ToolSeriesKey, string> = {
  cv: 'bg-accent',
  salary: 'bg-accent/60',
  linkedin: 'bg-accent/30',
};
