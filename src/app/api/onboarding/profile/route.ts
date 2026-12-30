import { onboardingProfileSchema } from '@/lib/validations/onboarding';
import { withRateLimit, withUserRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { prepareOnboardingProfile, SUB_STEP_ROUTES, SUB_STEP_TIER } from '@/lib/api/sub-step-ai-jobs';

export const maxDuration = 10;

const handler = createAiJobRoute({
  jobType: 'onboardingProfile',
  schema: onboardingProfileSchema,
  tier: SUB_STEP_TIER,
  jobErrorMessage: 'Error generando perfil',
  buildJobParams: (data) => prepareOnboardingProfile(data).params,
});

// Per IP, then per user: the user bucket is shared with the user MCP tool for this route.
export const POST = withRateLimit(withAuth(withUserRateLimit(handler, undefined, SUB_STEP_ROUTES.onboardingProfile)));
