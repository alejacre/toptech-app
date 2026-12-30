// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Id } from '../../../convex/_generated/dataModel';
import { api } from '../../../convex/_generated/api';
import { asUser, makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';

type Status = 'new' | 'contacted' | 'won' | 'lost';

function diagnosticLead(email: string, status: Status, createdAt: number) {
  return {
    name: 'Placeholder Lead',
    email,
    formVersion: 'short-v1',
    answers: [{ questionId: 'breakpoint', optionId: 'noDirection' }],
    segment: 'A' as const,
    score: 1,
    maxScore: 10,
    classification: 'warm' as const,
    nextStep: 'cvRoast' as const,
    origin: {},
    consentAt: createdAt,
    consentVersion: 'placeholder',
    locale: 'es',
    status,
    createdAt,
  };
}

async function seedAdmin(t: ConvexTestHarness) {
  const ids = await t.run(async (ctx) => ({
    adminId: await ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }),
    memberId: await ctx.db.insert('users', { email: 'member@example.com' }),
  }));
  return { ...ids, admin: asUser(t, ids.adminId) };
}

function feedback(status: 'new' | 'reviewed' | 'archived') {
  return { message: 'Placeholder', pageUrl: '/', status, createdAt: Date.now() };
}

function enterpriseLead(status: 'new' | 'contacted' | 'closed') {
  return {
    companyName: 'Placeholder',
    contactName: 'Placeholder',
    email: 'company@example.com',
    teamSize: '10',
    status,
    createdAt: Date.now(),
  };
}

function sessionRequest(userId: Id<'users'>, status: 'requested' | 'done' | 'cancelled') {
  return { userId, planCode: 'pro', durationMinutes: 60, status, requestedAt: Date.now() };
}

describe('admin.navBadges', () => {
  it('refuses anyone who is not an admin', async () => {
    const t = makeConvexTest();
    const { memberId } = await seedAdmin(t);

    await expect(t.query(api.admin.navBadges, {})).rejects.toThrow();
    await expect(asUser(t, memberId).query(api.admin.navBadges, {})).rejects.toThrow();
  });

  it('is zero everywhere on an empty project', async () => {
    const t = makeConvexTest();
    const { admin } = await seedAdmin(t);

    await expect(admin.query(api.admin.navBadges, {})).resolves.toEqual({
      leads: 0,
      users: 0,
      reports: 0,
    });
  });

  it('counts what is waiting for the admin in each section', async () => {
    const t = makeConvexTest();
    const { admin, memberId } = await seedAdmin(t);
    await t.run(async (ctx) => {
      // Leads: two new diagnostic leads, one new enterprise lead.
      await ctx.db.insert('careerDiagnosticLeads', diagnosticLead('a@example.com', 'new', 1));
      await ctx.db.insert('careerDiagnosticLeads', diagnosticLead('b@example.com', 'new', 2));
      await ctx.db.insert('careerDiagnosticLeads', diagnosticLead('c@example.com', 'contacted', 3));
      // The list shows one row per email (the latest): an older "new" submission
      // of an email whose latest one was handled is not pending.
      await ctx.db.insert('careerDiagnosticLeads', diagnosticLead('d@example.com', 'new', 4));
      await ctx.db.insert('careerDiagnosticLeads', diagnosticLead('d@example.com', 'won', 5));
      // Two submissions from the same email count once.
      await ctx.db.insert('careerDiagnosticLeads', diagnosticLead('e@example.com', 'new', 6));
      await ctx.db.insert('careerDiagnosticLeads', diagnosticLead('e@example.com', 'new', 7));
      await ctx.db.insert('enterpriseLeads', enterpriseLead('new'));
      await ctx.db.insert('enterpriseLeads', enterpriseLead('closed'));
      // Old coaching rows (coaching ended 24/11/2026) are kept but count nowhere.
      await ctx.db.insert('coachingSessionRequests', sessionRequest(memberId, 'requested'));
      await ctx.db.insert('coachingSessionRequests', sessionRequest(memberId, 'done'));
      await ctx.db.insert('lauraCheckIns', { userId: memberId, kind: 'offer', status: 'new', createdAt: 1 });
      await ctx.db.insert('lauraCheckIns', { userId: memberId, kind: 'inactive', status: 'new', createdAt: 2 });
      await ctx.db.insert('lauraCheckIns', { userId: memberId, kind: 'offer', status: 'handled', createdAt: 3 });
      // Reports: new feedback only.
      await ctx.db.insert('feedback', feedback('new'));
      await ctx.db.insert('feedback', feedback('reviewed'));
    });

    await expect(admin.query(api.admin.navBadges, {})).resolves.toEqual({
      leads: 4,
      users: 0,
      reports: 1,
    });
  });

  it('still counts a fresh lead behind many stale new resubmissions', async () => {
    const t = makeConvexTest();
    const { admin } = await seedAdmin(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 120; i += 1) {
        const email = `old${i}@example.com`;
        await ctx.db.insert('careerDiagnosticLeads', diagnosticLead(email, 'new', i));
        await ctx.db.insert('careerDiagnosticLeads', diagnosticLead(email, 'contacted', 1000 + i));
      }
      await ctx.db.insert('careerDiagnosticLeads', diagnosticLead('fresh@example.com', 'new', 5000));
    });

    const badges = await admin.query(api.admin.navBadges, {});
    expect(badges.leads).toBe(1);
  });

  it('stops counting past the cap so the badge reads 99+', async () => {
    const t = makeConvexTest();
    const { admin } = await seedAdmin(t);
    await t.run(async (ctx) => {
      for (let index = 0; index < 120; index += 1) await ctx.db.insert('feedback', feedback('new'));
    });

    const badges = await admin.query(api.admin.navBadges, {});
    expect(badges.reports).toBe(100);
  });
});
