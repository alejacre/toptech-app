import { resumeAssistSchema } from '@/lib/validations/resume-document';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createValidationErrorResponse } from '@/lib/api/utils';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { loadResumeAssistContext, RESUME_CONTEXT_ERRORS } from '@/lib/api/resume-assist-context';
import { buildResumeAssistJobParams } from '@/lib/ai/features/resume-assist/params';

export const maxDuration = 10;

const handler = createAiJobRoute({
  jobType: 'resumeAssist',
  schema: resumeAssistSchema,
  validationErrorMessage: 'Datos inválidos',
  // The rewrite after a questions job carries its id; Convex verifies the prepayment before creating the job.
  entitlement: { feature: 'resumeBuilder', prepaid: (data) => Boolean(data.questionsJobId) },
  jobErrorMessage: 'No se pudo iniciar la asistencia',
  loadContext: async (auth, data) => {
    const context = await loadResumeAssistContext(auth, data);
    return context.ok ? context : createValidationErrorResponse(RESUME_CONTEXT_ERRORS[context.code]);
  },
  buildJobParams: (data, context) =>
    buildResumeAssistJobParams(context.input, context.documentId, data.locale, context.prepaidByJobId),
});

export const POST = withRateLimit(withAuth(handler));
