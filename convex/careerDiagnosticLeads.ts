import { ConvexError, v } from 'convex/values';
import { internalMutation, internalQuery, mutation, query } from './_generated/server';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { requireAdmin } from './lib/authHelpers';
import { isPayingEmail } from './lib/billingHelpers';
import { requireBridgeSecret } from './lib/bridgeAuth';
import {
  canSendCareerDiagnosticEmail,
  careerDiagnosticAnswersValidator,
  careerDiagnosticClassificationValidator,
  careerDiagnosticLeadStatusValidator,
  careerDiagnosticOriginValidator,
  careerDiagnosticSegmentValidator,
} from './lib/careerDiagnostic';
import { DIAGNOSTIC_SEARCH_NAMES } from './lib/diagnosticLeadSearch';
import { canonicalReferrerHost, REFERRAL_LABEL } from './lib/acquisition';
import { scheduleDiagnosticFollowUp } from './lib/diagnosticFollowUp';
import { validateEmail } from './lib/emailValidation';
import { normalizeEmail } from './lib/utils';
import { CONSENT_VERSION, MARKETING_CONSENT_VERSION } from '../src/lib/career-diagnostic/copy';
import { DIAGNOSTIC_FORMS, scoreDiagnostic } from '../src/lib/career-diagnostic/engine';
import { CAREER_DIAGNOSTIC_LIMITS, normalizeLinkedInUrl } from '../src/lib/career-diagnostic/fields';
import { diagnosticSourceLabel, DIRECT_SOURCE, normalizeOrigin } from '../src/lib/career-diagnostic/origin';

/** Admin list bound: the newest rows scanned before grouping by email. */
const ADMIN_LIST_SCAN_LIMIT = 2000;
/** Rows returned (and joined against billing) per admin list call. */
const ADMIN_LIST_RESULT_LIMIT = 200;
/** Rows read and deleted per erasure batch, and the most one call erases. */
const ERASURE_BATCH_SIZE = 100;
const ERASURE_MAX_ROWS = 1000;
const REPORT_EMAIL_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/**
 * Persist a diagnostic lead. Server-bridge only (via /api/career-diagnostic,
 * which applies the IP rate limit, the honeypot and the launch flag). The
 * result is recomputed here from the answers, skip logic included; the
 * privacy-notice time is the server's, and the optional marketing opt-in is
 * stored (with its version) only when true, and then starts the newsletter's
 * double opt-in (`newsletter.subscribeFromDiagnostic`). Hot long-form leads
 * also get the admin's call page.
 */
export const submit = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    name: v.string(),
    email: v.string(),
    linkedinUrl: v.optional(v.string()),
    formVersion: v.string(),
    answers: careerDiagnosticAnswersValidator,
    /** Long form P12. */
    freeText: v.optional(v.string()),
    consentVersion: v.string(),
    marketingOptIn: v.optional(v.boolean()),
    locale: v.string(),
    origin: careerDiagnosticOriginValidator,
  },
  handler: async (ctx, { bridgeSecret, ...args }) => {
    requireBridgeSecret(bridgeSecret);

    const name = args.name.trim();
    const email = normalizeEmail(args.email);
    if (!name) throw new ConvexError({ code: 'MISSING_FIELD', field: 'name' });
    if (name.length > CAREER_DIAGNOSTIC_LIMITS.name) throw new ConvexError({ code: 'FIELD_TOO_LONG', field: 'name' });
    if (email.length > CAREER_DIAGNOSTIC_LIMITS.email)
      throw new ConvexError({ code: 'FIELD_TOO_LONG', field: 'email' });
    const emailCheck = validateEmail(email);
    if (!emailCheck.ok) throw new ConvexError({ code: 'EMAIL_REJECTED', reason: emailCheck.code });

    const linkedinUrl = args.linkedinUrl?.trim() ? normalizeLinkedInUrl(args.linkedinUrl) : undefined;
    if (linkedinUrl === null) throw new ConvexError({ code: 'INVALID_LINKEDIN_URL' });
    if (args.consentVersion !== CONSENT_VERSION) throw new ConvexError({ code: 'CONSENT_VERSION_MISMATCH' });

    const form = Object.prototype.hasOwnProperty.call(DIAGNOSTIC_FORMS, args.formVersion)
      ? DIAGNOSTIC_FORMS[args.formVersion]
      : undefined;
    const result = form ? scoreDiagnostic(form, args.answers) : null;
    if (!form || !result) throw new ConvexError({ code: 'INVALID_ANSWERS' });
    const freeText = args.freeText?.trim() || undefined;
    if (freeText && form.kind !== 'long') throw new ConvexError({ code: 'INVALID_ANSWERS' });
    if (freeText && freeText.length > CAREER_DIAGNOSTIC_LIMITS.freeText) {
      throw new ConvexError({ code: 'FIELD_TOO_LONG', field: 'freeText' });
    }

    const now = Date.now();
    // One report per address per day: the form is public, so a resubmit loop
    // must not turn it into a mail relay towards someone else's inbox. The slot
    // is claimed at insert, before the email is sent, so back-to-back submits
    // cannot both queue one. A claim never moves, so only rows created in the
    // last 24 h can hold it (`by_email` ends with `_creationTime`), which keeps
    // the scan bounded.
    const sendsReport =
      canSendCareerDiagnosticEmail(email) &&
      !(await ctx.db
        .query('careerDiagnosticLeads')
        .withIndex('by_email', (q) => q.eq('email', email).gte('_creationTime', now - REPORT_EMAIL_COOLDOWN_MS))
        .order('desc')
        .filter((q) => q.gte(q.field('reportEmailSentAt'), now - REPORT_EMAIL_COOLDOWN_MS))
        .first());
    const id = await ctx.db.insert('careerDiagnosticLeads', {
      name,
      email,
      linkedinUrl,
      formVersion: form.version,
      answers: args.answers.map(({ questionId, optionId }) => ({ questionId, optionId })),
      ...result,
      freeText,
      origin: normalizeOrigin(args.origin),
      consentAt: now,
      consentVersion: CONSENT_VERSION,
      ...(args.marketingOptIn === true
        ? { marketingOptIn: true, marketingConsentVersion: MARKETING_CONSENT_VERSION }
        : {}),
      locale: args.locale.slice(0, 10),
      status: 'new',
      createdAt: now,
      // Set when queued, not when sent: this field is the daily slot.
      ...(sendsReport ? { reportEmailSentAt: now } : {}),
    });
    if (sendsReport) {
      await ctx.scheduler.runAfter(0, internal.careerDiagnosticEmails.sendReport, { leadId: id });
    }
    // Segment the newsletter by the latest diagnostic of this email.
    const subscriber = await ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first();
    if (subscriber) await ctx.db.patch(subscriber._id, { diagnosticSegment: result.segment });
    if (args.marketingOptIn === true) {
      await ctx.scheduler.runAfter(0, internal.newsletter.subscribeFromDiagnostic, { email, locale: args.locale });
    }
    // Campaign follow-up 24 h later, only while the admin automation is on.
    await scheduleDiagnosticFollowUp(ctx, email, args.marketingOptIn === true);

    const { segment, score, maxScore, classification, secondBrake, salaryGap } = result;
    return { segment, score, maxScore, classification, secondBrake, salaryGap };
  },
});

/**
 * Admin list: the latest submission per email (newest first, either form) with how many
 * times that email answered and whether an account with that email has an
 * active paid plan, joined at read time. Marketing emails go through the
 * newsletter's consent gate (convex/lib/newsletterAudience.ts), never from here.
 */
export const list = query({
  args: {
    segment: v.optional(careerDiagnosticSegmentValidator),
    classification: v.optional(careerDiagnosticClassificationValidator),
    source: v.optional(v.string()),
    /** Exact version, e.g. `short-v2`. */
    formVersion: v.optional(v.string()),
    /** Either form, every version. */
    form: v.optional(v.union(v.literal('short'), v.literal('long'))),
    /** Whether the latest submission opted in to marketing emails. */
    marketingOptIn: v.optional(v.boolean()),
    /** Free text over name, email, source, campaign, segment (code or name) and form. */
    search: v.optional(v.string()),
  },
  handler: async (ctx, { segment, classification, source, formVersion, form, marketingOptIn, search }) => {
    await requireAdmin(ctx);
    const rows = await ctx.db
      .query('careerDiagnosticLeads')
      .withIndex('by_createdAt')
      .order('desc')
      .take(ADMIN_LIST_SCAN_LIMIT);

    const latest = new Map<string, Doc<'careerDiagnosticLeads'>>();
    const submissions = new Map<string, number>();
    for (const row of rows) {
      if (!latest.has(row.email)) latest.set(row.email, row);
      submissions.set(row.email, (submissions.get(row.email) ?? 0) + 1);
    }

    const wantedSource = source?.trim().toLowerCase();
    const query = foldText(search ?? '');
    // Every filter but the temperature: the chips count what each one would list.
    const matching = [...latest.values()].filter(
      (row) =>
        (!segment || row.segment === segment) &&
        (!formVersion || row.formVersion === formVersion) &&
        (!form || DIAGNOSTIC_FORMS[row.formVersion]?.kind === form) &&
        (marketingOptIn === undefined || (row.marketingOptIn === true) === marketingOptIn) &&
        (!wantedSource || matchesSource(row, wantedSource)) &&
        (!query || searchText(row).includes(query)),
    );
    const counts = { all: matching.length, hot: 0, warm: 0, cold: 0 };
    for (const row of matching) counts[row.classification] += 1;

    const filtered = classification ? matching.filter((row) => row.classification === classification) : matching;
    const leads = await Promise.all(
      filtered.slice(0, ADMIN_LIST_RESULT_LIMIT).map(async (row) => ({
        ...row,
        submissions: submissions.get(row.email) ?? 1,
        paid: await isPayingEmail(ctx.db, row.email),
      })),
    );
    return { leads, counts, total: latest.size };
  },
});

/** Lowercase without accents, so «direccion» finds «Sin dirección». */
function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

/**
 * The source filter: the lead's funnel label (`diagnosticSourceLabel`,
 * case-insensitive), or for a referral lead its network's host however it is
 * typed (`www.linkedin.com`, `lnkd.in`).
 */
function matchesSource(row: Doc<'careerDiagnosticLeads'>, wanted: string): boolean {
  const label = diagnosticSourceLabel(row.origin);
  if (label === wanted) return true;
  // A referral label or a bare host, written with any of the network's hosts.
  const host = REFERRAL_LABEL.exec(wanted)?.[1] ?? wanted;
  return label === `(referral: ${canonicalReferrerHost(host)})`;
}

/**
 * The lead's funnel source as the admin sees it, in every admin language:
 * «Directo», «Web de origen» plus the label (which holds the host), or the
 * UTM source.
 */
function sourceSearchNames(row: Doc<'careerDiagnosticLeads'>): readonly string[] {
  const label = diagnosticSourceLabel(row.origin);
  if (label === DIRECT_SOURCE) return DIAGNOSTIC_SEARCH_NAMES.direct;
  if (!row.origin.utm_source && row.origin.referrer) return [...DIAGNOSTIC_SEARCH_NAMES.referral, label];
  return [label];
}

/** What the admin search box looks through for one lead. */
function searchText(row: Doc<'careerDiagnosticLeads'>): string {
  const kind = DIAGNOSTIC_FORMS[row.formVersion]?.kind ?? 'short';
  return foldText(
    [
      row.name,
      row.email,
      ...sourceSearchNames(row),
      row.origin.utm_campaign,
      row.segment,
      ...(DIAGNOSTIC_SEARCH_NAMES.segments[row.segment] ?? []),
      kind,
      ...DIAGNOSTIC_SEARCH_NAMES.forms[kind],
      row.formVersion,
    ]
      .filter(Boolean)
      .join('\n'),
  );
}

export const update = mutation({
  args: {
    id: v.id('careerDiagnosticLeads'),
    status: v.optional(careerDiagnosticLeadStatusValidator),
    adminNotes: v.optional(v.string()),
  },
  handler: async (ctx, { id, status, adminNotes }) => {
    await requireAdmin(ctx);
    const notes = adminNotes?.trim();
    if (notes && notes.length > CAREER_DIAGNOSTIC_LIMITS.adminNotes) {
      throw new ConvexError({ code: 'FIELD_TOO_LONG', field: 'adminNotes' });
    }
    await ctx.db.patch(id, {
      ...(status ? { status } : {}),
      ...(adminNotes !== undefined ? { adminNotes: notes || undefined } : {}),
    });
  },
});

/**
 * GDPR erasure: delete every submission for an email (normalized), admin only.
 * Bounded per call; returns how many rows were deleted.
 */
export const deleteByEmail = mutation({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const email = normalizeEmail(args.email);
    if (!email) throw new ConvexError({ code: 'MISSING_FIELD', field: 'email' });

    let deleted = 0;
    while (deleted < ERASURE_MAX_ROWS) {
      const batch = await ctx.db
        .query('careerDiagnosticLeads')
        .withIndex('by_email', (q) => q.eq('email', email))
        .take(Math.min(ERASURE_BATCH_SIZE, ERASURE_MAX_ROWS - deleted));
      if (batch.length === 0) break;
      for (const row of batch) await ctx.db.delete(row._id);
      deleted += batch.length;
    }
    // The newsletter segment is derived from these answers: it goes with them.
    const subscriber = await ctx.db
      .query('newsletterSubscribers')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first();
    if (subscriber?.diagnosticSegment) await ctx.db.patch(subscriber._id, { diagnosticSegment: undefined });
    return deleted;
  },
});

export const getForReport = internalQuery({
  args: { leadId: v.id('careerDiagnosticLeads') },
  handler: async (ctx, { leadId }) => await ctx.db.get(leadId),
});

/**
 * Clears `reportEmailSentAt` when `sendReport` skipped the report or it failed
 * before Resend accepted it, so the visitor can resubmit. A lead erased
 * meanwhile (`deleteByEmail`) has no slot to free.
 */
export const releaseReportSlot = internalMutation({
  args: { leadId: v.id('careerDiagnosticLeads') },
  handler: async (ctx, { leadId }) => {
    if (!(await ctx.db.get(leadId))) return;
    await ctx.db.patch(leadId, { reportEmailSentAt: undefined });
  },
});
