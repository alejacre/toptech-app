/**
 * One seniority scale for the job-search features. Profiles carry free-ish
 * values: quick onboarding stores "Junior" / "Mid" / "Senior" / "Lead/Manager+",
 * the AI profile "junior" … "executive", aspirations "staff" / "director_plus",
 * and titles such as "Chief Data Officer".
 * Keep it free of `@/` aliases: Convex bundles it.
 */
export type SeniorityBand = 'junior' | 'mid' | 'senior' | 'staff';

export function normalizeSeniority(raw: string | null | undefined): SeniorityBand | null {
  const value = raw?.trim().toLowerCase();
  if (!value) return null;
  if (value.startsWith('junior') || value === 'entry' || value === 'intern') return 'junior';
  if (value.startsWith('mid')) return 'mid';
  if (value.startsWith('senior')) return 'senior';
  if (/^(staff|principal|lead|manager|director|executive|head|vp|chief)/.test(value)) return 'staff';
  return null;
}
