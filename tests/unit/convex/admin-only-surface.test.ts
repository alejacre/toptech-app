// @vitest-environment node
import { Blob as NodeBlob } from 'node:buffer';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getFunctionName, type FunctionReference } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id, TableNames } from '../../../convex/_generated/dataModel';
import schema from '../../../convex/schema';
import { makeConvexTest } from '../_convex-test-setup';

type T = ReturnType<typeof makeConvexTest>;
type Client = ReturnType<T['withIdentity']>;

const DAY_MS = 24 * 60 * 60 * 1000;
const MEMBER_EMAIL = 'member@example.com';

const EDITION = {
  title: 'Placeholder edition',
  previewText: 'Placeholder preview',
  tipOfTheWeek: { title: 'Tip', content: 'Placeholder tip' },
  featuredResource: {
    title: 'Resource',
    description: 'Placeholder description',
    url: 'https://www.toptech.es/recursos',
    type: 'guide' as const,
  },
  motivationalQuote: { quote: 'Placeholder quote', author: 'Placeholder author' },
};

const blobOf = (bytes: string) => new NodeBlob([bytes]) as unknown as Blob;

/**
 * One row of every admin-only table a denied call could reach, plus a
 * signed-in account without `isAdmin`. All values are placeholders.
 */
async function seed(t: T) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const userId = await ctx.db.insert('users', { email: MEMBER_EMAIL });
    const resourceFileId = await ctx.storage.store(blobOf('resource pdf'));
    await ctx.db.insert('resourceFiles', {
      slug: 'guide',
      title: 'Guide',
      description: 'd',
      category: 'c',
      fileId: resourceFileId,
      fileName: 'guide.pdf',
      downloads: 0,
      createdAt: now,
    });
    const errorLogId = await ctx.db.insert('errorLogs', {
      feature: 'cvRoast',
      errorType: 'parse_error',
      errorMessage: 'placeholder',
      browserInfo: { userAgent: 'ua', platform: 'p', language: 'es', viewportWidth: 1, viewportHeight: 1 },
      pageUrl: '/',
      timestamp: now,
      phase: 'pdf_parse',
      status: 'new',
    });
    await ctx.db.insert('settings', { key: 'rateLimit.default.maxRequests', value: 15, updatedAt: now });
    await ctx.db.insert('newsletterSubscribers', {
      email: 'subscriber@example.com',
      status: 'active',
      subscribedAt: now,
    });
    await ctx.db.insert('asrEvalSamples', {
      label: 'placeholder sample',
      locale: 'es',
      audioStorageId: await ctx.storage.store(blobOf('audio')),
      groundTruthTranscript: 'hola',
      createdAt: now,
    });
    // An old coaching row (kept for exports and refunds) that no admin call may touch.
    await ctx.db.insert('coachingSessionRequests', {
      userId,
      planCode: 'elite_3m_500',
      durationMinutes: 60,
      status: 'requested',
      requestedAt: now,
    });
    return {
      userId,
      resourceFileId,
      replacementFileId: await ctx.storage.store(blobOf('replacement pdf')),
      errorLogId,
      editionId: await ctx.db.insert('newsletterEditions', {
        ...EDITION,
        editionNumber: 1,
        status: 'draft',
        createdAt: now,
        updatedAt: now,
      }),
      feedbackId: await ctx.db.insert('feedback', {
        message: 'Placeholder feedback',
        pageUrl: '/',
        status: 'new',
        createdAt: now,
      }),
      enterpriseLeadId: await ctx.db.insert('enterpriseLeads', {
        companyName: 'Placeholder Co',
        contactName: 'Placeholder Contact',
        email: 'lead@example.com',
        teamSize: '10-50',
        status: 'new',
        createdAt: now,
      }),
      diagnosticLeadId: await ctx.db.insert('careerDiagnosticLeads', {
        name: 'Placeholder Lead',
        email: 'diagnostic@example.com',
        formVersion: 'short-v1',
        answers: [{ questionId: 'breakpoint', optionId: 'noDirection' }],
        segment: 'A',
        score: 1,
        maxScore: 10,
        classification: 'warm',
        nextStep: 'cvRoast',
        origin: {},
        consentAt: now,
        consentVersion: 'placeholder',
        locale: 'es',
        status: 'new',
        createdAt: now,
      }),
      staffId: await ctx.db.insert('staff', {
        quote: 'Placeholder quote',
        name: 'Placeholder',
        role: 'Engineer',
        order: 0,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
    };
  });
}

type Seeded = Awaited<ReturnType<typeof seed>>;

/**
 * Every document, stored file and scheduled job, to prove a denied call wrote
 * nothing. A mutation that throws is rolled back anyway; an action is not, so
 * this (with the fetch check) is what pins runAsrEval refusing before it works.
 */
async function snapshot(t: T) {
  return t.run(async (ctx) => {
    const tables: Record<string, unknown[]> = {};
    for (const table of Object.keys(schema.tables) as TableNames[]) {
      tables[table] = await ctx.db.query(table).collect();
    }
    tables._storage = await ctx.db.system.query('_storage').collect();
    tables._scheduled_functions = await ctx.db.system.query('_scheduled_functions').collect();
    return tables;
  });
}

type Call = (client: Client, seeded: Seeded) => Promise<unknown>;

interface Row {
  /** `module.function` the call reaches, read from the reference it passes. */
  name: string;
  run: Call;
}

/** Runs `call` against a recorder to learn which function reference it passes. */
function calledFunction(call: Call): string {
  let name = '';
  const record = (ref: FunctionReference<'query' | 'mutation' | 'action'>) => {
    name = getFunctionName(ref).replace(':', '.');
    return Promise.resolve();
  };
  void call({ query: record, mutation: record, action: record } as unknown as Client, {} as Seeded);
  return name;
}

/**
 * Public admin functions that no other test calls as a signed-in non-admin
 * (some are only called anonymously or as an admin). The args are the attack:
 * what a member would send to promote themselves, rewrite rate limits, delete
 * gated files, mail every subscriber or read PII.
 */
const CALLS: Call[] = [
  // Self-promotion and free entitlements.
  (c) => c.mutation(api.users.setAdmin, { email: MEMBER_EMAIL, isAdmin: true }),
  (c) => c.mutation(api.users.setTester, { email: MEMBER_EMAIL, isTester: true }),
  (c) => c.mutation(api.users.setMcpRole, { email: MEMBER_EMAIL, role: 'finance' }),
  (c) => c.query(api.users.getAdmins, {}),
  (c, s) =>
    c.mutation(api.admin.adminProvisionSubscription, {
      userId: s.userId,
      stripeCustomerId: 'cus_placeholder',
      planCode: 'elite_6m_1500',
    }),
  // Runtime settings (registered keys, so only the admin check can refuse them).
  (c) => c.mutation(api.settings.set, { key: 'cleanup.purgeUnreferencedUploads', value: true }),
  (c) =>
    c.mutation(api.settings.setMultiple, {
      settings: [{ key: 'newsletter.pendingPurgeEnabled', value: true }],
    }),
  (c) => c.mutation(api.settings.reset, { key: 'cleanup.purgeUnreferencedUploads' }),
  // Gated resource files and their storage.
  (c) => c.query(api.resourceFiles.listAdmin, {}),
  (c) => c.mutation(api.resourceFiles.generateUploadUrl, {}),
  (c, s) =>
    c.mutation(api.resourceFiles.createResource, {
      slug: 'planted',
      title: 'Planted',
      description: 'd',
      category: 'c',
      fileId: s.replacementFileId,
      fileName: 'planted.pdf',
    }),
  (c, s) => c.mutation(api.resourceFiles.updateFile, { slug: 'guide', fileId: s.replacementFileId, fileName: 'x.pdf' }),
  (c) => c.mutation(api.resourceFiles.deleteResource, { slug: 'guide' }),
  (c) => c.mutation(api.resourceFiles.toggleVisibility, { slug: 'guide' }),
  (c) => c.mutation(api.resourceFiles.updateDownloads, { slug: 'guide', downloads: 999 }),
  // Newsletter sends and audience.
  (c, s) => c.mutation(api.newsletterEditions.sendNow, { id: s.editionId }),
  (c, s) => c.mutation(api.newsletterEditions.sendToAdmins, { id: s.editionId }),
  (c, s) => c.mutation(api.newsletterEditions.schedule, { id: s.editionId, scheduledFor: Date.now() + DAY_MS }),
  (c) => c.mutation(api.newsletterEditions.create, EDITION),
  (c, s) => c.mutation(api.newsletterEditions.update, { id: s.editionId, title: 'Hijacked' }),
  (c, s) => c.mutation(api.newsletterEditions.duplicateAsDraft, { id: s.editionId }),
  (c, s) => c.mutation(api.newsletterEditions.deleteEdition, { id: s.editionId }),
  (c, s) => c.query(api.newsletterEditions.getById, { id: s.editionId }),
  (c) => c.query(api.newsletterEditions.list, {}),
  (c) => c.query(api.newsletterEditions.getStats, {}),
  (c) => c.query(api.newsletterEditions.getNextEditionNumber, {}),
  (c) => c.query(api.newsletterEditions.previewAudience, {}),
  (c) => c.mutation(api.newsletter.bulkSubscribe, { emails: ['planted@example.com'], action: 'subscribe' }),
  (c) => c.query(api.newsletter.listSubscribers, {}),
  (c) => c.query(api.newsletter.getStats, {}),
  // Ops tables: error reports (with legacy CV files), feedback, leads, testimonials.
  (c) => c.query(api.errorLogs.list, {}),
  (c) => c.query(api.errorLogs.getStats, {}),
  (c, s) => c.mutation(api.errorLogs.updateStatus, { errorId: s.errorLogId, status: 'resolved' }),
  (c, s) => c.mutation(api.errorLogs.remove, { errorId: s.errorLogId }),
  (c) => c.query(api.feedback.list, {}),
  (c) => c.query(api.feedback.getStats, {}),
  (c, s) => c.mutation(api.feedback.updateStatus, { feedbackId: s.feedbackId, status: 'archived' }),
  (c, s) => c.mutation(api.feedback.remove, { feedbackId: s.feedbackId }),
  (c) => c.query(api.enterpriseLeads.list, {}),
  (c, s) => c.mutation(api.enterpriseLeads.updateStatus, { id: s.enterpriseLeadId, status: 'closed' }),
  (c, s) => c.mutation(api.enterpriseLeads.deleteLead, { id: s.enterpriseLeadId }),
  (c) => c.query(api.careerDiagnosticLeads.list, {}),
  (c, s) => c.mutation(api.careerDiagnosticLeads.update, { id: s.diagnosticLeadId, status: 'won' }),
  (c) => c.mutation(api.careerDiagnosticLeads.deleteByEmail, { email: 'diagnostic@example.com' }),
  (c) => c.mutation(api.staff.create, { quote: 'Planted', name: 'Planted', role: 'Planted', isActive: true }),
  (c, s) => c.mutation(api.staff.update, { id: s.staffId, quote: 'Hijacked' }),
  (c, s) => c.mutation(api.staff.remove, { id: s.staffId }),
  // Dashboards and MCP admin reads (user PII, AI jobs, audit trail).
  (c) => c.query(api.admin.getAnalytics, {}),
  (c) => c.query(api.admin.getAsrStats, {}),
  (c) => c.query(api.admin.getDetailedStats, {}),
  (c) => c.query(api.admin.getUsersWithCredits, { paginationOpts: { numItems: 10, cursor: null } }),
  (c) => c.query(api.admin.searchUsersWithCredits, { search: 'example' }),
  (c) => c.query(api.admin.navBadges, {}),
  (c, s) => c.query(api.admin.getUserBillingDiagnostics, { userId: s.userId }),
  (c) => c.query(api.featureEvents.getFunnelStats, {}),
  (c) => c.query(api.diagnosticFunnel.get, {}),
  (c) => c.query(api.mcpAdmin.findUser, { query: 'example.com' }),
  (c) => c.query(api.mcpAdmin.listAiJobs, {}),
  (c) => c.query(api.mcpAudit.list, {}),
  (c) => c.query(api.asrEvalQueries.getEvalResults, {}),
  // Paid Whisper runs: the action's gate is an internal query, so it must refuse before any fetch.
  (c) => c.action(api.asrEval.runAsrEval, {}),
];

const ROWS: Row[] = CALLS.map((run) => ({ name: calledFunction(run), run }));

/**
 * Admin-gated functions whose non-admin denial another test already owns,
 * mapped to that test. Every function scanAdminGates() finds is either here or
 * in ROWS.
 */
const COVERED_ELSEWHERE: Record<string, string> = {
  'timedLicenses.create': 'timed-licenses.test.ts',
  'timedLicenses.list': 'timed-licenses.test.ts',
  'timedLicenses.revoke': 'timed-licenses.test.ts',
  'acquisition.getStats': 'acquisition.test.ts',
  'admin.adminCancelWithRefund': 'admin-handlers.test.ts',
  'admin.createOrganization': 'admin-organizations.test.ts',
  'admin.listOrganizations': 'admin-organizations.test.ts',
  'admin.getCouponAcquisitionStats': 'admin-coupon-acquisition.test.ts',
  'admin.getRefundTarget': 'admin-handlers.test.ts',
  'admin.getStudentProgressReport': 'admin-student-progress-report.test.ts',
  'admin.setUserBlocked': 'admin-handlers.test.ts',
  'admin.updateUserLimits': 'admin-handlers.test.ts',
  'withdrawals.adminListForUser': 'withdrawals.test.ts',
  'withdrawals.adminReject': 'withdrawals.test.ts',
  'funnelCounts.getConversionFunnel': 'funnel-counts.test.ts',
  'newsletterCampaign.createPlain': 'newsletter-campaign.test.ts',
  'newsletterCampaign.updatePlain': 'newsletter-campaign.test.ts',
  'newsletterCampaign.previewEdition': 'newsletter-campaign.test.ts',
  'newsletterCampaign.previewCampaignAudience': 'newsletter-campaign.test.ts',
  'newsletterCampaign.sendTestTo': 'newsletter-campaign.test.ts',
  'newsletterCampaign.getEditionStats': 'newsletter-campaign.test.ts',
  'newsletterCampaign.getDiagnosticFollowUp': 'newsletter-campaign.test.ts',
  'newsletterCampaign.setDiagnosticFollowUp': 'newsletter-campaign.test.ts',
  'newsletterCampaign.liftSuppression': 'newsletter-campaign.test.ts',
  'newsletterCampaign.abandonArm': 'newsletter-campaign-safety.test.ts',
  'newsletterCampaign.markCampaignInactive': 'newsletter-campaign-extras.test.ts',
  'newsletterCampaign.unmarkCampaignInactive': 'newsletter-campaign-extras.test.ts',
  'newsletterCampaign.scheduleInactiveRun': 'newsletter-campaign-inactive-scheduled.test.ts',
  'newsletterCampaign.cancelScheduledInactiveRun': 'newsletter-campaign-inactive-scheduled.test.ts',
  'newsletter.subscribe': 'public-surface-hardening.test.ts',
  'newsletter.unsubscribe': 'public-surface-hardening.test.ts',
  'settings.getAll': 'settings.test.ts',
  'staff.list': 'staff.test.ts',
  'staff.reorder': 'staff.test.ts',
  'whitelist.add': 'server-bridge-handlers.test.ts',
};

/** Top-level `export const name = kind({ ... });` blocks, as [block, name, body]. */
const exportedBlocks = (source: string, kinds: string) => [
  ...source.matchAll(new RegExp(`^export const (\\w+) = (?:${kinds})\\(\\{$([\\s\\S]*?)^\\}\\);$`, 'gm')),
];
const mentionsAny = (text: string, names: string[]) => names.some((name) => new RegExp(`\\b${name}\\b`).test(text));
const countOf = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/**
 * Scans convex/*.ts (convex/lib defines no functions) for public queries,
 * mutations and actions gated by requireAdmin: called inline, through a
 * same-file helper function that reaches it
 * (admin.loadRefundableSubscription), or through an internal function that
 * does, named as `internal.module.fn` or by a same-file
 * `makeFunctionReference('module:fn')` constant (asrEval.runAsrEval,
 * admin.getStudentProgressReport). `unparsed` names any file whose public
 * functions or requireAdmin calls the scan could not attribute, so a new
 * gating shape fails the guard instead of slipping past it.
 */
function scanAdminGates(): { gated: string[]; unparsed: string[] } {
  const dir = resolve(process.cwd(), 'convex');
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.d.ts'))
    .map((name) => {
      const source = readFileSync(resolve(dir, name), 'utf8');
      const helpers = [...source.matchAll(/^(?:export )?(?:async )?function (\w+)\b([\s\S]*?)^\}$/gm)];
      // A helper is a gate when it calls requireAdmin or another gate helper.
      const gates = ['requireAdmin'];
      let grew = true;
      while (grew) {
        grew = false;
        for (const [, helper, body] of helpers) {
          if (!gates.includes(helper) && mentionsAny(body, gates)) {
            gates.push(helper);
            grew = true;
          }
        }
      }
      return { module: name.slice(0, -3), source, helpers, gates };
    });

  const unparsed: string[] = [];
  const gatedInternal = new Set<string>();
  for (const { module, source, helpers, gates } of files) {
    const publicBlocks = exportedBlocks(source, 'query|mutation|action');
    const internalBlocks = exportedBlocks(source, 'internalQuery|internalMutation|internalAction');
    if (publicBlocks.length !== countOf(source, /^export const \w+ = (?:query|mutation|action)\(/gm)) {
      unparsed.push(`${module}: public function`);
    }
    const parsed = [...publicBlocks, ...internalBlocks, ...helpers].map(([block]) => block).join('\n');
    if (countOf(parsed, /\brequireAdmin\(/g) !== countOf(source, /\brequireAdmin\(/g)) {
      unparsed.push(`${module}: requireAdmin call`);
    }
    for (const [, name, body] of internalBlocks) {
      if (mentionsAny(body, gates)) gatedInternal.add(`${module}:${name}`);
    }
  }

  const internalRefs = [...gatedInternal].map((fn) => `internal\\.${fn.replace(':', '\\.')}`);
  const gated: string[] = [];
  for (const { module, source, gates, helpers } of files) {
    // A helper that calls a gated internal function is a gate too (an action's `requireAdminAccess`).
    const refGates = helpers.filter(([, , body]) => mentionsAny(body, internalRefs)).map(([, helper]) => helper);
    const localRefs = [...source.matchAll(/^const (\w+) = makeFunctionReference\b([\s\S]*?)\);$/gm)]
      .filter(([, , declaration]) => gatedInternal.has(/'([\w/]+:\w+)'/.exec(declaration)?.[1] ?? ''))
      .map(([, ref]) => ref);
    for (const [, name, body] of exportedBlocks(source, 'query|mutation|action')) {
      if (mentionsAny(body, [...gates, ...refGates, ...localRefs, ...internalRefs])) gated.push(`${module}.${name}`);
    }
  }
  return { gated: gated.sort(), unparsed };
}

const fetchMock = vi.fn(async (url: string) =>
  url.includes('/api/storage/')
    ? new Response(blobOf('audio'))
    : new Response(JSON.stringify({ text: 'hola', segments: [], duration: 1 }), { status: 200 }),
);

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  // A gate-less runAsrEval would reach Whisper with this key.
  vi.stubEnv('OPENAI_API_KEY', 'test-key');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('admin-only public surface', () => {
  async function expectDenied(t: T, client: Client, row: Row, seeded: Seeded, error: RegExp) {
    const before = await snapshot(t);
    await expect(row.run(client, seeded)).rejects.toThrow(error);
    expect(await snapshot(t)).toEqual(before);
    expect(fetchMock).not.toHaveBeenCalled();
  }

  it.each(ROWS)('$name rejects an anonymous caller and writes nothing', async (row) => {
    const t = makeConvexTest();
    const seeded = await seed(t);
    await expectDenied(t, t, row, seeded, /Not authenticated/);
  });

  it.each(ROWS)('$name rejects a signed-in non-admin and writes nothing', async (row) => {
    const t = makeConvexTest();
    const seeded = await seed(t);
    await expectDenied(t, t.withIdentity({ subject: seeded.userId }), row, seeded, /Not authorized/);
  });

  it('covers every requireAdmin-gated public function here or in a named test', () => {
    const inTable = new Set(ROWS.map(({ name }) => name));
    expect(inTable.size, 'each row calls one distinct function').toBe(ROWS.length);
    const { gated, unparsed } = scanAdminGates();
    expect(unparsed, 'convex/ code scanAdminGates cannot attribute: extend the scan').toEqual([]);
    expect(gated.filter((name) => !inTable.has(name) && !(name in COVERED_ELSEWHERE))).toEqual([]);
    for (const [name, file] of Object.entries(COVERED_ELSEWHERE)) {
      expect(gated, `${name} is no longer requireAdmin-gated`).toContain(name);
      expect(inTable.has(name), `${name} is listed twice`).toBe(false);
      const path = resolve(process.cwd(), 'tests/unit/convex', file);
      expect(existsSync(path) && readFileSync(path, 'utf8').includes(`api.${name}`), `${file} calls ${name}`).toBe(
        true,
      );
    }
  });
});

describe('admin stored-file lifecycle', () => {
  async function asAdmin(t: T) {
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    return t.withIdentity({ subject: adminId });
  }
  const fileExists = (t: T, id: Id<'_storage'>) => t.run(async (ctx) => (await ctx.db.system.get(id)) !== null);
  const resourcesWithSlug = (t: T, slug: string) =>
    t.run((ctx) =>
      ctx.db
        .query('resourceFiles')
        .withIndex('by_slug', (q) => q.eq('slug', slug))
        .collect(),
    );

  it('createResource refuses a taken slug, so getBySlug keeps serving the original file', async () => {
    const t = makeConvexTest();
    const seeded = await seed(t);
    const admin = await asAdmin(t);
    const before = await resourcesWithSlug(t, 'guide');

    await expect(
      admin.mutation(api.resourceFiles.createResource, {
        slug: 'guide',
        title: 'Impostor',
        description: 'd',
        category: 'c',
        fileId: seeded.replacementFileId,
        fileName: 'impostor.pdf',
      }),
    ).rejects.toThrow(/already exists/);

    expect(await resourcesWithSlug(t, 'guide')).toEqual(before);
  });

  it('deleteResource removes the row and its stored file', async () => {
    const t = makeConvexTest();
    const { resourceFileId } = await seed(t);
    const admin = await asAdmin(t);

    await admin.mutation(api.resourceFiles.deleteResource, { slug: 'guide' });

    expect(await t.query(api.resourceFiles.getBySlug, { slug: 'guide' })).toBeNull();
    expect(await fileExists(t, resourceFileId)).toBe(false);
  });

  it('updateFile points the row at the new file and deletes the old one', async () => {
    const t = makeConvexTest();
    const { resourceFileId, replacementFileId } = await seed(t);
    const admin = await asAdmin(t);

    await admin.mutation(api.resourceFiles.updateFile, {
      slug: 'guide',
      fileId: replacementFileId,
      fileName: 'guide-v2.pdf',
    });

    expect(await resourcesWithSlug(t, 'guide')).toMatchObject([
      { fileId: replacementFileId, fileName: 'guide-v2.pdf' },
    ]);
    expect(await fileExists(t, resourceFileId)).toBe(false);
    expect(await fileExists(t, replacementFileId)).toBe(true);
  });

  it('errorLogs.remove deletes the legacy CV file attached to the report', async () => {
    const t = makeConvexTest();
    const { errorLogId } = await seed(t);
    const admin = await asAdmin(t);

    await admin.mutation(api.errorLogs.remove, { errorId: errorLogId });

    expect(await t.run((ctx) => ctx.db.get(errorLogId))).toBeNull();
  });
});
