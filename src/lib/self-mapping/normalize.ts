import { foldText } from '../utils/fold-text';

/**
 * Self Mapping roles as they are saved. The model's answer passes through
 * `normalizeSelfMapRoles` before it is stored, on the first map and on every
 * recompute, so the row is bounded and a discarded role never comes back.
 */
interface SelfMapSalary {
  min: number;
  max: number;
  currencyCode: string;
}

export interface SelfMapRole {
  title: string;
  fit: number;
  why: string;
  transferableSkills: { market: string; evidence: string }[];
  atsKeywords: string[];
  salary?: SelfMapSalary;
  companies: { name: string; why: string }[];
  contactTitles: string[];
}

export interface DiscardedRole {
  title: string;
  reason: string;
}

export const MAX_ROLES = 20;
const MAX_SKILLS = 5;
const MAX_KEYWORDS = 12;
const MAX_COMPANIES = 5;
const MAX_CONTACT_TITLES = 4;

/** Identity of a role title: case, accents and spacing do not make a new role. */
export function roleKey(title: string): string {
  return foldText(title).replace(/\s+/g, ' ').trim();
}

/**
 * The submitted discards that name a role on the map, once each. A stale tab or
 * a repeated title must not ask the model for roles nothing was removed for.
 */
export function discardsOnMap(roles: { title: string }[], discarded: DiscardedRole[]): DiscardedRole[] {
  const onMap = new Set(roles.map((r) => roleKey(r.title)));
  const seen = new Set<string>();
  return discarded.filter((d) => {
    const key = roleKey(d.title);
    if (!onMap.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Titles of a map that stay after `discarded`: the recompute keeps them and only adds new roles. */
export function keptTitles(roles: { title: string }[], discarded: DiscardedRole[]): string[] {
  const gone = new Set(discarded.map((d) => roleKey(d.title)));
  return roles.map((r) => r.title).filter((title) => !gone.has(roleKey(title)));
}

const clampFit = (fit: number): number => (Number.isFinite(fit) ? Math.max(0, Math.min(100, Math.round(fit))) : 0);

function normalizeSalary(salary: SelfMapSalary | undefined): SelfMapSalary | undefined {
  if (!salary || !Number.isFinite(salary.min) || !Number.isFinite(salary.max)) return undefined;
  const min = Math.round(Math.min(salary.min, salary.max));
  const max = Math.round(Math.max(salary.min, salary.max));
  if (min <= 0) return undefined;
  return { min, max, currencyCode: salary.currencyCode };
}

export function normalizeSelfMapRoles(roles: SelfMapRole[], discarded: DiscardedRole[]): SelfMapRole[] {
  const seen = new Set(discarded.map((d) => roleKey(d.title)));
  const kept: SelfMapRole[] = [];
  for (const role of [...roles].sort((a, b) => clampFit(b.fit) - clampFit(a.fit))) {
    const title = role.title.replace(/\s+/g, ' ').trim();
    const key = roleKey(title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const salary = normalizeSalary(role.salary);
    kept.push({
      title,
      fit: clampFit(role.fit),
      why: role.why,
      transferableSkills: role.transferableSkills.slice(0, MAX_SKILLS),
      atsKeywords: role.atsKeywords.slice(0, MAX_KEYWORDS),
      ...(salary && { salary }),
      companies: role.companies.slice(0, MAX_COMPANIES),
      contactTitles: role.contactTitles.slice(0, MAX_CONTACT_TITLES),
    });
    if (kept.length === MAX_ROLES) break;
  }
  return kept;
}
