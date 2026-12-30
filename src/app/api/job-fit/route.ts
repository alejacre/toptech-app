import { NextResponse } from 'next/server';
import { jobFitSchema } from '@/lib/validations/job-fit';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { loadJobFitForApplication } from '@/lib/api/job-fit-context';

export const maxDuration = 60;

const handler = createAiJobRoute({
  jobType: 'jobFit',
  schema: jobFitSchema,
  entitlement: { feature: 'jobFit' },
  jobErrorMessage: 'Error al iniciar el análisis de compatibilidad',
  loadContext: async (auth, data) => {
    const fit = await loadJobFitForApplication(auth, data);
    if (fit.ok) return fit;
    if (fit.code === 'not_found') return NextResponse.json({ error: 'Candidatura no encontrada' }, { status: 404 });
    if (fit.code === 'no_description') {
      return NextResponse.json({ error: 'La candidatura no tiene descripción del puesto' }, { status: 400 });
    }
    return NextResponse.json({ success: false, code: 'no_cv', error: 'No CV to compare' }, { status: 422 });
  },
  buildJobParams: (_data, fit) => fit.params,
  persistContext: (_data, fit) => ({ feature: 'jobFit', jobApplicationId: fit.job._id }),
});

export const POST = withRateLimit(withAuth(handler));
