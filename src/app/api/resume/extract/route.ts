import { resumeExtractSchema } from '@/lib/validations/resume-document';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createValidationErrorResponse } from '@/lib/api/utils';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { buildResumeExtractJobParams } from '@/lib/ai/features/resume-extract/params';
import { MIN_CV_TEXT_LENGTH } from '@/lib/resume/cv-text';
import { uploadImageToStorage } from '@/lib/api/upload-image-to-storage';
import { api } from '../../../../../convex/_generated/api';
import type { Id } from '../../../../../convex/_generated/dataModel';

// Room for a scanned page's upload to Convex Storage before the job is queued.
export const maxDuration = 30;

// No entitlement check: extracting a CV never spends a Mi CV assist.
// aiJobs.create still refuses blocked accounts and caps extractions per day.
const handler = createAiJobRoute({
  jobType: 'resumeExtract',
  schema: resumeExtractSchema,
  validationErrorMessage: 'Datos inválidos',
  jobErrorMessage: 'No se pudo iniciar la lectura del CV',
  loadContext: async (auth, data): Promise<{ cvText: string; imageStorageIds?: Id<'_storage'>[] } | Response> => {
    if (data.cvImage) {
      // A scanned CV has no text layer; the page image goes to Storage, never
      // inline on the job row (see uploadImageToStorage).
      const imageStorageId = await uploadImageToStorage(auth.convex, data.cvImage.base64, data.cvImage.mediaType);
      return { cvText: '', imageStorageIds: [imageStorageId] };
    }
    let cvText = data.cvText ?? '';
    if (data.roastId) {
      // Roast text is read server-side from the caller's own row; getById
      // returns null for anyone else's roast.
      const roast = await auth.convex.query(api.cvRoasts.getById, { id: data.roastId as Id<'cvRoasts'> });
      if (!roast) return createValidationErrorResponse('Roast no encontrado');
      cvText = roast.cvContent;
    }
    if (cvText.trim().length < MIN_CV_TEXT_LENGTH) {
      return createValidationErrorResponse('El CV no tiene suficiente texto');
    }
    return { cvText };
  },
  buildJobParams: (data, context) => buildResumeExtractJobParams(context.cvText, data.locale, context.imageStorageIds),
});

export const POST = withRateLimit(withAuth(handler));
