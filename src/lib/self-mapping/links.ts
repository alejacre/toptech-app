/**
 * Self Mapping never names real people: "who to contact" is a job title, and
 * this turns it into a LinkedIn people search the user runs themselves.
 */
export function linkedInPeopleSearchUrl(title: string, company?: string): string {
  const keywords = [title, company ?? ''].join(' ').replace(/\s+/g, ' ').trim();
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(keywords)}`;
}

/**
 * Salary Radar with the role prefilled, so the model's rough range can be
 * checked properly. Locale-free: the i18n `Link` (or `localizedPath`) adds the
 * locale segment.
 */
export function salaryRadarHref(role: string): string {
  return `/salary?role=${encodeURIComponent(role)}`;
}

/** The same path with an explicit locale segment, as the user MCP's absolute URLs carry it. */
export function salaryRadarPath(locale: string, role: string): string {
  return `/${locale}${salaryRadarHref(role)}`;
}
