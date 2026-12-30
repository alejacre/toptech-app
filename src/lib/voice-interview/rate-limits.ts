import { RATE_LIMITS } from '@/lib/constants/api';

/** Per-IP limits of the voice routes; the values live with every other route budget in `RATE_LIMITS`. */
export const VOICE_RATE_LIMITS = {
  session: RATE_LIMITS.voiceSession,
  coach: RATE_LIMITS.voiceCoach,
} as const;
