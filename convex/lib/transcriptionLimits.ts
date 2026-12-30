/**
 * Hosted Whisper limits for recorded onboarding answers.
 * Shared by the Convex action that enforces them and the recorder that avoids
 * uploading an answer the server would refuse. Admins and testers are metered
 * and capped like everyone else: onboarding needs a handful of answers a day.
 */

/** Longest answer sent to Whisper; longer recordings keep the Web Speech transcript. */
export const TRANSCRIPTION_MAX_SECONDS = 5 * 60;
/** Whisper calls per user per rolling 24 h window. */
export const TRANSCRIPTION_DAILY_CALLS = 30;
/** Audio minutes per user per 24 h window, counted from Whisper's reported duration. */
export const TRANSCRIPTION_DAILY_SECONDS = 30 * 60;
/** Burst limit: calls per user per minute. */
export const TRANSCRIPTION_CALLS_PER_MINUTE = 4;
/** Recorded-answer upload URLs per user per 24 h window. */
export const AUDIO_UPLOAD_URLS_PER_DAY = 60;
/**
 * Highest plausible bytes per declared second (320 kbps). A blob larger than
 * this for its declared length is refused before Whisper is called, so the
 * declared duration bounds the audio actually sent.
 */
export const TRANSCRIPTION_MAX_BYTES_PER_SECOND = 40_000;
