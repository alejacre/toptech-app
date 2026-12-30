import { ConvexError } from 'convex/values';

export const NETWORKING_CONTACT_VALIDATION_ERROR = 'INVALID_NETWORKING_CONTACT' as const;

export const NETWORKING_CONTACT_LIMITS = {
  name: 120,
  company: 120,
  role: 160,
  linkedinUrl: 2_048,
  notes: 2_000,
} as const;

type TextField = keyof typeof NETWORKING_CONTACT_LIMITS;
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export interface NetworkingContactFields {
  name?: string;
  company?: string;
  role?: string;
  linkedinUrl?: string;
  canRefer?: boolean;
  notes?: string;
  lastInteractionAt?: number;
}

function fail(field: string, reason: string): never {
  throw new ConvexError({ code: NETWORKING_CONTACT_VALIDATION_ERROR, field, reason });
}

function text(value: string, field: TextField, required = false): string {
  const trimmed = value.trim();
  if (required && !trimmed) fail(field, 'REQUIRED');
  if (trimmed.length > NETWORKING_CONTACT_LIMITS[field]) fail(field, 'TOO_LONG');
  return trimmed;
}

/** Trimmed, bounded fields; http(s) LinkedIn URL with no credentials; dates five years back to one ahead. */
export function normalizeNetworkingContact<T extends NetworkingContactFields>(input: T): T {
  const out = { ...input };
  if (input.name !== undefined) out.name = text(input.name, 'name', true);
  for (const field of ['company', 'role', 'notes'] as const) {
    if (input[field] !== undefined) out[field] = text(input[field], field);
  }
  if (input.linkedinUrl !== undefined) {
    const url = text(input.linkedinUrl, 'linkedinUrl');
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      fail('linkedinUrl', 'INVALID_URL');
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      fail('linkedinUrl', 'INVALID_URL');
    }
    out.linkedinUrl = url;
  }
  if (input.lastInteractionAt !== undefined) {
    const now = Date.now();
    const at = input.lastInteractionAt;
    if (!Number.isFinite(at) || at < now - 5 * YEAR_MS || at > now + YEAR_MS)
      fail('lastInteractionAt', 'INVALID_RANGE');
  }
  return out;
}
