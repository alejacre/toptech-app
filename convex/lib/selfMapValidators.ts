import { v, type Infer } from 'convex/values';

/** Self Mapping shapes shared by the schema, the job context and the output check. */

export const selfMapWorkModeValidator = v.union(
  v.literal('remote'),
  v.literal('hybrid'),
  v.literal('onsite'),
  v.literal('any'),
);

export const selfMapPreferencesValidator = v.object({
  wants: v.string(),
  avoid: v.string(),
  workMode: selfMapWorkModeValidator,
  location: v.optional(v.string()),
  targetSalary: v.optional(v.number()),
  currencyCode: v.string(),
});

export const selfMapDiscardedValidator = v.object({ title: v.string(), reason: v.string() });

export const selfMapRoleValidator = v.object({
  title: v.string(),
  fit: v.number(),
  why: v.string(),
  transferableSkills: v.array(v.object({ market: v.string(), evidence: v.string() })),
  atsKeywords: v.array(v.string()),
  salary: v.optional(v.object({ min: v.number(), max: v.number(), currencyCode: v.string() })),
  companies: v.array(v.object({ name: v.string(), why: v.string() })),
  contactTitles: v.array(v.string()),
});

export type SelfMapPreferences = Infer<typeof selfMapPreferencesValidator>;
export type SelfMapRoleDoc = Infer<typeof selfMapRoleValidator>;
