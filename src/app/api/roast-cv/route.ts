import { cvRoastSchema } from '@/lib/validations';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { fetchProfileBlocks } from '@/lib/api/profile-utils';
import { buildCVRoastJobParams, isScannedCv } from '@/lib/ai/features/cv-roast/params';
import { uploadImageToStorage } from '@/lib/api/upload-image-to-storage';
import type { Id } from '../../../../convex/_generated/dataModel';

export const maxDuration = 60;

const handler = createAiJobRoute({
  jobType: 'cvRoast',
  schema: cvRoastSchema,
  entitlement: { feature: 'cvRoast' },
  jobErrorMessage: 'Error al iniciar el análisis',
  loadContext: async (auth, data) => {
    // The rendered page goes to Convex Storage, never inline on the job row: an
    // aiJobs document is capped at 1 MiB and a DOCX rendered through html2canvas
    // can exceed it ("Value is too large").
    const [profile, imageStorageIds] = await Promise.all([
      fetchProfileBlocks(auth, data.locale),
      data.cvImage
        ? uploadImageToStorage(auth.convex, data.cvImage.base64, data.cvImage.mediaType).then((id) => [id])
        : [],
    ]);
    return { ...profile, imageStorageIds };
  },
  buildJobParams: (data, context, plan) => ({
    ...buildCVRoastJobParams({
      cvContent: data.cvContent,
      brutalityLevel: data.brutalityLevel,
      targetRole: data.targetRole,
      cvImage: data.cvImage,
      inlineImage: false,
      locale: data.locale,
      company: data.company,
      jobDescription: data.jobDescription,
      profileContext: context.profileContext,
      confirmedFacts: context.confirmedFacts,
      modelTier: plan.tier,
    }),
    ...(context.imageStorageIds.length > 0 && { imageStorageIds: context.imageStorageIds }),
  }),
  persistContext: (data) => ({
    feature: 'cvRoast',
    // A scanned PDF is analyzed from its image; its placeholder text is not a CV.
    cvContent: isScannedCv(data.cvContent, data.cvImage) ? '' : data.cvContent,
    brutalityLevel: data.brutalityLevel,
    targetRole: data.targetRole,
    company: data.company,
    jobDescription: data.jobDescription,
    jobApplicationId: data.jobApplicationId as Id<'jobApplications'> | undefined,
    locale: data.locale,
  }),
});

export const POST = withRateLimit(withAuth(handler));
