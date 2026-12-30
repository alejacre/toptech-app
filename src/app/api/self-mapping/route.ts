import { NextResponse } from 'next/server';
import { selfMappingSchema } from '@/lib/validations/self-mapping';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { fetchProfileContext } from '@/lib/api/profile-utils';
import { buildSelfMappingJobParams } from '@/lib/ai/features/self-mapping/params';
import { loadLatestCvText } from '@/lib/resume/latest-cv-text';

export const maxDuration = 60;

/** Start a Self Mapping: the saved CV plus the preference answers. Spends one `selfMapping` use on completion. */
const handler = createAiJobRoute({
  jobType: 'selfMapping',
  schema: selfMappingSchema,
  entitlement: { feature: 'selfMapping' },
  jobErrorMessage: 'Error al iniciar el Self Mapping',
  loadContext: async (auth, data) => {
    const [profileContext, cv] = await Promise.all([
      fetchProfileContext(auth, data.locale),
      loadLatestCvText(auth.convex),
    ]);
    // Roles without a CV are a guess: refuse before spending a use.
    if (!cv) return NextResponse.json({ success: false, code: 'no_cv', error: 'No CV to map' }, { status: 422 });
    return { profileContext, cv };
  },
  buildJobParams: ({ preferences, locale }, { profileContext, cv }) =>
    buildSelfMappingJobParams({ locale, cv, preferences, discarded: [], profileContext }),
  persistContext: ({ preferences, locale }) => ({ feature: 'selfMapping', preferences, locale }),
});

export const POST = withRateLimit(withAuth(handler));
