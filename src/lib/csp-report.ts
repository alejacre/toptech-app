import { z } from 'zod';

/**
 * Parsing and sanitizing of CSP violation reports for `/api/csp-report`.
 * Reports are attacker-controlled input: every field is bounded, URLs are cut
 * down to origin + path (no query strings, no fragments) and only an allowlist
 * of fields is kept.
 */
export const MAX_REPORTS_PER_REQUEST = 20;

const bounded = (max: number) => z.string().max(max).optional();
const boundedNumber = z.number().int().nonnegative().optional();

// Unknown keys (`original-policy`, `age`, `user_agent`, ...) are stripped by
// default, which is the allowlist we want.

/** Legacy `report-uri` payload: `{"csp-report": {...}}` with kebab-case keys. */
const legacyReportSchema = z.object({
  'document-uri': bounded(2000),
  referrer: bounded(2000),
  'violated-directive': bounded(200),
  'effective-directive': bounded(200),
  disposition: bounded(20),
  'blocked-uri': bounded(2000),
  'source-file': bounded(2000),
  'line-number': boundedNumber,
  'column-number': boundedNumber,
  'status-code': boundedNumber,
  'script-sample': bounded(200),
});

/** Reporting API body (`type: "csp-violation"`) with camelCase keys. */
const reportingApiBodySchema = z.object({
  documentURL: bounded(2000),
  referrer: bounded(2000),
  effectiveDirective: bounded(200),
  disposition: bounded(20),
  blockedURL: bounded(2000),
  sourceFile: bounded(2000),
  lineNumber: boundedNumber,
  columnNumber: boundedNumber,
  statusCode: boundedNumber,
  sample: bounded(200),
});

const legacyPayloadSchema = z.object({ 'csp-report': legacyReportSchema });

const reportingApiPayloadSchema = z
  .array(z.object({ type: z.string().max(50), body: z.unknown() }))
  .max(MAX_REPORTS_PER_REQUEST);

/** Normalised, sanitized shape persisted as `errorStack`. */
export interface CspViolation {
  documentUri: string;
  effectiveDirective: string;
  blockedUri: string;
  disposition?: string;
  referrer?: string;
  sourceFile?: string;
  lineNumber?: number;
  columnNumber?: number;
  statusCode?: number;
  sample?: string;
}

/**
 * Keep origin + path only. Query strings and fragments can carry tokens or
 * personal data; CSP keywords (`inline`, `eval`, `data`, `blob`, ...) and
 * unparsable values pass through as-is.
 */
function stripUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.origin !== 'null') return `${url.origin}${url.pathname}`;
    // Opaque origins: keep the scheme so extension sources stay recognisable
    // (`chrome-extension://id/...`), drop host-less payloads (`data:`, `about:`).
    return url.host ? `${url.protocol}//${url.host}${url.pathname}` : url.protocol;
  } catch {
    return value.slice(0, 200);
  }
}

function compact(violation: CspViolation): CspViolation {
  return Object.fromEntries(Object.entries(violation).filter(([, v]) => v !== undefined)) as CspViolation;
}

function fromLegacy(report: z.infer<typeof legacyReportSchema>): CspViolation {
  return compact({
    documentUri: stripUrl(report['document-uri']) ?? 'unknown',
    effectiveDirective: report['effective-directive'] ?? report['violated-directive']?.split(' ')[0] ?? 'unknown',
    blockedUri: stripUrl(report['blocked-uri']) ?? 'unknown',
    disposition: report.disposition,
    referrer: stripUrl(report.referrer),
    sourceFile: stripUrl(report['source-file']),
    lineNumber: report['line-number'],
    columnNumber: report['column-number'],
    statusCode: report['status-code'],
    sample: report['script-sample'],
  });
}

function fromReportingApi(body: z.infer<typeof reportingApiBodySchema>): CspViolation {
  return compact({
    documentUri: stripUrl(body.documentURL) ?? 'unknown',
    effectiveDirective: body.effectiveDirective ?? 'unknown',
    blockedUri: stripUrl(body.blockedURL) ?? 'unknown',
    disposition: body.disposition,
    referrer: stripUrl(body.referrer),
    sourceFile: stripUrl(body.sourceFile),
    lineNumber: body.lineNumber,
    columnNumber: body.columnNumber,
    statusCode: body.statusCode,
    sample: body.sample,
  });
}

// Matches the scheme `stripUrl` keeps; Chrome sends a bare `chrome-extension`,
// Safari may mask the source as `webkit-masked-url://hidden/`.
const EXTENSION_SOURCE = /^((chrome|moz|safari|safari-web|ms-browser)-extension|webkit-masked-url)\b/;

/**
 * Violations caused by code TOPTECH does not ship, which no policy change on
 * our side should fix: anything raised from a browser extension, and every
 * `font-src` block, since all TOPTECH fonts are self-hosted (`src/lib/fonts.ts`)
 * and only injected code (extensions, translators) asks for others.
 */
export function isInjectedViolation(violation: CspViolation): boolean {
  if (violation.sourceFile && EXTENSION_SOURCE.test(violation.sourceFile)) return true;
  return violation.effectiveDirective === 'font-src';
}

/**
 * Turn either wire format into a list of violations, or `null` when the body
 * is not a CSP report at all. Batches beyond the cap are truncated rather than
 * rejected: the browser already sent them and will not resend. Non-CSP report
 * types in a Reporting API batch are ignored.
 */
export function parseCspReports(payload: unknown): CspViolation[] | null {
  const legacy = legacyPayloadSchema.safeParse(payload);
  if (legacy.success) return [fromLegacy(legacy.data['csp-report'])];

  const batch = reportingApiPayloadSchema.safeParse(
    Array.isArray(payload) ? payload.slice(0, MAX_REPORTS_PER_REQUEST) : payload,
  );
  if (!batch.success) return null;

  const violations: CspViolation[] = [];
  for (const entry of batch.data) {
    if (entry.type !== 'csp-violation') continue;
    const body = reportingApiBodySchema.safeParse(entry.body);
    if (!body.success) return null;
    violations.push(fromReportingApi(body.data));
  }
  return violations;
}
