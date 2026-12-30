import { z } from 'zod';
import { localeSchema } from './locale';

export const jobFitSchema = z.object({
  jobApplicationId: z.string().min(1, 'Se requiere el ID de la candidatura'),
  locale: localeSchema.default('es'),
});
