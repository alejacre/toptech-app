import type { ResumeCareerLevel, ResumeDocumentContent } from '../../../convex/lib/resumeDocumentValidators';

/**
 * Deterministic CV review: free, instant and private (it runs in the browser on
 * every edit and never calls a model). It tells the person what to fix next;
 * the AI only enters when they ask for a rewrite of one finding.
 *
 * Findings carry an i18n key and params, not copy, so the editor words them in
 * the interface language. `path` is the field to focus; `aiFix` says which
 * assist can propose a fix.
 */

export type ReviewLevel = 'must' | 'should' | 'nice';
type ReviewSection = 'header' | 'summary' | 'experiences' | 'education' | 'skills' | 'languages' | 'customSections';

export interface ReviewIssue {
  /** Stable per finding (used as a list key). */
  id: string;
  /** i18n key under `tools.resumeBuilder.review.issues`. */
  key: string;
  level: ReviewLevel;
  section: ReviewSection;
  params?: Record<string, string | number>;
  path?: string;
  aiFix?: 'bullet' | 'summary';
}

interface ReviewOptions {
  careerLevel?: ResumeCareerLevel;
  /** Document language: decides which wording counts as a task description or first person. */
  locale: string;
}

// Unicode-aware end of word instead of `\b`: an ASCII `\b` after "Missions :",
// "aide à" or "participación en" never matches when a space follows.
const WEAK_OPENERS: Record<string, RegExp> = {
  es: /^(responsable de|encargad[oa] de|me encargaba|tareas de|funciones de|ayudaba|ayudar|participaci[oó]n en|realizaci[oó]n de|gesti[oó]n de|apoyo en)(?![\p{L}\p{N}])/iu,
  en: /^(responsible for|in charge of|duties included|tasks included|helped|assisted with|worked on|involved in)(?![\p{L}\p{N}])/iu,
  fr: /^(responsable de|en charge de|chargée? de|missions?\s*:|t[aâ]ches?\s*:|aide [àa]|participation [àa])(?![\p{L}\p{N}])/iu,
  it: /^(responsabile d[ie]|incaricat[oa] d[ie]|mansioni|compiti|aiutavo|supporto a|partecipazione a)(?![\p{L}\p{N}])/iu,
};

const FIRST_PERSON: Record<string, RegExp> = {
  es: /(^|\s)(yo|mi|mis)\s/i,
  // "I" only as a capital (the pronoun); "My"/"Me" also at the start of a bullet.
  en: /(^|\s)(I|[Mm]y|[Mm]e)\s/,
  fr: /(^|\s)((je|mon|ma|mes)\s|j['’])/i,
  it: /(^|\s)(io|mio|mia|miei)\s/i,
};

/** Data a Spanish/EU CV should not carry: it invites bias and is never needed to apply. */
const PERSONAL_DATA =
  /\b(dni|nie|fecha de nacimiento|estado civil|casad[oa]|solter[oa]|date of birth|marital status|date de naissance|situation familiale|data di nascita|stato civile)\b/i;

const SUMMARY_MAX = 650;
const BULLET_MAX = 230;
const WORDS_TWO_PAGES = 900;
const GAP_MONTHS = 6;

/** First letters of month names in es/en/fr/it, accent-free, mapped to 1-12. */
const MONTH_PREFIXES: Array<[RegExp, number]> = [
  [/^(ene|jan|gen)/, 1],
  [/^(feb|fev|fév)/, 2],
  [/^mar/, 3],
  [/^(abr|apr|avr)/, 4],
  [/^(may|mai|mag)/, 5],
  [/^(jun|juin|giu)/, 6],
  [/^(jul|juil|lug)/, 7],
  [/^(ago|aug|aou|aoû)/, 8],
  [/^(sep|set)/, 9],
  [/^(oct|ott)/, 10],
  [/^nov/, 11],
  [/^(dic|dec|déc)/, 12],
];

/** "03/2022", "Mar 2022", "septembre 2020" or "2022" as a month count; null without a year. */
function monthIndex(value: string | undefined): number | null {
  if (!value) return null;
  const numeric = value.match(/(?:(\d{1,2})[/.-])?((?:19|20)\d{2})/);
  if (!numeric) return null;
  let month = numeric[1] ? Math.min(12, Math.max(1, Number(numeric[1]))) : 1;
  const named = value.toLowerCase().match(/(\p{L}{3,})\.?\s+(?:de\s+)?(?:19|20)\d{2}/u);
  const byName = named ? MONTH_PREFIXES.find(([prefix]) => prefix.test(named[1]))?.[1] : undefined;
  if (!numeric[1] && byName) month = byName;
  return Number(numeric[2]) * 12 + (month - 1);
}

function isOngoing(value: string | undefined): boolean {
  return !value?.trim() || /actual|presente|hoy|present|current|aujourd|attuale|oggi/i.test(value);
}

function allText(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(allText);
  if (value && typeof value === 'object') return Object.values(value).flatMap(allText);
  return [];
}

function resumeWordCount(content: ResumeDocumentContent): number {
  return allText({ ...content, header: {} })
    .join(' ')
    .split(/\s+/)
    .filter(Boolean).length;
}

export function reviewResume(content: ResumeDocumentContent, { careerLevel, locale }: ReviewOptions): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  const add = (issue: Omit<ReviewIssue, 'key'> & { key?: string }) => issues.push({ key: issue.id, ...issue });
  const h = content.header;
  const student = careerLevel === 'student';
  const weakOpener = WEAK_OPENERS[locale] ?? WEAK_OPENERS.es;
  const firstPerson = FIRST_PERSON[locale] ?? FIRST_PERSON.es;

  if (!h.name?.trim()) add({ id: 'name', level: 'must', section: 'header', path: 'header.name' });
  if (!h.email?.trim()) add({ id: 'email', level: 'must', section: 'header', path: 'header.email' });
  if (!h.phone?.trim()) add({ id: 'phone', level: 'should', section: 'header', path: 'header.phone' });
  if (!h.location?.trim()) add({ id: 'location', level: 'should', section: 'header', path: 'header.location' });
  if (!h.headline?.trim()) add({ id: 'headline', level: 'should', section: 'header', path: 'header.headline' });

  const summary = content.summary.trim();
  if (!summary)
    add({
      id: 'summary-empty',
      key: 'summaryEmpty',
      level: 'must',
      section: 'summary',
      path: 'summary',
      aiFix: 'summary',
    });
  else if (summary.length > SUMMARY_MAX) {
    add({
      id: 'summary-long',
      key: 'summaryLong',
      level: 'should',
      section: 'summary',
      path: 'summary',
      aiFix: 'summary',
      params: { count: summary.length },
    });
  }

  if (content.experiences.length === 0) {
    if (!student) add({ id: 'no-experience', key: 'noExperience', level: 'must', section: 'experiences' });
    else if (content.customSections.every((s) => s.items.every((item) => !item.trim()))) {
      add({ id: 'no-projects', key: 'noProjects', level: 'should', section: 'customSections' });
    }
  }

  content.experiences.forEach((exp, i) => {
    const role = exp.role.trim() || exp.company.trim() || String(i + 1);
    if (!exp.startDate?.trim()) {
      add({
        id: `exp-${i}-dates`,
        key: 'noDates',
        level: 'should',
        section: 'experiences',
        path: `experiences.${i}.startDate`,
        params: { role },
      });
    }
    const filled = exp.bullets.filter((b) => b.trim());
    if (filled.length < 2) {
      add({
        id: `exp-${i}-few`,
        key: 'fewAchievements',
        level: 'should',
        section: 'experiences',
        path: exp.bullets.length > 0 ? `experiences.${i}.bullets.${exp.bullets.length - 1}` : `experiences.${i}.role`,
        params: { role },
      });
    }
    exp.bullets.forEach((raw, j) => {
      const bullet = raw.trim();
      if (!bullet) return;
      const path = `experiences.${i}.bullets.${j}`;
      const excerpt = bullet.length > 48 ? `${bullet.slice(0, 48)}…` : bullet;
      if (weakOpener.test(bullet)) {
        add({
          id: `${path}-weak`,
          key: 'weakOpener',
          level: 'should',
          section: 'experiences',
          path,
          aiFix: 'bullet',
          params: { excerpt },
        });
      } else if (!/\d/.test(bullet)) {
        add({
          id: `${path}-number`,
          key: 'noNumber',
          level: 'nice',
          section: 'experiences',
          path,
          aiFix: 'bullet',
          params: { excerpt },
        });
      }
      if (bullet.length > BULLET_MAX) {
        add({
          id: `${path}-long`,
          key: 'longBullet',
          level: 'nice',
          section: 'experiences',
          path,
          aiFix: 'bullet',
          params: { excerpt },
        });
      }
      if (firstPerson.test(` ${bullet}`)) {
        add({
          id: `${path}-first-person`,
          key: 'firstPerson',
          level: 'nice',
          section: 'experiences',
          path,
          params: { excerpt },
        });
      }
    });
  });

  // Gaps longer than six months with no role running, oldest first. A role is
  // measured against the latest end seen so far, not only the role before it,
  // so a long role that overlaps shorter ones still covers the time.
  const dated = content.experiences
    .map((exp, index) => ({
      index,
      start: monthIndex(exp.startDate),
      end: isOngoing(exp.endDate) ? Infinity : monthIndex(exp.endDate),
    }))
    .filter((e): e is { index: number; start: number; end: number } => e.start !== null && e.end !== null)
    .sort((a, b) => a.start - b.start);
  let covering = dated[0];
  let gaps = 0;
  for (const role of dated.slice(1)) {
    const months = role.start - covering.end;
    if (months > GAP_MONTHS) {
      add({
        id: `gap-${gaps}`,
        key: 'gap',
        level: 'nice',
        section: 'experiences',
        path: `experiences.${covering.index}.endDate`,
        params: { months },
      });
      gaps += 1;
    }
    if (role.end > covering.end) covering = role;
  }

  if (content.education.length === 0) {
    add({ id: 'no-education', key: 'noEducation', level: student ? 'must' : 'should', section: 'education' });
  }
  if (content.skills.length < 5)
    add({
      id: 'skills',
      key: 'fewSkills',
      level: 'should',
      section: 'skills',
      params: { count: content.skills.length },
    });
  if (content.languages.length === 0)
    add({ id: 'languages', key: 'noLanguages', level: 'should', section: 'languages' });

  if (allText(content).some((text) => PERSONAL_DATA.test(text))) {
    add({ id: 'personal-data', key: 'personalData', level: 'must', section: 'header' });
  }

  const words = resumeWordCount(content);
  if (words > WORDS_TWO_PAGES)
    add({ id: 'length', key: 'tooLong', level: 'should', section: 'experiences', params: { words } });

  return issues;
}

const PENALTY = { must: 12, should: 5, nice: 2 } as const;
const PENALTY_CAP = { must: 60, should: 30, nice: 14 } as const;

/**
 * 0-100 strength shown next to the document. Each finding costs points, capped
 * per level so a long list of details cannot sink a solid CV; anything still
 * essential keeps it below the green band (70, see `getScoreTone`).
 */
export function resumeStrength(content: ResumeDocumentContent, issues: ReviewIssue[]): number {
  const empty =
    !content.header.name && !content.summary && content.experiences.length === 0 && content.education.length === 0;
  if (empty) return 0;
  const count = (level: ReviewLevel) => issues.filter((issue) => issue.level === level).length;
  const penalty = (['must', 'should', 'nice'] as const).reduce(
    (sum, level) => sum + Math.min(PENALTY_CAP[level], count(level) * PENALTY[level]),
    0,
  );
  const score = Math.max(0, Math.min(100, 100 - penalty));
  return count('must') > 0 ? Math.min(score, 69) : score;
}
