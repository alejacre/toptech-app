import { z } from 'zod';
import { localeSchema } from './locale';

export const coverLetterSchema = z.object({
  company: z.string().min(1, 'Company is required').max(200),
  role: z.string().min(1, 'Role is required').max(200),
  jobDescription: z.string().max(10000).optional().default(''),
  cvContent: z.string().max(30000).optional().default(''),
  tone: z.enum(['professional', 'enthusiastic', 'concise', 'creative']),
  locale: localeSchema.default('es'),
  jobApplicationId: z.string().max(64).optional(),
});
