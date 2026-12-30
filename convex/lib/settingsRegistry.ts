/**
 * Every runtime setting an admin can change (`settings` table, `settings.*`
 * and the MCP settings tools): its default, the values it accepts and what it
 * does. A key not listed here has no reader, so writes refuse it. A stored row
 * whose value does not pass the check reads as the default.
 */
import type { QueryCtx } from '../_generated/server';

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

interface SettingSpec<T> {
  default: T;
  /** The values the key accepts; `'true'` is not `true`. */
  validate: (value: unknown) => value is T;
  description: string;
}

export const SETTINGS = {
  'cleanup.purgeUnreferencedUploads': {
    default: false,
    validate: isBoolean,
    description:
      'Daily purge deletes unreferenced non-audio uploads; off only reports them. Turn on after the reviewed dry-run.',
  },
  'newsletter.pendingPurgeEnabled': {
    default: false,
    validate: isBoolean,
    description:
      'The purge of unconfirmed newsletter sign-ups deletes rows; off only reports them. Turn on after checking a dry-run report.',
  },
  'jobApplications.stopWritingLegacyDetailFields': {
    default: false,
    validate: isBoolean,
    description:
      'Application writes keep the job description and notes only in jobApplicationDetails and clear them from jobApplications; off writes both. Turn on after the details backfill reports eligible 0 (docs/decisions/0016-job-application-details.md).',
  },
} satisfies Record<string, SettingSpec<unknown>>;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = (typeof SETTINGS)[K]['default'];

export function isSettingKey(key: string): key is SettingKey {
  return Object.prototype.hasOwnProperty.call(SETTINGS, key);
}

/** Throws unless `key` is a registered setting and `value` fits it. */
export function assertSettingValue(key: string, value: unknown): void {
  if (!isSettingKey(key)) throw new Error(`Unknown setting: ${key}`);
  if (!SETTINGS[key].validate(value)) throw new Error(`Invalid value for setting ${key}`);
}

/** The stored value of `key` when it fits, else its default. */
export async function readSetting<K extends SettingKey>(ctx: Pick<QueryCtx, 'db'>, key: K): Promise<SettingValue<K>> {
  const row = await ctx.db
    .query('settings')
    .withIndex('by_key', (q) => q.eq('key', key))
    .first();
  const spec: SettingSpec<SettingValue<K>> = SETTINGS[key];
  return row !== null && spec.validate(row.value) ? row.value : spec.default;
}
