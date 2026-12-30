/**
 * The AI kill switch.
 *
 * `AI_DISABLED=true` stops every paid OpenAI call: the aiJobs pipeline and the
 * user MCP (`executeAiCall`), session titles, Whisper, TTS, the realtime voice
 * interview, the live coach and the assistant. It must be set in BOTH
 * environments: the Convex env (jobs, MCP, titles, Whisper, TTS) and the Vercel
 * env (voice, coach, assistant).
 *
 * Convex reads it per call, so `bunx convex env set AI_DISABLED true` takes
 * effect at once. Vercel only applies an env change to new deployments: after
 * setting it in Vercel, redeploy Production (`vercel redeploy <current prod
 * url>` or "Redeploy" in the dashboard) or the Vercel paths keep calling
 * OpenAI.
 *
 * Case and surrounding whitespace are ignored, and `true`, `1`, `yes` and `on`
 * all disable, so a panicked `TRUE` or `1` still works; anything else,
 * including unset, leaves AI on.
 *
 * Every paid call starts with `assertAiEnabled()`. It throws a `ConvexError`
 * because that is the only error whose code survives a Convex function boundary
 * in production (a plain `Error` reaches the client as "Server Error"); callers
 * that degrade instead of failing recognise it with `isAiDisabledError`.
 *
 * Imports only `convex/values`, so Convex and the browser can both bundle it.
 */
import { ConvexError } from 'convex/values';

export const AI_DISABLED_CODE = 'AI_DISABLED';

const DISABLING_VALUES = new Set(['true', '1', 'yes', 'on']);

export function isAiDisabled(): boolean {
  return DISABLING_VALUES.has((process.env.AI_DISABLED ?? '').trim().toLowerCase());
}

/** Refuse a paid AI call while the kill switch is on. */
export function assertAiEnabled(): void {
  if (isAiDisabled()) throw new ConvexError(AI_DISABLED_CODE);
}

/** Whether an error is the kill switch's refusal (`assertAiEnabled`). */
export function isAiDisabledError(error: unknown): boolean {
  return error instanceof ConvexError && error.data === AI_DISABLED_CODE;
}
