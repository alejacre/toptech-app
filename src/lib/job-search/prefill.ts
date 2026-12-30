import { normalizeSeniority } from '../../../convex/lib/seniority';
import type { ExperienceValue, LevelValue, SeniorityLevel } from '@/lib/constants/form-options';

/**
 * Maps the onboarding profile onto each tool's own option values, so the
 * tools prefill instead of asking again. Unknown values map to null and the
 * tool keeps its default.
 */

export function salaryLevelFor(seniority: string | null | undefined): LevelValue | null {
  const band = normalizeSeniority(seniority);
  if (!band) return null;
  if (band !== 'staff') return band;
  // The staff band spans IC and leadership vocabularies; Salary Radar has a level for each.
  const raw = seniority ?? '';
  if (/director|executive|\bvp\b|chief/i.test(raw)) return 'director';
  if (/manager|lead|head/i.test(raw)) return 'manager';
  if (/principal/i.test(raw)) return 'principal';
  return 'staff';
}

export function experienceFor(years: number | null | undefined): ExperienceValue | null {
  if (years === null || years === undefined || !Number.isFinite(years) || years < 0) return null;
  // Buckets follow the option labels: "0-2", "3-5", "6-10", "10+".
  if (years <= 2) return '1';
  if (years <= 5) return '4';
  if (years < 10) return '7';
  return '12';
}

export function interviewSeniorityFor(seniority: string | null | undefined): SeniorityLevel | null {
  const band = normalizeSeniority(seniority);
  if (!band) return null;
  if (band === 'junior') return 'junior';
  if (band === 'mid') return 'ic';
  if (band === 'senior') return 'senior';
  return /manager|lead|director|head|executive|\bvp\b|chief/i.test(seniority ?? '') ? 'people-manager' : 'senior';
}

/**
 * The analyzed CV a tool preselects: the newest one (`recentRoasts` comes
 * newest first) that is not known to lack text, only while nothing else gave
 * the tool a CV — no pick yet and no Mi CV text. A scanned PDF is analyzed
 * from its image and stored with no text, so `withoutText` lists the ones
 * already found empty. Null keeps the current state.
 */
export function defaultCvPick(
  recentRoasts: readonly { id: string }[] | undefined,
  current: { selectedRoastId: string | null; cvContent: string },
  withoutText: readonly string[] = [],
): string | null {
  if (current.selectedRoastId || current.cvContent.trim()) return null;
  return recentRoasts?.find((roast) => !withoutText.includes(roast.id))?.id ?? null;
}

/**
 * Whether the CV a tool will send is the saved Mi CV: its text is still the
 * one preloaded from Mi CV and no analyzed CV is picked.
 */
export function usesSavedResume(current: {
  cvContent: string;
  savedResumeText: string | null;
  selectedRoastId: string | null;
}): boolean {
  return !current.selectedRoastId && !!current.savedResumeText?.trim() && current.cvContent === current.savedResumeText;
}
