import { z } from 'zod';
import { localeSchema } from './locale';
import { CURRENCY_CODES } from '@/lib/salary/config';

const locale = localeSchema.default('es');

export const selfMappingPreferencesSchema = z.object({
  wants: z.string().trim().max(500).default(''),
  avoid: z.string().trim().max(500).default(''),
  workMode: z.enum(['remote', 'hybrid', 'onsite', 'any']).default('any'),
  location: z.string().trim().max(120).optional(),
  targetSalary: z.number().int().min(0).max(10_000_000).optional(),
  currencyCode: z.enum(CURRENCY_CODES).default('EUR'),
});

export const selfMappingSchema = z.object({
  preferences: selfMappingPreferencesSchema,
  locale,
});

export const discardedRoleSchema = z.object({
  title: z.string().trim().min(1).max(120),
  reason: z.string().trim().min(1).max(300),
});

export const selfMappingRefineSchema = z.object({
  selfMapId: z.string().min(1),
  discarded: z.array(discardedRoleSchema).min(1).max(10),
  locale,
});
