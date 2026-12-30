import { discardedRoleSchema, selfMappingPreferencesSchema } from '@/lib/validations/self-mapping';

const preferences = selfMappingPreferencesSchema.shape;

/** The text inputs' `maxLength`, read from the schemas /api/self-mapping validates with. */
export const SELF_MAPPING_INPUT_LIMITS = {
  wants: preferences.wants.unwrap().maxLength ?? undefined,
  avoid: preferences.avoid.unwrap().maxLength ?? undefined,
  location: preferences.location.unwrap().maxLength ?? undefined,
  discardReason: discardedRoleSchema.shape.reason.maxLength ?? undefined,
};
