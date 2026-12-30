import { z } from 'zod';
import { LOCALES } from '@/i18n/locales';

/** The UI locale a request names; the AI answers in it. */
export const localeSchema = z.enum(LOCALES);
