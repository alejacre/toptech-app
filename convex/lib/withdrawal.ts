import { DAY_MS } from '../../src/lib/constants/plans';
import { includedSessionsFor } from './coachingSessions';
import { isPurchaseConfirmationPlan, type PurchaseConfirmationPlanCode } from './validators';

/**
 * Right of withdrawal (desistimiento, TRLGDCU arts. 102-108). The plans
 * sold with the 14-day right are the ones that get a purchase confirmation.
 * Keep it free of `@/` aliases: Convex bundles it.
 */
export type WithdrawalPlanCode = PurchaseConfirmationPlanCode;
export const isWithdrawalPlan = isPurchaseConfirmationPlan;

/** Calendar days to withdraw, counted from the day after the purchase (art. 104). */
export const WITHDRAWAL_DAYS = 14;
/** The refund is due within 14 days of the notice (art. 107.1). */
export const REFUND_AFTER_NOTICE_MS = 14 * DAY_MS;

const MADRID = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Madrid',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function madridParts(ts: number) {
  const parts = MADRID.formatToParts(new Date(ts));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

/** UTC instant of 00:00 Madrid on that calendar day (month 1-12; day may overflow). */
function madridMidnight(year: number, month: number, day: number): number {
  const wall = Date.UTC(year, month - 1, day);
  // The offset at that instant; one correction covers the change of clocks.
  let guess = wall;
  for (let i = 0; i < 2; i++) {
    const p = madridParts(guess);
    const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - guess;
    guess = wall - offset;
  }
  return guess;
}

/** Last instant (Madrid) of the 14th calendar day after the purchase day. */
export function withdrawalDeadline(purchasedAt: number): number {
  const p = madridParts(purchasedAt);
  return madridMidnight(p.year, p.month, p.day + WITHDRAWAL_DAYS + 1) - 1;
}

/** Last instant (Madrid) of a `YYYY-MM-DD` calendar day: a notice dated that day, at any hour. */
export function madridEndOfDay(isoDate: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  const [year, month, day] = match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [NaN, NaN, NaN];
  const valid = new Date(Date.UTC(year, month - 1, day));
  if (!match || valid.getUTCMonth() !== month - 1 || valid.getUTCDate() !== day) {
    throw new Error(`Not a YYYY-MM-DD date: ${isoDate}`);
  }
  return madridMidnight(year, month, day + 1) - 1;
}

/**
 * What one held session costs on withdrawal: the price the standalone session
 * had (120 €). Only purchases made while plans included sessions with Laura
 * can have held sessions; coaching is no longer sold (24/11/2026).
 */
export const SESSION_PRICE_CENTS = 12_000;

export interface WithdrawalRefundQuote {
  pricePaidCents: number;
  suggestedCents: number;
  sessionsHeld: number;
  includedSessions: number;
  sessionPriceCents: number;
}

/**
 * Suggested refund after a withdrawal (art. 108.4), as the terms say: with no
 * session held, everything back (Follow-up includes none, so it is always
 * full); otherwise the price minus 120 € per session held, never below 0.
 * The admin can edit it.
 */
export function suggestWithdrawalRefund(input: {
  planCode: WithdrawalPlanCode;
  /** The purchase's contract: the tools-only one includes no session (`includedSessionsFor`). */
  contractVersion?: string;
  pricePaidCents: number;
  sessionsHeld: number;
}): WithdrawalRefundQuote {
  const { planCode, pricePaidCents } = input;
  const includedSessions = includedSessionsFor(planCode, input.contractVersion);
  const sessionsHeld = Math.min(Math.max(0, input.sessionsHeld), includedSessions);
  const suggestedCents = Math.max(0, pricePaidCents - sessionsHeld * SESSION_PRICE_CENTS);
  return { pricePaidCents, suggestedCents, sessionsHeld, includedSessions, sessionPriceCents: SESSION_PRICE_CENTS };
}
