export type BadgeIcon =
  'trophy' | 'star' | 'flame' | 'target' | 'rocket' | 'crown' | 'zap' | 'shield' | 'send' | 'mic' | 'calendar';

type BadgeCategory = 'outcome' | 'preparation' | 'tools';

export interface BadgeDefinition {
  id: string;
  icon: BadgeIcon;
  category: BadgeCategory;
}

/**
 * Every badge, in gallery order: search outcomes first (they are what the
 * search is for), then preparation, then tool firsts. Names and descriptions
 * live in `badges.items.<id>` in messages/*.json; conditions are evaluated
 * server-side in convex/achievements.ts.
 */
export const BADGES: BadgeDefinition[] = [
  { id: 'first_candidatura', icon: 'rocket', category: 'outcome' },
  { id: 'first_applied', icon: 'send', category: 'outcome' },
  { id: 'first_real_interview', icon: 'mic', category: 'outcome' },
  { id: 'first_offer', icon: 'trophy', category: 'outcome' },
  { id: 'five_tailored', icon: 'target', category: 'outcome' },
  { id: 'four_week_streak', icon: 'calendar', category: 'outcome' },
  { id: 'five_candidaturas', icon: 'flame', category: 'outcome' },
  { id: 'full_prep', icon: 'crown', category: 'preparation' },
  { id: 'three_full_preps', icon: 'trophy', category: 'preparation' },
  { id: 'score_80', icon: 'shield', category: 'preparation' },
  { id: 'first_roast', icon: 'flame', category: 'tools' },
  { id: 'first_resume', icon: 'star', category: 'tools' },
  { id: 'brand_boost', icon: 'star', category: 'tools' },
  { id: 'first_salary', icon: 'target', category: 'tools' },
  { id: 'first_cover_letter', icon: 'star', category: 'tools' },
  { id: 'first_interview', icon: 'zap', category: 'tools' },
  { id: 'all_tools', icon: 'trophy', category: 'tools' },
];

export const BADGE_MAP = Object.fromEntries(BADGES.map((b) => [b.id, b])) as Record<string, BadgeDefinition>;
