import { z } from 'zod';

/**
 * ISO date input for user MCP tools: a calendar day (`2026-10-28`, read as UTC
 * midnight) or an ISO date-time with its offset. Shared by every user tool
 * that takes a date (tracker, contacts, interview dates).
 */
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

export const isoDate = z
  .string()
  .regex(ISO_DATE)
  .describe('A date (YYYY-MM-DD) or an ISO date-time with offset (2026-10-28T18:00:00+02:00).');

/** Epoch ms of an ISO date; refuses shapes Date.parse would guess at and days that roll over (2026-02-31). */
export function parseIsoDate(value: string, field: string): number {
  const ms = ISO_DATE.test(value) ? Date.parse(value) : Number.NaN;
  const day = value.slice(0, 10);
  // Date.parse gives NaN for impossible months and days (2026-13-01); toISOString would throw on it.
  const sameDay =
    Number.isFinite(ms) && (value.length === 10 ? new Date(ms).toISOString().slice(0, 10) === day : isRealDay(day));
  if (!sameDay) {
    throw new Error(`${field} must be a real date (YYYY-MM-DD) or an ISO date-time with offset.`);
  }
  return ms;
}

function isRealDay(day: string): boolean {
  const ms = Date.parse(day);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}
