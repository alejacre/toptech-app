/**
 * Durable delivery of one transactional email (purchase confirmation,
 * withdrawal acknowledgement, admin notices): a row carries a status and an
 * attempt counter, each attempt is claimed, sent through the Resend adapter
 * and its outcome recorded; transient failures retry with backoff under one
 * idempotency key, so a retry cannot send twice.
 *
 * The mutations that own each table map their own field names onto
 * `claimAttempt` and `resolveAttempt`; the action runs `runTransactionalSend`.
 */
import { redactAddresses, type DeliveryResult } from './delivery';

/** Send attempts per round. */
export const EMAIL_MAX_ATTEMPTS = 5;
/** Wait before attempt 2, 3, 4 and 5. */
export const EMAIL_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000] as const;

/** The wait before the attempt after `attempt`, or null when `attempt` was the last one. */
export function retryDelayAfter(attempt: number): number | null {
  if (attempt < 1 || attempt >= EMAIL_MAX_ATTEMPTS) return null;
  return EMAIL_RETRY_DELAYS_MS[attempt - 1];
}

export type FinalStatus = 'sent' | 'failed' | 'unconfirmed' | 'skipped';

/** What one attempt ended with, as the action reports it to the record mutation. */
export type Outcome =
  | { status: 'sent'; retryable: false; providerId: string }
  | { status: Exclude<FinalStatus, 'sent'>; retryable: boolean; reason?: string };

export function outcomeOf(result: DeliveryResult): Outcome {
  if (result.status === 'sent') return { status: 'sent', retryable: false, providerId: result.providerId };
  return {
    status: result.status,
    retryable: result.status === 'unconfirmed' || result.retryable,
    reason: `${result.reason} [${result.code}]`,
  };
}

/** The state of a delivery row, whatever its fields are called. */
export interface DeliveryState {
  status: string;
  attempts: number;
}

/** The attempt to start now, or null when nothing is pending (`scheduled` is the only pending status). */
export function claimAttempt(state: DeliveryState): number | null {
  return state.status === 'scheduled' ? state.attempts + 1 : null;
}

export type Resolution =
  | { kind: 'ignore' }
  | { kind: 'retry'; delayMs: number }
  | { kind: 'final'; status: FinalStatus; sentAt?: number; providerId?: string };

/**
 * What the record mutation does with an outcome: ignore one from an older
 * attempt or a row no longer pending; retry a retryable failure before the
 * last attempt (the row stays `scheduled`); otherwise the status is final.
 */
export function resolveAttempt(
  state: DeliveryState,
  report: { attempt: number; status: FinalStatus; retryable: boolean; providerId?: string },
  now: number,
): Resolution {
  if (state.status !== 'scheduled' || state.attempts !== report.attempt) return { kind: 'ignore' };
  if (report.retryable && report.status !== 'sent') {
    const delayMs = retryDelayAfter(report.attempt);
    if (delayMs !== null) return { kind: 'retry', delayMs };
  }
  if (report.status === 'sent') {
    return { kind: 'final', status: 'sent', sentAt: now, ...(report.providerId && { providerId: report.providerId }) };
  }
  return { kind: 'final', status: report.status };
}

export type SendResult =
  { status: 'sent'; providerId: string } | { status: 'failed' | 'unconfirmed' | 'skipped' | 'retrying' };

/**
 * One attempt, from an action: claim, deliver, record. Never throws. When
 * the outcome cannot be recorded the row is still `scheduled`, so the attempt
 * is scheduled again rather than left pending forever (the idempotency key
 * covers an email that went out). Logs carry `label` (an id, never an address).
 */
export async function runTransactionalSend<Claim extends { attempt: number }>(steps: {
  label: string;
  claim: () => Promise<Claim | null>;
  deliver: (claim: Claim) => Promise<Outcome>;
  record: (attempt: number, outcome: Outcome) => Promise<{ retrying: boolean }>;
  retryLater: (delayMs: number) => Promise<unknown>;
}): Promise<SendResult> {
  let attempt: number | undefined;
  try {
    const claim = await steps.claim();
    if (!claim) return { status: 'skipped' };
    attempt = claim.attempt;
    const outcome = await steps.deliver(claim);
    if (outcome.status !== 'sent' && outcome.reason) {
      console.error(`${steps.label} ${outcome.status} (attempt ${attempt}): ${outcome.reason}`);
    }
    const { retrying } = await steps.record(attempt, outcome);
    if (outcome.status === 'sent') return { status: 'sent', providerId: outcome.providerId };
    return { status: retrying ? 'retrying' : outcome.status };
  } catch (error) {
    console.error(`${steps.label} (attempt ${attempt ?? '?'}) could not be recorded: ${redactAddresses(error)}`);
    const delayMs = attempt === undefined ? null : retryDelayAfter(attempt);
    if (delayMs !== null) await steps.retryLater(delayMs).catch(() => undefined);
    return { status: 'failed' };
  }
}
