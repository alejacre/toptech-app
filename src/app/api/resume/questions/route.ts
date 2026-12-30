import { resumeQuestionsSchema } from '@/lib/validations/resume-document';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createValidationErrorResponse } from '@/lib/api/utils';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { loadResumeQuestionsContext, RESUME_CONTEXT_ERRORS } from '@/lib/api/resume-assist-context';
import { buildResumeQuestionsJobParams } from '@/lib/ai/features/resume-assist/params';

export const maxDuration = 10;

/**
 * Up to three questions about one field, with ready answers from the person's
 * material when it has them. This job pays the assist; the rewrite that uses
 * the answers is free (see `aiJobs.create`, `prepaidByJobId`).
 */
const handler = createAiJobRoute({
  jobType: 'resumeQuestions',
  schema: resumeQuestionsSchema,
  validationErrorMessage: 'Datos inválidos',
  entitlement: { feature: 'resumeBuilder' },
  jobErrorMessage: 'No se pudieron preparar las preguntas',
  loadContext: async (auth, data) => {
    const context = await loadResumeQuestionsContext(auth, data);
    return context.ok ? context : createValidationErrorResponse(RESUME_CONTEXT_ERRORS[context.code]);
  },
  buildJobParams: (data, context) => buildResumeQuestionsJobParams(context.input, context.documentId, data.locale),
});

export const POST = withRateLimit(withAuth(handler));
