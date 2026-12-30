import { z } from 'zod';
import { localeSchema } from './locale';

const locale = localeSchema.optional();

export const onboardingFollowUpSchema = z.object({
  initialResponse: z.string().min(30, 'La respuesta debe tener al menos 30 caracteres').max(5000),
  locale,
});

export const onboardingProfileSchema = z.object({
  responses: z
    .array(
      z.object({
        question: z.string().min(1).max(500),
        response: z.string().min(1).max(5000),
        responseMethod: z.enum(['voice', 'text']),
      }),
    )
    .min(2)
    .max(10),
  mode: z.enum(['quick', 'interview']).optional(),
  locale,
});
