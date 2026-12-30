import { z } from 'zod';
import { routing } from '@/i18n/routing';
import { validateEmail } from '@/lib/email/validation';
import { CONSENT_VERSION } from './copy';
import { DIAGNOSTIC_FORMS, scoreDiagnostic } from './engine';
import { CAREER_DIAGNOSTIC_LIMITS, normalizeLinkedInUrl } from './fields';
import { UTM_KEYS } from './origin';

const originValue = z.string().max(CAREER_DIAGNOSTIC_LIMITS.originValue).optional();

/** The keys of a `DiagnosticOrigin`. */
export const DIAGNOSTIC_ORIGIN_KEYS = [...UTM_KEYS, 'referrer', 'landingPath'] as const;

/**
 * Where the visit came from, as the browser sends it with a lead or a funnel
 * step (`currentDiagnosticOrigin`). Unknown keys refuse the request; Convex
 * re-normalizes the values.
 */
export const diagnosticOriginSchema = z.strictObject(
  Object.fromEntries(DIAGNOSTIC_ORIGIN_KEYS.map((key) => [key, originValue])),
);

/**
 * What the diagnostic page posts to /api/career-diagnostic. `website` is a
 * honeypot: people never see it, so a value means a bot.
 */
const diagnosticSubmissionSchema = z
  .object({
    name: z.string().trim().min(1).max(CAREER_DIAGNOSTIC_LIMITS.name),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(CAREER_DIAGNOSTIC_LIMITS.email)
      .refine((email) => validateEmail(email).ok),
    linkedinUrl: z
      .string()
      .max(CAREER_DIAGNOSTIC_LIMITS.linkedinUrl)
      .optional()
      .transform((url, ctx) => {
        if (!url?.trim()) return undefined;
        const normalized = normalizeLinkedInUrl(url);
        if (!normalized) ctx.addIssue({ code: 'custom', message: 'linkedinUrl' });
        return normalized ?? undefined;
      }),
    formVersion: z.string().refine((version) => Object.hasOwn(DIAGNOSTIC_FORMS, version)),
    answers: z
      .array(z.object({ questionId: z.string().max(50), optionId: z.string().max(50) }))
      .min(1)
      .max(20),
    /** Long form P12; Convex rejects it on the short form. */
    freeText: z.string().trim().max(CAREER_DIAGNOSTIC_LIMITS.freeText).optional(),
    /** Version of the privacy notice shown under the submit button; no checkbox. */
    consentVersion: z.literal(CONSENT_VERSION),
    /** Optional, unticked by default: emails with resources and offers. */
    marketingOptIn: z.boolean().optional(),
    locale: z.enum(routing.locales),
    origin: diagnosticOriginSchema,
    website: z.string().max(200).optional(),
  })
  .refine(
    (data) =>
      !Object.hasOwn(DIAGNOSTIC_FORMS, data.formVersion) ||
      scoreDiagnostic(DIAGNOSTIC_FORMS[data.formVersion], data.answers) !== null,
    {
      path: ['answers'],
    },
  );

export type DiagnosticSubmission = z.infer<typeof diagnosticSubmissionSchema>;

export function parseDiagnosticSubmission(input: unknown) {
  return diagnosticSubmissionSchema.safeParse(input);
}
