import { z } from 'zod';
import { COMPANY_TYPES } from '@/lib/ai/prompts/mock-interview/types';
import { SENIORITY_VALUES, type SeniorityLevel } from '@/lib/constants/form-options';
import {
  VOICE_COMPANY_NAME_MAX_CHARS,
  VOICE_ERROR_CODES,
  VOICE_INTERVIEW_LANGUAGES,
  VOICE_INTERVIEW_LENGTHS,
  VOICE_INTERVIEW_TYPES,
  VOICE_ROLE_MAX_CHARS,
  type VoiceErrorCode,
} from '../../../convex/lib/voiceInterviewValidators';

/**
 * POST /api/mock-interview/voice/session: what the browser (and the iOS app)
 * sends to start a call, and the error codes the route answers with.
 */

const [firstLength, ...otherLengths] = VOICE_INTERVIEW_LENGTHS.map((minutes) => z.literal(minutes));

export const voiceSessionRequestSchema = z.object({
  sdp: z.string().min(1).max(20_000),
  company: z.enum(COMPANY_TYPES),
  companyName: z.string().trim().max(VOICE_COMPANY_NAME_MAX_CHARS).optional(),
  role: z.string().trim().min(1).max(VOICE_ROLE_MAX_CHARS),
  seniority: z.enum(SENIORITY_VALUES as [SeniorityLevel, ...SeniorityLevel[]]).optional(),
  interviewType: z.enum(VOICE_INTERVIEW_TYPES),
  durationMinutes: z.union([firstLength, ...otherLengths]),
  language: z.enum(VOICE_INTERVIEW_LANGUAGES),
  jobApplicationId: z.string().min(1).max(64).optional(),
  cv: z
    .union([
      z.object({ kind: z.enum(['resume', 'roast']), id: z.string().min(1).max(64) }),
      z.object({ kind: z.literal('none') }),
    ])
    .optional(),
  liveFeedback: z.boolean().optional(),
});

type VoiceSessionRequest = z.infer<typeof voiceSessionRequestSchema>;

/** What the setup screen hands the call; the hook adds the SDP offer. */
export type VoiceCallConfig = Omit<VoiceSessionRequest, 'sdp'>;

/** HTTP status the session route gives each Convex error code. */
export const VOICE_ERROR_STATUS: Record<VoiceErrorCode, number> = {
  NO_MINUTES: 402,
  BLOCKED: 403,
  NOT_FOUND: 404,
  INVALID_STATE: 409,
  RATE_LIMITED: 429,
};

/** Every `{ error }` code the session route answers with: the Convex ones plus its own. */
const VOICE_SESSION_ERROR_CODES = [
  ...VOICE_ERROR_CODES,
  'INVALID_REQUEST',
  'REALTIME_UNAVAILABLE',
  'AI_DISABLED',
  'SERVER_ERROR',
] as const;
export type VoiceSessionErrorCode = (typeof VOICE_SESSION_ERROR_CODES)[number];

export function isVoiceErrorCode(code: unknown): code is VoiceErrorCode {
  return typeof code === 'string' && Object.hasOwn(VOICE_ERROR_STATUS, code);
}

export function isVoiceSessionErrorCode(code: unknown): code is VoiceSessionErrorCode {
  return typeof code === 'string' && (VOICE_SESSION_ERROR_CODES as readonly string[]).includes(code);
}
