import { coverLetterSchema } from '@/lib/validations/cover-letter';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { fetchProfileContext } from '@/lib/api/profile-utils';
import { buildCoverLetterJobParams } from '@/lib/ai/features/cover-letter/params';
import type { Id } from '../../../../convex/_generated/dataModel';

export const maxDuration = 10;

const handler = createAiJobRoute({
  jobType: 'coverLetter',
  schema: coverLetterSchema,
  entitlement: { feature: 'coverLetter' },
  jobErrorMessage: 'Error al iniciar la generación de la carta',
  loadContext: async (auth, data) => ({ profileContext: await fetchProfileContext(auth, data.locale) }),
  buildJobParams: ({ company, role, jobDescription, cvContent, tone, locale }, context) =>
    buildCoverLetterJobParams(
      { company, role, jobDescription: jobDescription ?? '', cvContent: cvContent ?? '', tone, locale },
      context.profileContext,
    ),
  persistContext: ({ company, role, jobDescription, cvContent, tone, locale, jobApplicationId }) => ({
    feature: 'coverLetter',
    company,
    role,
    jobDescription: jobDescription || undefined,
    cvContent: cvContent || undefined,
    tone,
    locale,
    jobApplicationId: jobApplicationId as Id<'jobApplications'> | undefined,
  }),
});

export const POST = withRateLimit(withAuth(handler));
