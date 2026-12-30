import { NextResponse } from 'next/server';
import { selfMappingRefineSchema } from '@/lib/validations/self-mapping';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { fetchProfileContext } from '@/lib/api/profile-utils';
import { createValidationErrorResponse } from '@/lib/api/utils';
import { buildSelfMappingJobParams } from '@/lib/ai/features/self-mapping/params';
import { loadLatestCvText } from '@/lib/resume/latest-cv-text';
import { discardsOnMap, keptTitles } from '@/lib/self-mapping/normalize';
import { api } from '../../../../../convex/_generated/api';

export const maxDuration = 60;

/**
 * Recompute the caller's latest map without the roles they discarded. Spends no
 * use: the map already did, and Convex caps the recomputes per map.
 */
const handler = createAiJobRoute({
  jobType: 'selfMappingRefine',
  schema: selfMappingRefineSchema,
  jobErrorMessage: 'Error al recalcular el Self Mapping',
  loadContext: async (auth, data) => {
    const map = await auth.convex.query(api.selfMaps.getLatest, {});
    if (!map || map._id !== data.selfMapId) {
      return NextResponse.json({ success: false, error: 'Self map not found' }, { status: 404 });
    }
    if (map.refinementsLeft <= 0) {
      return NextResponse.json({ success: false, code: 'no_refinements_left' }, { status: 429 });
    }
    const discarded = discardsOnMap(map.roles, data.discarded);
    if (discarded.length === 0) return createValidationErrorResponse('None of the discarded roles is on the map');
    const [profileContext, cv] = await Promise.all([
      fetchProfileContext(auth, data.locale),
      loadLatestCvText(auth.convex),
    ]);
    if (!cv) return NextResponse.json({ success: false, code: 'no_cv', error: 'No CV to map' }, { status: 422 });
    return { map, discarded, profileContext, cv };
  },
  buildJobParams: ({ locale }, { map, discarded, profileContext, cv }) =>
    buildSelfMappingJobParams({
      locale,
      cv,
      preferences: map.preferences,
      discarded: [...map.discarded, ...discarded],
      keep: keptTitles(map.roles, discarded),
      newRoles: discarded.length,
      profileContext,
    }),
  persistContext: (_data, { map, discarded }) => ({ feature: 'selfMappingRefine', selfMapId: map._id, discarded }),
});

export const POST = withRateLimit(withAuth(handler));
