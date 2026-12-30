import { keepStatedSkills } from './stated-skills';

export interface OnboardingAnswer {
  question: string;
  response: string;
  responseMethod: string;
}

/**
 * The `onboarding.upsertProfile` args for a finished onboardingProfile job:
 * the model's summary and structured profile, keeping only the skills the user
 * named, the mode, and the aspiration answers when there are any. The web
 * wizard and the user MCP save the profile through this one rule.
 */
export function buildOnboardingProfileUpsert(options: {
  result: Record<string, unknown>;
  rawResponses: OnboardingAnswer[];
  mode: 'quick' | 'interview' | null | undefined;
  aspirations: Record<string, string | undefined>;
}) {
  const { result, rawResponses, mode, aspirations } = options;
  const structuredProfile = result.structuredProfile as Record<string, unknown> | undefined;
  return {
    summary: result.summary as string,
    structuredProfile: {
      ...structuredProfile,
      // Only skills the user named: these count as confirmed facts later.
      keySkills: keepStatedSkills(structuredProfile?.keySkills, rawResponses),
      onboardingMode: mode ?? 'quick',
      ...(Object.keys(aspirations).length > 0
        ? {
            aspirations: {
              trackPreference: aspirations.trackPreference,
              targetRole: aspirations.targetRole,
              targetSeniority: aspirations.targetSeniority,
            },
          }
        : {}),
    },
    rawResponses,
  };
}

export interface FollowUpQuestion {
  question: string;
  placeholder: string;
}

/** The usable follow-up questions of a finished onboardingFollowUp job. */
export function parseFollowUpQuestions(data: Record<string, unknown>): FollowUpQuestion[] {
  return Array.isArray(data.questions)
    ? data.questions.flatMap((candidate) => {
        if (!candidate || typeof candidate !== 'object') return [];
        const { question, placeholder } = candidate as Record<string, unknown>;
        if (typeof question !== 'string' || question.trim().length === 0) return [];
        return [{ question, placeholder: typeof placeholder === 'string' ? placeholder : '' }];
      })
    : [];
}
