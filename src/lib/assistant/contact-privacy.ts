/**
 * Keeps the user's contact details away from the assistant model.
 *
 * Every tool result the model can read passes through `redactContactData`: the
 * contact fields of a Mi CV header (email, phone, LinkedIn, website, and the
 * location when it is a street address rather than a city) and any email,
 * LinkedIn URL or phone number in free text become stable placeholders such as
 * "[email]" or "[phone-2]". Every tool input the model wrote passes through
 * `restoreContactData`, which puts the real values back from the document the
 * call targets, keeps header contact fields the model left out, and refuses a
 * call that would still store a placeholder.
 *
 * The placeholders are computed from the data itself in a fixed order (header
 * fields first, then free text in key order), so redacting a document and
 * later restoring against the same document agree without any stored mapping.
 */

type ContactKind = 'email' | 'phone' | 'linkedin' | 'website' | 'address';

/** Header fields that carry contact data, and the placeholder kind of each. */
const HEADER_FIELDS: Record<string, ContactKind> = {
  email: 'email',
  phone: 'phone',
  linkedin: 'linkedin',
  website: 'website',
  location: 'address',
};

const PLACEHOLDER = /\[(?:email|phone|linkedin|website|address)(?:-\d+)?\]/;
const PLACEHOLDER_GLOBAL = new RegExp(PLACEHOLDER.source, 'g');

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const LINKEDIN = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9_%-]+\/?/gi;
// International numbers with any separators, 9+ digit numbers grouped by spaces
// or dots, Spanish numbers written 600-123-456 or 600123456 (they start 6-9).
const PHONE = /(?<![\w+])(?:\+\d[\d\s().-]{7,}\d|\d{2,4}(?:[ .]\d{2,4}){2,4}|\d{3}-\d{3}-\d{3}|[6-9]\d{8})(?!\w)/g;
const MIN_PHONE_DIGITS = 9;
// "2019 2020 2021" in a CV is a run of years, not a phone number.
const YEAR_RUN = /^(?:(?:19|20)\d{2}[ .]?)+$/;

const STREET =
  /\d|\b(?:calle|c\/|avda|avenida|av\.|plaza|pza|paseo|carrer|camino|street|st\.|road|rd\.|avenue|ave\.|rue|boulevard|bd|via|viale|piazza|corso)\b/i;

/** A city ("Madrid", "Lyon, France") is kept; anything that looks like a street address is not. */
export function isStreetAddress(location: string): boolean {
  return STREET.test(location);
}

type Json = unknown;

class ContactMap {
  readonly byValue = new Map<string, string>();
  readonly byPlaceholder = new Map<string, string>();
  private readonly counts = new Map<ContactKind, number>();

  add(kind: ContactKind, raw: string): void {
    const value = raw.trim();
    if (!value || PLACEHOLDER.test(value) || this.byValue.has(value)) return;
    const n = (this.counts.get(kind) ?? 0) + 1;
    this.counts.set(kind, n);
    const placeholder = n === 1 ? `[${kind}]` : `[${kind}-${n}]`;
    this.byValue.set(value, placeholder);
    this.byPlaceholder.set(placeholder, value);
  }
}

function isRecord(value: Json): value is Record<string, Json> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function walk(value: Json, visit: (value: Json, key: string | null) => void, key: string | null = null): void {
  visit(value, key);
  if (Array.isArray(value)) for (const item of value) walk(item, visit, null);
  else if (isRecord(value)) for (const [k, v] of Object.entries(value)) walk(v, visit, k);
}

/** The contact fields of a header object that are redacted (location only when it is an address). */
function headerContactFields(header: Record<string, Json>): Array<[string, ContactKind, string]> {
  return Object.entries(HEADER_FIELDS).flatMap(([field, kind]) => {
    const value = header[field];
    if (typeof value !== 'string' || !value.trim()) return [];
    if (field === 'location' && !isStreetAddress(value)) return [];
    return [[field, kind, value] as [string, ContactKind, string]];
  });
}

function phoneMatches(text: string): string[] {
  return [...text.matchAll(PHONE)]
    .map((m) => m[0])
    .filter((m) => m.replace(/\D/g, '').length >= MIN_PHONE_DIGITS && !YEAR_RUN.test(m));
}

function collect(value: Json): ContactMap {
  const map = new ContactMap();
  walk(value, (node, key) => {
    if (key === 'header' && isRecord(node)) {
      for (const [, kind, v] of headerContactFields(node)) map.add(kind, v);
    }
  });
  walk(value, (node) => {
    if (typeof node !== 'string') return;
    for (const m of node.match(EMAIL) ?? []) map.add('email', m);
    for (const m of node.match(LINKEDIN) ?? []) map.add('linkedin', m);
    for (const m of phoneMatches(node)) map.add('phone', m);
  });
  return map;
}

function redactString(text: string, map: ContactMap): string {
  let out = text;
  // Longest first, so a URL is replaced before a shorter value inside it.
  const values = [...map.byValue.keys()].sort((a, b) => b.length - a.length);
  for (const value of values) out = out.split(value).join(map.byValue.get(value)!);
  return out;
}

function redactValue(value: Json, map: ContactMap): Json {
  if (typeof value === 'string') return redactString(value, map);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, map));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactValue(v, map)]));
  return value;
}

/** Redact a tool result's text (JSON or plain) before the model sees it. */
export function redactContactData(text: string): string {
  let parsed: Json;
  try {
    parsed = JSON.parse(text);
  } catch {
    return redactString(text, collect(text));
  }
  return JSON.stringify(redactValue(parsed, collect(parsed)), null, 2);
}

/**
 * Text the model wrote, as the person reads it: a placeholder it echoed
 * ("Email: [email]") becomes `note` (e.g. "(oculto por privacidad)"). Display
 * only; the real value never goes back to the model.
 */
export function describePlaceholders(text: string, note: string): string {
  return text.replace(PLACEHOLDER_GLOBAL, note);
}

function containsPlaceholder(value: Json): boolean {
  return PLACEHOLDER.test(JSON.stringify(value) ?? '');
}

function restoreValue(value: Json, map: ContactMap): Json {
  if (typeof value === 'string') {
    return value.replace(PLACEHOLDER_GLOBAL, (placeholder) => map.byPlaceholder.get(placeholder) ?? placeholder);
  }
  if (Array.isArray(value)) return value.map((item) => restoreValue(item, map));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, restoreValue(v, map)]));
  return value;
}

/** A header the model rewrote keeps the contact fields it never saw and left out. */
function keepHiddenHeaderFields(value: Json, original: Record<string, Json> | null): Json {
  if (!original || !isRecord(original.header)) return value;
  const hidden = headerContactFields(original.header);
  const fill = (node: Json, key: string | null): Json => {
    if (Array.isArray(node)) return node.map((item) => fill(item, null));
    if (!isRecord(node)) return node;
    const next = Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fill(v, k)]));
    if (key === 'header') {
      for (const [field, , v] of hidden) if (next[field] === undefined) next[field] = v;
    }
    return next;
  };
  return fill(value, null);
}

export type RestoreResult = { input: Record<string, unknown> } | { error: string };

/**
 * Put the user's real contact values back into a tool input the model wrote.
 * `target` is the Mi CV document the call writes to (its `id`/`documentId`),
 * or null. A placeholder that cannot be resolved against it fails the call, so
 * a placeholder is never persisted.
 */
export function restoreContactData(input: Record<string, unknown>, target: Record<string, Json> | null): RestoreResult {
  const map = target ? collect(target) : new ContactMap();
  const restored = keepHiddenHeaderFields(restoreValue(input, map), target) as Record<string, unknown>;
  if (containsPlaceholder(restored)) {
    return {
      error:
        'Contact details are hidden from you as placeholders like [email] and can only be kept on the document they came from. Leave contact fields out (they are kept as they are) or ask the user to edit them in the page.',
    };
  }
  return { input: restored };
}

/** Whether a tool input needs its target document to be restored safely. */
export function needsContactRestore(input: Record<string, unknown>): boolean {
  if (containsPlaceholder(input)) return true;
  let hasHeader = false;
  walk(input, (node, key) => {
    if (key === 'header' && isRecord(node)) hasHeader = true;
  });
  return hasHeader;
}
