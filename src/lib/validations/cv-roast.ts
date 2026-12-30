import { z } from 'zod';
import { localeSchema } from './locale';
import { BRUTALITY_LEVELS } from '@/lib/constants/form-options';
import { MAX_CV_IMAGE_BASE64_CHARS } from '@/lib/resume/cv-text';

export const cvRoastSchema = z.object({
  cvContent: z
    .string()
    .min(1, 'El contenido del CV es requerido')
    .max(50000, 'El contenido del CV es muy largo (max 50.000 caracteres)'),
  brutalityLevel: z.enum(BRUTALITY_LEVELS).default('brutal'),
  targetRole: z.string().max(200, 'El rol objetivo es muy largo (max 200 caracteres)').optional(),
  company: z.string().max(200).optional(),
  jobDescription: z.string().max(10000).optional(),
  cvImage: z
    .object({
      base64: z.string().min(1).max(MAX_CV_IMAGE_BASE64_CHARS),
      mediaType: z.literal('image/jpeg'),
      totalPages: z.number(),
    })
    .optional(),
  /** True if PDF had insufficient text and we're using vision fallback */
  isScannedPdf: z.boolean().optional(),
  /** User's locale for AI response language */
  locale: localeSchema.default('es'),
  /** Job application the roast is linked to; ownership is checked server-side. */
  jobApplicationId: z.string().max(64).optional(),
});
