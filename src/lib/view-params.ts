/**
 * Query parameters that only remember how a page is being looked at (a tab or
 * a filter). Changing one is not a visit, so analytics leaves them out
 * when it decides whether the page changed. `useQueryParam` takes only these.
 */
export const VIEW_PARAMS = [
  'activity',
  'attention',
  'campaigns',
  'category',
  'days',
  'enrollment',
  'form',
  'funnel',
  'inactiveBefore',
  'segment',
  'sort',
  'status',
  'tab',
  'temperature',
  'tool',
] as const;

export type ViewParam = (typeof VIEW_PARAMS)[number];

/** The query string without view parameters, for comparing pages. */
export function withoutViewParams(search: string): string {
  const params = new URLSearchParams(search);
  for (const name of VIEW_PARAMS) params.delete(name);
  return params.toString();
}
