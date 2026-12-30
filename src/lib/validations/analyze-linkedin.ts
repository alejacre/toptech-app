import { z } from 'zod';
import { localeSchema } from './locale';

const screenshotSchema = z.object({
  base64: z.string().min(1),
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/gif', 'image/webp']),
});

const base = z.object({
  targetRole: z.string().trim().min(2, 'personalBrand.targetRoleRequired').max(200, 'personalBrand.targetRoleTooLong'),
  locale: localeSchema.default('es'),
  privacyConsent: z.string().refine((v) => v === 'true', { message: 'personalBrand.consentRequired' }),
});

export const analyzeLinkedinSchema = z.discriminatedUnion('uploadMode', [
  base.extend({
    uploadMode: z.literal('pdf'),
    pdfContent: z.string().min(50, 'personalBrand.pdfTooShort').max(50000, 'personalBrand.pdfTooLong'),
  }),
  base.extend({
    uploadMode: z.literal('screenshots'),
    profileScreenshots: z
      .array(screenshotSchema)
      .min(2, 'personalBrand.tooFewScreenshots')
      .max(6, 'personalBrand.tooManyScreenshots'),
  }),
]);
