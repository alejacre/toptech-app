// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';
import { activeSources } from '../../../convex/lib/dailyOffers/sources';

type T = ReturnType<typeof makeConvexTest>;

const DAY = '2026-10-21';
const NEXT_DAY = '2026-10-22';

const posting = (externalId: string, title: string, extra: Record<string, unknown> = {}) => ({
  externalId,
  title,
  location: 'Madrid, Spain',
  workMode: undefined,
  applyUrl: `https://jobs.lever.co/acme/${externalId}`,
  postedAt: 1_790_000_000_000,
  description: `About ${title}.`,
  ...extra,
});

async function seedUser(t: T, email = 'ana@test.com', roles: string[] = ['Customer Success Manager']) {
  const userId = await t.run((ctx) => ctx.db.insert('users', { email }));
  await t.run(async (ctx) => {
    for (const title of roles) {
      await ctx.db.insert('targetRoles', {
        userId,
        title,
        titleKey: title.toLowerCase(),
        atsKeywords: ['HubSpot'],
        createdAt: Date.now(),
      });
    }
  });
  return { userId, asUser: t.withIdentity({ subject: userId as string }) };
}

async function syncFeed(t: T, company: string, board: string, postings: ReturnType<typeof posting>[]) {
  await t.mutation(internal.dailyOffers.syncPostings, {
    provider: 'lever',
    board,
    company,
    seenAt: Date.now(),
    postings,
  });
}

/** Reads today's offers, asserting the feature is on for this user. */
async function enabledToday(asUser: ReturnType<T['withIdentity']>) {
  const today = await asUser.query(api.dailyOffers.listToday, {});
  expect(today).toMatchObject({ enabled: true });
  if (!today?.enabled) throw new Error('expected daily offers to be enabled');
  return today;
}

async function seedFeeds(t: T) {
  await syncFeed(t, 'One', 'one', [posting('1a', 'Customer Success Manager', { description: 'HubSpot daily' })]);
  await syncFeed(t, 'Two', 'two', [posting('2a', 'Senior Customer Success Manager')]);
  await syncFeed(t, 'Three', 'three', [posting('3a', 'Customer Success Manager')]);
  await syncFeed(t, 'Four', 'four', [posting('4a', 'Customer Success Manager')]);
  await syncFeed(t, 'Five', 'five', [posting('5a', 'Customer Success Manager')]);
  await syncFeed(t, 'Six', 'six', [posting('6a', 'Customer Success Manager', { postedAt: 1_700_000_000_000 })]);
  await syncFeed(t, 'Seven', 'seven', [posting('7a', 'Backend Engineer')]);
}

describe('daily offers', () => {
  let t: T;

  beforeEach(() => {
    vi.stubEnv('DAILY_OFFERS_ENABLED', 'true');
    vi.stubEnv('DAILY_OFFERS_ALLOWLIST', '');
    t = makeConvexTest();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('proposes at most five matching offers a day, best first, once per day', async () => {
    const { userId, asUser } = await seedUser(t);
    await seedFeeds(t);

    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: DAY });
    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: DAY });

    const today = await enabledToday(asUser);
    expect(today).toMatchObject({ enabled: true, hasTargetRoles: true, day: DAY });
    expect(today.offers).toHaveLength(5);
    expect(today.offers[0]).toMatchObject({ company: 'One', status: 'proposed', matchedKeywords: ['HubSpot'] });
    expect(today.offers.map((o) => o.title)).not.toContain('Backend Engineer');
  });

  it('proposes nothing to a user without target roles', async () => {
    const { userId, asUser } = await seedUser(t, 'nobody@test.com', []);
    await seedFeeds(t);
    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: DAY });
    expect(await asUser.query(api.dailyOffers.listToday, {})).toMatchObject({
      enabled: true,
      hasTargetRoles: false,
      offers: [],
    });
  });

  it('is invisible when the feature is off or the user is not on the allowlist', async () => {
    const { asUser } = await seedUser(t);
    vi.stubEnv('DAILY_OFFERS_ALLOWLIST', 'laura@test.com');
    expect(await asUser.query(api.dailyOffers.listToday, {})).toEqual({ enabled: false });
    vi.stubEnv('DAILY_OFFERS_ENABLED', 'false');
    vi.stubEnv('DAILY_OFFERS_ALLOWLIST', '');
    expect(await asUser.query(api.dailyOffers.listToday, {})).toEqual({ enabled: false });
    expect(await t.query(api.dailyOffers.listToday, {})).toBeNull();
  });

  it('approving saves the offer to the tracker; nothing is sent', async () => {
    const { userId, asUser } = await seedUser(t);
    await seedFeeds(t);
    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: DAY });
    const today = await enabledToday(asUser);
    const pick = today.offers[0];

    const { jobApplicationId } = await asUser.mutation(api.dailyOffers.decide, {
      pickId: pick._id,
      decision: 'approve',
    });

    const application = await t.run((ctx) => ctx.db.get(jobApplicationId as Id<'jobApplications'>));
    expect(application).toMatchObject({
      userId,
      company: 'One',
      role: 'Customer Success Manager',
      url: 'https://jobs.lever.co/acme/1a',
      jobDescription: 'HubSpot daily',
      status: 'saved',
      channel: 'company_site',
    });
    const after = await enabledToday(asUser);
    expect(after.offers[0]).toMatchObject({ status: 'approved', jobApplicationId });

    await expect(asUser.mutation(api.dailyOffers.decide, { pickId: pick._id, decision: 'approve' })).rejects.toThrow(
      /ALREADY_DECIDED/,
    );
  });

  it("refuses to decide another user's offer", async () => {
    const { userId } = await seedUser(t);
    const intruder = await seedUser(t, 'eve@test.com');
    await seedFeeds(t);
    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: DAY });
    const [pick] = await t.run((ctx) =>
      ctx.db
        .query('dailyOfferPicks')
        .withIndex('by_user_day', (q) => q.eq('userId', userId))
        .collect(),
    );
    await expect(
      intruder.asUser.mutation(api.dailyOffers.decide, { pickId: pick._id, decision: 'discard', reason: 'role' }),
    ).rejects.toThrow(/Not found/);
  });

  it("refuses to approve another user's offer, or any offer once the user loses access", async () => {
    const { userId, asUser } = await seedUser(t);
    const intruder = await seedUser(t, 'eve@test.com');
    await seedFeeds(t);
    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: DAY });
    const [pick] = await t.run((ctx) =>
      ctx.db
        .query('dailyOfferPicks')
        .withIndex('by_user_day', (q) => q.eq('userId', userId))
        .collect(),
    );
    await expect(
      intruder.asUser.mutation(api.dailyOffers.decide, { pickId: pick._id, decision: 'approve' }),
    ).rejects.toThrow(/Not found/);
    vi.stubEnv('DAILY_OFFERS_ALLOWLIST', 'laura@test.com');
    await expect(asUser.mutation(api.dailyOffers.decide, { pickId: pick._id, decision: 'approve' })).rejects.toThrow(
      /Not found/,
    );
    const applications = await t.run((ctx) => ctx.db.query('jobApplications').collect());
    expect(applications).toEqual([]);
  });

  it('a discard needs a reason', async () => {
    const { userId, asUser } = await seedUser(t);
    await seedFeeds(t);
    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: DAY });
    const today = await enabledToday(asUser);
    await expect(
      asUser.mutation(api.dailyOffers.decide, { pickId: today.offers[0]._id, decision: 'discard' }),
    ).rejects.toThrow(/REASON_REQUIRED/);
  });

  it('still proposes five when one employer floods the board or was applied to recently', async () => {
    const { userId, asUser } = await seedUser(t);
    await t.run((ctx) =>
      ctx.db.insert('jobApplications', {
        userId,
        company: 'Big',
        role: 'Something',
        status: 'saved',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    await syncFeed(
      t,
      'Big',
      'big',
      Array.from({ length: 30 }, (_, i) => posting(`big${i}`, 'Customer Success Manager', { description: 'HubSpot' })),
    );
    await syncFeed(
      t,
      'Flood',
      'flood',
      Array.from({ length: 30 }, (_, i) => posting(`fl${i}`, 'Customer Success Manager', { description: 'HubSpot' })),
    );
    for (const name of ['A', 'B', 'C', 'D']) {
      await syncFeed(t, name, name.toLowerCase(), [posting(`${name}1`, 'Customer Success Manager')]);
    }
    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: DAY });
    const today = await enabledToday(asUser);
    expect(today.offers.map((o) => o.company).sort()).toEqual(['A', 'B', 'C', 'D', 'Flood']);
  });

  it('a discard by role keeps that title out of later days', async () => {
    const { userId, asUser } = await seedUser(t, 'ana@test.com', ['Customer Success Manager', 'Account Manager']);
    await syncFeed(t, 'One', 'one', [posting('1a', 'Account Manager')]);
    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: DAY });
    const today = await enabledToday(asUser);
    await asUser.mutation(api.dailyOffers.decide, { pickId: today.offers[0]._id, decision: 'discard', reason: 'role' });
    await syncFeed(t, 'Two', 'two', [posting('2a', 'Account Manager'), posting('2b', 'Customer Success Manager')]);
    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: NEXT_DAY });
    const next = await enabledToday(asUser);
    expect(next.offers.map((o) => o.title)).toEqual(['Customer Success Manager']);
  });

  it('a discard by company keeps that company out of later days, and offers are never repeated', async () => {
    const { userId, asUser } = await seedUser(t);
    await seedFeeds(t);
    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: DAY });
    const today = await enabledToday(asUser);
    const firstDay = today.offers.map((o) => o.company);
    await asUser.mutation(api.dailyOffers.decide, {
      pickId: today.offers[0]._id,
      decision: 'discard',
      reason: 'company',
    });
    await syncFeed(t, 'One', 'one', [
      posting('1a', 'Customer Success Manager'),
      posting('1b', 'Customer Success Manager II'),
    ]);

    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: NEXT_DAY });

    const next = await enabledToday(asUser);
    expect(next.day).toBe(NEXT_DAY);
    expect(next.offers.map((o) => o.company)).toEqual(['Six']);
    expect(firstDay).not.toContain('Six');
  });

  it('closes the ads of boards that left the curated list or were switched off', async () => {
    await syncFeed(t, 'Gone', 'gone', [posting('g1', 'Customer Success Manager')]);
    await syncFeed(t, 'Kept', 'kept', [posting('k1', 'Customer Success Manager')]);
    await t.mutation(internal.dailyOffers.closeInactiveSources, { active: ['lever/kept'], closedAt: Date.now() });
    const open = await t.run((ctx) =>
      ctx.db
        .query('jobPostings')
        .withIndex('by_open_lastSeen', (q) => q.eq('open', true))
        .collect(),
    );
    expect(open.map((p) => p.board)).toEqual(['kept']);
  });

  it('closes postings that left the feed and stops proposing them', async () => {
    const { userId, asUser } = await seedUser(t);
    await syncFeed(t, 'One', 'one', [posting('1a', 'Customer Success Manager')]);
    const later = Date.now() + 1000;
    await t.mutation(internal.dailyOffers.syncPostings, {
      provider: 'lever',
      board: 'one',
      company: 'One',
      seenAt: later,
      postings: [],
    });
    await t.mutation(internal.dailyOffers.closeUnseen, { provider: 'lever', board: 'one', seen: [], closedAt: later });
    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: DAY });
    const today = await enabledToday(asUser);
    expect(today.offers).toEqual([]);
  });
});

describe('daily offers jobs', () => {
  let t: T;

  beforeEach(() => {
    vi.stubEnv('DAILY_OFFERS_ENABLED', 'true');
    vi.stubEnv('DAILY_OFFERS_ALLOWLIST', '');
    t = makeConvexTest();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const openBoards = async () =>
    (
      await t.run((ctx) =>
        ctx.db
          .query('jobPostings')
          .withIndex('by_open_lastSeen', (q) => q.eq('open', true))
          .collect(),
      )
    ).map((p) => `${p.provider}/${p.board}/${p.externalId}`);

  async function seedAd(provider: 'greenhouse' | 'lever' | 'ashby', board: string, externalId: string) {
    await t.mutation(internal.dailyOffers.syncPostings, {
      provider,
      board,
      company: board,
      seenAt: Date.now() - 60_000,
      postings: [posting(externalId, 'Customer Success Manager')],
    });
  }

  it('ingest refreshes boards that answer and keeps the ads of boards that fail or answer garbage', async () => {
    await seedAd('lever', 'qonto', 'old');
    await seedAd('greenhouse', 'cabify', 'kept-on-error');
    await seedAd('ashby', 'perk', 'kept-on-garbage');
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/postings/qonto')) {
        return new Response(
          JSON.stringify([
            {
              id: 'new',
              text: 'Data Analyst',
              hostedUrl: 'https://jobs.lever.co/qonto/new',
              categories: { location: 'Madrid' },
            },
          ]),
        );
      }
      if (url.includes('/job-board/perk')) return new Response(JSON.stringify({ ok: false }));
      return new Response('down', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await t.action(internal.dailyOffers.ingestAll, {});

    expect(result).toMatchObject({ failed: expect.any(Number) });
    expect(await openBoards()).toEqual(
      expect.arrayContaining(['lever/qonto/new', 'greenhouse/cabify/kept-on-error', 'ashby/perk/kept-on-garbage']),
    );
    expect(await openBoards()).not.toContain('lever/qonto/old');
    for (const [, init] of fetchMock.mock.calls as unknown as [string, RequestInit][]) {
      expect(init.redirect).toBe('error');
    }
  });

  it('ingest reads boards in parallel, at most four at a time, and still counts each failure', async () => {
    let inFlight = 0;
    let peak = 0;
    const fetchMock = vi.fn(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
      inFlight -= 1;
      return new Response('down', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await t.action(internal.dailyOffers.ingestAll, {});

    expect(fetchMock).toHaveBeenCalledTimes(activeSources().length);
    expect(result).toEqual({ sources: activeSources().length, failed: activeSources().length });
    expect(peak).toBe(4);
  });

  it('a re-read of an unchanged ad writes nothing; a changed or missing ad is written', async () => {
    const first = Date.now() - 2 * 24 * 60 * 60 * 1000;
    const ads = [posting('same', 'Customer Success Manager'), posting('edit', 'Account Manager')];
    const sync = (seenAt: number, postings: ReturnType<typeof posting>[]) =>
      t.mutation(internal.dailyOffers.syncPostings, {
        provider: 'lever',
        board: 'acme',
        company: 'Acme',
        seenAt,
        postings,
      });
    const read = () =>
      t.run(async (ctx) =>
        Object.fromEntries((await ctx.db.query('jobPostings').collect()).map((p) => [p.externalId, p] as const)),
      );
    await sync(first, [...ads, posting('gone', 'Sales Manager')]);
    const before = await read();

    const later = Date.now();
    const today = [ads[0], { ...ads[1], title: 'Senior Account Manager' }];
    await sync(later, today);
    await t.mutation(internal.dailyOffers.closeUnseen, {
      provider: 'lever',
      board: 'acme',
      seen: today.map((p) => p.externalId),
      closedAt: later,
    });

    const after = await read();
    expect(after.same).toEqual(before.same);
    expect(after.edit).toMatchObject({ title: 'Senior Account Manager', open: true, lastSeenAt: later });
    expect(after.gone).toMatchObject({ open: false, lastSeenAt: later });
  });

  it('an unchanged ad of a removed board is kept a month from its close, then dropped', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const day = 24 * 60 * 60 * 1000;
      const firstSeen = Date.now() - 90 * day;
      const sync = (seenAt: number) =>
        t.mutation(internal.dailyOffers.syncPostings, {
          provider: 'lever',
          board: 'gone',
          company: 'Gone',
          seenAt,
          postings: [posting('g1', 'Customer Success Manager')],
        });
      await sync(firstSeen);
      await sync(Date.now() - day); // unchanged: lastSeenAt stays 90 days old
      await t.mutation(internal.dailyOffers.closeInactiveSources, { active: [], closedAt: Date.now() });
      const ad = () => t.run((ctx) => ctx.db.query('jobPostings').first());
      expect(await ad()).toMatchObject({ open: false, lastSeenAt: Date.now() });

      vi.setSystemTime(Date.now() + day);
      await t.mutation(internal.dailyOffers.cleanupStale, {});
      expect(await ad()).not.toBeNull();
      expect(await t.run((ctx) => ctx.db.query('jobPostingDetails').collect())).toHaveLength(1);

      vi.setSystemTime(Date.now() + 31 * day);
      await t.mutation(internal.dailyOffers.cleanupStale, {});
      expect(await ad()).toBeNull();
      expect(await t.run((ctx) => ctx.db.query('jobPostingDetails').collect())).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  const leverFeed = (ids: string[]) =>
    ids.map((id) => ({
      id,
      text: 'Customer Success Manager',
      hostedUrl: `https://jobs.lever.co/qonto/${id}`,
      categories: { location: 'Madrid' },
    }));

  it('a board over the 8192 ads one run can track fails closed with an explicit error', async () => {
    await seedAd('lever', 'qonto', 'kept');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('/postings/qonto')
          ? new Response(JSON.stringify(leverFeed(Array.from({ length: 8193 }, (_, i) => `ad${i}`))))
          : new Response('down', { status: 500 }),
      ),
    );

    const result = await t.action(internal.dailyOffers.ingestAll, {});

    expect(result).toEqual({ sources: activeSources().length, failed: activeSources().length });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/lever\/qonto failed: Feed has 8193 ads, over the 8192/));
    expect(await openBoards()).toContain('lever/qonto/kept');
    expect(await openBoards()).toHaveLength(1);
    warn.mockRestore();
  });

  it('closes every unseen ad of a board with more open ads than one close page', async () => {
    await t.run(async (ctx) => {
      for (let i = 0; i < 1201; i += 1) {
        await ctx.db.insert('jobPostings', {
          provider: 'lever',
          board: 'qonto',
          externalId: `old${i}`,
          company: 'Qonto',
          title: 'Customer Success Manager',
          applyUrl: `https://jobs.lever.co/qonto/old${i}`,
          open: true,
          firstSeenAt: Date.now() - 60_000,
          lastSeenAt: Date.now() - 60_000,
        });
      }
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('/postings/qonto')
          ? new Response(JSON.stringify(leverFeed(['old7', 'new'])))
          : new Response('down', { status: 500 }),
      ),
    );

    await t.action(internal.dailyOffers.ingestAll, {});

    expect((await openBoards()).sort()).toEqual(['lever/qonto/new', 'lever/qonto/old7']);
  });

  it('ingest does nothing while the feature is off', async () => {
    vi.stubEnv('DAILY_OFFERS_ENABLED', 'false');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await t.action(internal.dailyOffers.ingestAll, {})).toEqual({ skipped: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('the daily batch proposes offers only to allowlisted users', async () => {
    vi.useFakeTimers();
    try {
      vi.stubEnv('DAILY_OFFERS_ALLOWLIST', 'ana@test.com');
      const ana = await seedUser(t, 'ana@test.com');
      const eve = await seedUser(t, 'eve@test.com');
      await seedFeeds(t);
      await t.mutation(internal.dailyOffers.generateBatch, { day: DAY });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const picksOf = (userId: Id<'users'>) =>
        t.run((ctx) =>
          ctx.db
            .query('dailyOfferPicks')
            .withIndex('by_user_day', (q) => q.eq('userId', userId))
            .collect(),
        );
      expect(await picksOf(ana.userId)).toHaveLength(5);
      expect(await picksOf(eve.userId)).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('caps approvals at ten in 24 hours', async () => {
    const { userId, asUser } = await seedUser(t);
    const postingId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('jobPostings', {
        provider: 'lever',
        board: 'acme',
        externalId: 'x',
        company: 'Acme',
        title: 'Customer Success Manager',
        applyUrl: 'https://jobs.lever.co/acme/x',
        open: true,
        firstSeenAt: Date.now(),
        lastSeenAt: Date.now(),
      });
      return id;
    });
    const pickIds = await t.run(async (ctx) => {
      const ids: Id<'dailyOfferPicks'>[] = [];
      for (let i = 0; i < 11; i++) {
        ids.push(
          await ctx.db.insert('dailyOfferPicks', {
            userId,
            postingId,
            day: i < 5 ? DAY : NEXT_DAY,
            company: `Company ${i}`,
            title: 'Customer Success Manager',
            applyUrl: 'https://jobs.lever.co/acme/x',
            score: 80,
            matchedRole: 'Customer Success Manager',
            matchedKeywords: [],
            status: 'proposed',
            createdAt: Date.now(),
          }),
        );
      }
      return ids;
    });
    for (const pickId of pickIds.slice(0, 10)) {
      await asUser.mutation(api.dailyOffers.decide, { pickId, decision: 'approve' });
    }
    await expect(asUser.mutation(api.dailyOffers.decide, { pickId: pickIds[10], decision: 'approve' })).rejects.toThrow(
      /DAILY_LIMIT/,
    );
  });

  it('a closed ad that comes back to the feed is open again with its new description', async () => {
    const { userId, asUser } = await seedUser(t);
    await syncFeed(t, 'One', 'one', [posting('1a', 'Customer Success Manager', { description: 'Old text' })]);
    await t.mutation(internal.dailyOffers.closeUnseen, {
      provider: 'lever',
      board: 'one',
      seen: [],
      closedAt: Date.now() + 1,
    });
    await syncFeed(t, 'One', 'one', [posting('1a', 'Customer Success Manager', { description: 'New text' })]);
    await t.mutation(internal.dailyOffers.generateForUser, { userId, day: DAY });
    const today = await enabledToday(asUser);
    const { jobApplicationId } = await asUser.mutation(api.dailyOffers.decide, {
      pickId: today.offers[0]._id,
      decision: 'approve',
    });
    const application = await t.run((ctx) => ctx.db.get(jobApplicationId as Id<'jobApplications'>));
    expect(application?.jobDescription).toBe('New text');
  });

  it('retention drops ads closed over a month ago and picks older than 180 days, and keeps the rest', async () => {
    const { userId } = await seedUser(t);
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const ids = await t.run(async (ctx) => {
      const ad = (externalId: string, open: boolean, lastSeenAt: number) =>
        ctx.db.insert('jobPostings', {
          provider: 'lever',
          board: 'acme',
          externalId,
          company: 'Acme',
          title: 'Role',
          applyUrl: `https://jobs.lever.co/acme/${externalId}`,
          open,
          firstSeenAt: lastSeenAt,
          lastSeenAt,
        });
      const oldClosed = await ad('old-closed', false, now - 31 * day);
      const recentClosed = await ad('recent-closed', false, now - 5 * day);
      const oldOpen = await ad('old-open', true, now - 60 * day);
      await ctx.db.insert('jobPostingDetails', { postingId: oldClosed, description: 'x' });
      const pick = (createdAt: number) =>
        ctx.db.insert('dailyOfferPicks', {
          userId,
          postingId: recentClosed,
          day: DAY,
          company: 'Acme',
          title: 'Role',
          applyUrl: 'https://jobs.lever.co/acme/r',
          score: 1,
          matchedRole: 'Role',
          matchedKeywords: [],
          status: 'proposed',
          createdAt,
        });
      return { oldClosed, recentClosed, oldOpen, oldPick: await pick(now - 181 * day), newPick: await pick(now - day) };
    });

    await t.mutation(internal.dailyOffers.cleanupStale, {});

    const left = await t.run(async (ctx) => ({
      oldClosed: await ctx.db.get(ids.oldClosed),
      recentClosed: await ctx.db.get(ids.recentClosed),
      oldOpen: await ctx.db.get(ids.oldOpen),
      oldPick: await ctx.db.get(ids.oldPick),
      newPick: await ctx.db.get(ids.newPick),
      details: await ctx.db.query('jobPostingDetails').collect(),
    }));
    expect(left.oldClosed).toBeNull();
    expect(left.details).toEqual([]);
    expect(left.recentClosed).not.toBeNull();
    expect(left.oldOpen).not.toBeNull();
    expect(left.oldPick).toBeNull();
    expect(left.newPick).not.toBeNull();
  });
});

describe('activeSources', () => {
  it('keeps only sources with a terms review and skips the ones switched off by env', () => {
    const sources = activeSources({ DAILY_OFFERS_DISABLED_SOURCES: 'lever/qonto, greenhouse/cabify' });
    expect(sources.every((s) => s.termsReviewReference.length > 0)).toBe(true);
    expect(sources.some((s) => s.board === 'qonto' || s.board === 'cabify')).toBe(false);
    expect(sources.some((s) => s.board === 'docplanner')).toBe(true);
  });
});
