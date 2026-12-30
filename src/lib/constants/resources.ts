import { BookOpen, FileText, Folder, Library, Mail, Wrench, type LucideIcon } from 'lucide-react';

/**
 * Resource categories and helpers.
 * Actual resource data is now stored in Convex (resourceFiles table).
 * Category labels are now i18n'd - use the `key` property with useTranslations('tools.resources.categories').
 */

export type CategoryId = 'all' | 'cv' | 'cover' | 'guide' | 'tool';

export interface Category {
  id: CategoryId;
  /** i18n key for translation lookup */
  key: string;
  /** Interface icon, coloured by the surrounding text (no emoji: they ignore dark and high-contrast colours). */
  icon: LucideIcon;
}

export const categories: Category[] = [
  { id: 'all', key: 'all', icon: Library },
  { id: 'cv', key: 'cv', icon: FileText },
  { id: 'cover', key: 'cover', icon: Mail },
  { id: 'guide', key: 'guide', icon: BookOpen },
  { id: 'tool', key: 'tool', icon: Wrench },
];

export const CATEGORY_VALUES: CategoryId[] = categories.map((c) => c.id);

export function getCategoryIcon(categoryId: string): LucideIcon {
  return categories.find((c) => c.id === categoryId)?.icon ?? Folder;
}
