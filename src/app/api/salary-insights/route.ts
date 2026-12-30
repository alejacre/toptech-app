import { salaryAnalysisSchema } from '@/lib/validations';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { fetchProfileContext } from '@/lib/api/profile-utils';
import { buildSalaryJobParams } from '@/lib/ai/features/salary/params';
import type { Id } from '../../../../convex/_generated/dataModel';

export const maxDuration = 10;

const handler = createAiJobRoute({
  jobType: 'salary',
  schema: salaryAnalysisSchema,
  entitlement: { feature: 'salary' },
  jobErrorMessage: 'Error al iniciar el análisis salarial',
  loadContext: async (auth, data) => ({ profileContext: await fetchProfileContext(auth, data.locale) }),
  buildJobParams: ({ locale, jobApplicationId: _jobApplicationId, ...salaryInput }, context) =>
    buildSalaryJobParams({ ...salaryInput, locale }, context.profileContext),
  persistContext: ({ locale, jobApplicationId }) => ({
    feature: 'salary',
    locale,
    jobApplicationId: jobApplicationId as Id<'jobApplications'> | undefined,
  }),
});

export const POST = withRateLimit(withAuth(handler));
