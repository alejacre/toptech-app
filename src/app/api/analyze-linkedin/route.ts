import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { fetchProfileContext } from '@/lib/api/profile-utils';
import { buildLinkedInProfileJobParams, buildLinkedInScreenshotJobParams } from '@/lib/ai/features/linkedin/params';
import { analyzeLinkedinSchema } from '@/lib/validations/analyze-linkedin';
import { getBase64Size, uploadImageToStorage } from '@/lib/api/upload-image-to-storage';
import { checkFile, LINKEDIN_SCREENSHOT_RULE } from '@/lib/utils/upload-rules';
import type { Id } from '../../../../convex/_generated/dataModel';

export const maxDuration = 10;

/** All screenshots of one request together. */
const MAX_TOTAL_SCREENSHOT_BYTES = 20 * 1024 * 1024;

/** The client translates `errorKey` (an i18n key); it never shows copy from this route. */
function errorResponse(errorKey: string) {
  return NextResponse.json({ success: false, errorKey }, { status: 400 });
}

/** The multipart form, plus the optional PDF-mode screenshot file. */
const requestSchema = z.intersection(
  analyzeLinkedinSchema,
  z.object({ screenshotFile: z.custom<File>(isFile).optional() }),
);

/** A file part; checked by shape because the File class differs between runtimes. */
function isFile(value: unknown): value is File {
  return typeof value === 'object' && value !== null && 'arrayBuffer' in value && 'size' in value && 'type' in value;
}

async function readForm(request: NextRequest): Promise<unknown> {
  const formData = await request.formData();
  const screenshots = formData.get('profileScreenshots') as string | null;
  const screenshotFile = formData.get('screenshotFile');
  return {
    uploadMode: formData.get('uploadMode'),
    targetRole: formData.get('targetRole'),
    locale: formData.get('locale') ?? undefined,
    privacyConsent: formData.get('privacyConsent'),
    pdfContent: formData.get('pdfContent') ?? undefined,
    // Malformed JSON throws: an unparsable request.
    profileScreenshots: screenshots ? (JSON.parse(screenshots) as unknown) : undefined,
    screenshotFile: isFile(screenshotFile) ? screenshotFile : undefined,
  };
}

const handler = createAiJobRoute({
  jobType: 'linkedin',
  schema: requestSchema,
  parse: readForm,
  invalidRequest: (message) =>
    errorResponse(message?.startsWith('personalBrand.') ? message : 'personalBrand.invalidMode'),
  entitlement: { feature: 'linkedin' },
  jobErrorMessage: 'Error al analizar el perfil',
  loadContext: async (
    auth,
    data,
  ): Promise<{ profileContext?: string; imageStorageIds: Id<'_storage'>[] } | Response> => {
    const profileContext = await fetchProfileContext(auth, data.locale);
    if (data.uploadMode === 'screenshots') {
      const totalSize = data.profileScreenshots.reduce((sum, img) => sum + getBase64Size(img.base64), 0);
      if (totalSize > MAX_TOTAL_SCREENSHOT_BYTES) return errorResponse('personalBrand.screenshotsTooLarge');
      const imageStorageIds = await Promise.all(
        data.profileScreenshots.map((s) => uploadImageToStorage(auth.convex, s.base64, s.mediaType)),
      );
      return { profileContext, imageStorageIds };
    }
    // PDF mode. The optional screenshot goes to Convex Storage like screenshots
    // mode: inline base64 on the aiJobs row would hit the 1 MiB document limit.
    if (!data.screenshotFile) return { profileContext, imageStorageIds: [] };
    const checked = checkFile(data.screenshotFile, LINKEDIN_SCREENSHOT_RULE);
    if (!checked.valid) {
      return errorResponse(
        checked.reason === 'size' ? 'personalBrand.imageTooLarge' : 'personalBrand.invalidImageType',
      );
    }
    const base64 = Buffer.from(await data.screenshotFile.arrayBuffer()).toString('base64');
    return {
      profileContext,
      imageStorageIds: [await uploadImageToStorage(auth.convex, base64, checked.format)],
    };
  },
  buildJobParams: (data, { profileContext, imageStorageIds }) => {
    const { targetRole, locale } = data;
    const params =
      data.uploadMode === 'screenshots'
        ? buildLinkedInScreenshotJobParams({ targetRole, locale, profileContext })
        : buildLinkedInProfileJobParams({
            pdfContent: data.pdfContent,
            hasScreenshot: imageStorageIds.length > 0,
            targetRole,
            locale,
            profileContext,
          });
    return { ...params, ...(imageStorageIds.length > 0 && { imageStorageIds }) };
  },
  persistContext: (data, { imageStorageIds }) => ({
    feature: 'linkedin',
    targetRole: data.targetRole,
    hasImages: imageStorageIds.length > 0,
    // The raw profile text lets completeJob measure keyword density.
    ...(data.uploadMode === 'pdf' && { profileText: data.pdfContent }),
    locale: data.locale,
  }),
});

export const POST = withRateLimit(withAuth(handler));
