// No imports: `onboarding.updateProfileField` and the user MCP tool that calls it read the same list.

/** The type `schema.ts` stores for an editable profile field. */
export type ProfileValueKind = 'string' | 'number' | 'strings';

/**
 * Profile fields a user may edit one at a time, by dot-notation path into
 * `userProfiles` (the MCP tool and the profile view send these), with the
 * type each one holds.
 */
export const EDITABLE_PROFILE_FIELDS = {
  summary: 'string',
  'structuredProfile.sector': 'string',
  'structuredProfile.seniorityLevel': 'string',
  'structuredProfile.yearsOfExperience': 'number',
  'structuredProfile.primaryObjective': 'string',
  'structuredProfile.painPoints': 'strings',
  'structuredProfile.jobSearchStatus': 'string',
  'structuredProfile.keySkills': 'strings',
  'structuredProfile.targetRole': 'string',
  'structuredProfile.aspirations.trackPreference': 'string',
  'structuredProfile.aspirations.targetRole': 'string',
  'structuredProfile.aspirations.targetSeniority': 'string',
} as const satisfies Record<string, ProfileValueKind>;

export type EditableProfileField = keyof typeof EDITABLE_PROFILE_FIELDS;

export function isEditableProfileField(field: string): field is EditableProfileField {
  return Object.prototype.hasOwnProperty.call(EDITABLE_PROFILE_FIELDS, field);
}
