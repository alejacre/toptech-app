// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { asUser, makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';

async function seedTenant(t: ConvexTestHarness, suffix: string) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const ownerId = await ctx.db.insert('users', {
      email: `owner.${suffix}@test.com`,
      name: `Owner ${suffix}`,
      createdAt: now,
    });
    const coordinatorId = await ctx.db.insert('users', {
      email: `coordinator.${suffix}@test.com`,
      name: `Coordinator ${suffix}`,
      createdAt: now,
    });
    const studentId = await ctx.db.insert('users', {
      email: `student.${suffix}@test.com`,
      name: `Student ${suffix}`,
      createdAt: now,
    });
    const organizationId = await ctx.db.insert('organizations', {
      name: `Organization ${suffix}`,
      slug: `organization-${suffix}`,
      status: 'active',
      ownerUserId: ownerId,
      isActive: true,
      createdBy: ownerId,
      createdAt: now,
      updatedAt: now,
    });
    const coordinatorMembershipId = await ctx.db.insert('organizationMemberships', {
      organizationId,
      email: `coordinator.${suffix}@test.com`,
      userId: coordinatorId,
      role: 'coordinator',
      status: 'active',
      invitedBy: ownerId,
      invitedAt: now,
      acceptedAt: now,
      updatedAt: now,
    });
    await ctx.db.insert('organizationMemberships', {
      organizationId,
      email: `student.${suffix}@test.com`,
      userId: studentId,
      role: 'student',
      status: 'active',
      invitedBy: ownerId,
      invitedAt: now,
      acceptedAt: now,
      updatedAt: now,
    });
    const cohortId = await ctx.db.insert('cohorts', {
      organizationId,
      name: `Cohort ${suffix}`,
      status: 'active',
      createdBy: ownerId,
      createdAt: now,
      updatedAt: now,
    });
    const enrollmentId = await ctx.db.insert('cohortEnrollments', {
      organizationId,
      cohortId,
      email: `student.${suffix}@test.com`,
      userId: studentId,
      status: 'active',
      invitedBy: ownerId,
      invitedAt: now,
      enrolledAt: now,
      updatedAt: now,
    });
    return {
      ownerId,
      coordinatorId,
      coordinatorMembershipId,
      studentId,
      organizationId,
      cohortId,
      enrollmentId,
    };
  });
}

describe('B2B coordinator MCP Convex boundary', () => {
  it('requires authentication and an active coordinator membership', async () => {
    const t = makeConvexTest();
    await expect(t.query(api.b2bMcp.listVisibleCohorts, {})).rejects.toThrow('Not authenticated');

    const outsiderId = await t.run((ctx) => ctx.db.insert('users', { email: 'outsider@test.com' }));
    await expect(asUser(t, outsiderId).query(api.b2bMcp.listVisibleCohorts, {})).rejects.toThrow(
      'Active coordinator membership required',
    );
  });

  it('lists visible cohorts and audits authorized student reads without product data', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'alpha');
    await t.run((ctx) =>
      ctx.db.insert('userMilestones', {
        userId: tenant.studentId,
        key: 'cv_updated',
        status: 'completed',
        source: 'manual',
        evidenceType: 'note',
        evidenceNote: 'Sensitive professional evidence',
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    const coordinator = asUser(t, tenant.coordinatorId);

    const cohorts = await coordinator.query(api.b2bMcp.listVisibleCohorts, { limit: 10 });
    expect(cohorts.nextCursor).toBeNull();
    expect(cohorts.cohorts).toEqual([
      expect.objectContaining({
        coordinatorRole: 'coordinator',
        organization: expect.objectContaining({ id: tenant.organizationId }),
        cohort: expect.objectContaining({ id: tenant.cohortId }),
      }),
    ]);

    const roster = await coordinator.mutation(api.b2bMcp.listStudentsForCohort, {
      cohortId: tenant.cohortId,
      limit: 10,
    });
    expect(roster.students).toEqual([
      expect.objectContaining({
        enrollmentId: tenant.enrollmentId,
        name: 'Student alpha',
        email: 'student.alpha@test.com',
        status: 'active',
      }),
    ]);

    const progress = await coordinator.mutation(api.b2bMcp.getStudentProgress, {
      enrollmentId: tenant.enrollmentId,
    });
    expect(progress.progress).toMatchObject({
      enrollmentStatus: 'active',
      productProgress: {
        status: 'unavailable',
        reason: 'progress_sharing_not_available_on_this_surface',
      },
    });
    expect(JSON.stringify(progress)).not.toContain('Sensitive professional evidence');
    expect(JSON.stringify(progress)).not.toContain('cv_updated');

    const audit = await t.run((ctx) => ctx.db.query('mcpAuditLog').withIndex('by_at').collect());
    expect(audit).toHaveLength(2);
    expect(audit).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tool: 'list_cohort_students',
          role: 'b2b',
          userId: tenant.coordinatorId,
          organizationId: tenant.organizationId,
          studentUserIds: [tenant.studentId],
          enrollmentIds: [tenant.enrollmentId],
          isError: false,
        }),
        expect.objectContaining({
          tool: 'get_student_progress',
          userId: tenant.coordinatorId,
          organizationId: tenant.organizationId,
          studentUserIds: [tenant.studentId],
          enrollmentIds: [tenant.enrollmentId],
        }),
      ]),
    );
  });

  it('does not reveal a linked account name before the student accepts membership', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'pending-name');
    const invited = await t.run(async (ctx) => {
      const now = Date.now();
      const userId = await ctx.db.insert('users', {
        email: 'pending.student@test.com',
        name: 'Private Pending Name',
        createdAt: now,
      });
      await ctx.db.insert('organizationMemberships', {
        organizationId: tenant.organizationId,
        email: 'pending.student@test.com',
        userId,
        role: 'student',
        status: 'invited',
        invitedBy: tenant.ownerId,
        invitedAt: now,
        expiresAt: now + 60_000,
        updatedAt: now,
      });
      const enrollmentId = await ctx.db.insert('cohortEnrollments', {
        organizationId: tenant.organizationId,
        cohortId: tenant.cohortId,
        email: 'pending.student@test.com',
        userId,
        status: 'invited',
        invitedBy: tenant.ownerId,
        invitedAt: now,
        expiresAt: now + 60_000,
        updatedAt: now,
      });
      return { enrollmentId };
    });
    const coordinator = asUser(t, tenant.coordinatorId);

    const roster = await coordinator.mutation(api.b2bMcp.listStudentsForCohort, {
      cohortId: tenant.cohortId,
      limit: 10,
    });
    const invitedStudent = roster.students.find((student) => student.enrollmentId === invited.enrollmentId);
    expect(invitedStudent).toMatchObject({
      email: 'pending.student@test.com',
      status: 'invited',
    });
    expect(invitedStudent).not.toHaveProperty('name');

    const progress = await coordinator.mutation(api.b2bMcp.getStudentProgress, {
      enrollmentId: invited.enrollmentId,
    });
    expect(progress.student).toMatchObject({
      email: 'pending.student@test.com',
    });
    expect(progress.student).not.toHaveProperty('name');
    expect(JSON.stringify({ roster, progress })).not.toContain('Private Pending Name');
  });

  it('paginates all visible cohorts and students without dropping authorized rows', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'pages');
    const extra = await t.run(async (ctx) => {
      const now = Date.now();
      const cohortIds = [
        await ctx.db.insert('cohorts', {
          organizationId: tenant.organizationId,
          name: 'Cohort pages 2',
          status: 'active',
          createdBy: tenant.ownerId,
          createdAt: now + 1,
          updatedAt: now + 1,
        }),
        await ctx.db.insert('cohorts', {
          organizationId: tenant.organizationId,
          name: 'Cohort pages 3',
          status: 'active',
          createdBy: tenant.ownerId,
          createdAt: now + 2,
          updatedAt: now + 2,
        }),
      ];
      const enrollmentIds = [];
      for (let index = 2; index <= 3; index++) {
        const email = `student.pages.${index}@test.com`;
        const userId = await ctx.db.insert('users', {
          email,
          name: `Student pages ${index}`,
          createdAt: now + index,
        });
        await ctx.db.insert('organizationMemberships', {
          organizationId: tenant.organizationId,
          email,
          userId,
          role: 'student',
          status: 'active',
          invitedBy: tenant.ownerId,
          invitedAt: now,
          acceptedAt: now,
          updatedAt: now,
        });
        enrollmentIds.push(
          await ctx.db.insert('cohortEnrollments', {
            organizationId: tenant.organizationId,
            cohortId: tenant.cohortId,
            email,
            userId,
            status: 'active',
            invitedBy: tenant.ownerId,
            invitedAt: now,
            enrolledAt: now,
            updatedAt: now,
          }),
        );
      }
      return { cohortIds, enrollmentIds };
    });
    const coordinator = asUser(t, tenant.coordinatorId);

    const firstCohorts = await coordinator.query(api.b2bMcp.listVisibleCohorts, { limit: 2 });
    expect(firstCohorts.cohorts).toHaveLength(2);
    expect(firstCohorts.nextCursor).not.toBeNull();
    const secondCohorts = await coordinator.query(api.b2bMcp.listVisibleCohorts, {
      limit: 2,
      cursor: firstCohorts.nextCursor!,
    });
    expect([...firstCohorts.cohorts, ...secondCohorts.cohorts].map((row) => row.cohort.id)).toEqual(
      expect.arrayContaining([tenant.cohortId, ...extra.cohortIds]),
    );
    expect(secondCohorts.nextCursor).toBeNull();

    const firstStudents = await coordinator.mutation(api.b2bMcp.listStudentsForCohort, {
      cohortId: tenant.cohortId,
      limit: 2,
    });
    expect(firstStudents.students).toHaveLength(2);
    expect(firstStudents.nextCursor).not.toBeNull();
    const secondStudents = await coordinator.mutation(api.b2bMcp.listStudentsForCohort, {
      cohortId: tenant.cohortId,
      limit: 2,
      cursor: firstStudents.nextCursor!,
    });
    expect([...firstStudents.students, ...secondStudents.students].map((student) => student.enrollmentId)).toEqual(
      expect.arrayContaining([tenant.enrollmentId, ...extra.enrollmentIds]),
    );
    expect(secondStudents.nextCursor).toBeNull();
  });

  it('continues cohort pagination after traversing 25 authorized organizations', async () => {
    const t = makeConvexTest();
    const fixture = await t.run(async (ctx) => {
      const now = Date.now();
      const ownerId = await ctx.db.insert('users', { email: 'owner.many-orgs@test.com', createdAt: now });
      const coordinatorId = await ctx.db.insert('users', {
        email: 'coordinator.many-orgs@test.com',
        createdAt: now,
      });
      const organizationIds = [];
      for (let index = 0; index < 26; index++) {
        const organizationId = await ctx.db.insert('organizations', {
          name: `Organization many ${index}`,
          slug: `organization-many-${index}`,
          status: 'active',
          ownerUserId: ownerId,
          isActive: true,
          createdBy: ownerId,
          createdAt: now,
          updatedAt: now,
        });
        organizationIds.push(organizationId);
        await ctx.db.insert('organizationMemberships', {
          organizationId,
          email: 'coordinator.many-orgs@test.com',
          userId: coordinatorId,
          role: 'coordinator',
          status: 'active',
          invitedBy: ownerId,
          invitedAt: now,
          acceptedAt: now,
          updatedAt: now,
        });
      }
      organizationIds.sort((a, b) => a.localeCompare(b));
      const finalOrganizationId = organizationIds.at(-1)!;
      const cohortId = await ctx.db.insert('cohorts', {
        organizationId: finalOrganizationId,
        name: 'Cohort after organization cap',
        status: 'active',
        createdBy: ownerId,
        createdAt: now,
        updatedAt: now,
      });
      return { coordinatorId, cohortId };
    });
    const coordinator = asUser(t, fixture.coordinatorId);

    // Convex allows one `.paginate()` per execution, so a call resolves a single
    // organization; empty ones are skipped within the read budget. Following the
    // cursor must still reach the only cohort, which lives in the last org.
    const first = await coordinator.query(api.b2bMcp.listVisibleCohorts, { limit: 10 });
    expect(first.cohorts).toEqual([]);
    expect(first.nextCursor).not.toBeNull();
    const second = await coordinator.query(api.b2bMcp.listVisibleCohorts, {
      limit: 10,
      cursor: first.nextCursor!,
    });
    expect(second.cohorts.map((row) => row.cohort.id)).toEqual([fixture.cohortId]);
    expect(second.nextCursor).toBeNull();
  });

  it('never paginates twice in one execution while walking every organization', async () => {
    const t = makeConvexTest();
    const fixture = await t.run(async (ctx) => {
      const now = Date.now();
      const ownerId = await ctx.db.insert('users', { email: 'owner.walk@test.com', createdAt: now });
      const coordinatorId = await ctx.db.insert('users', { email: 'coordinator.walk@test.com', createdAt: now });
      const cohortIds = [];
      for (let index = 0; index < 3; index++) {
        const organizationId = await ctx.db.insert('organizations', {
          name: `Organization walk ${index}`,
          slug: `organization-walk-${index}`,
          status: 'active',
          ownerUserId: ownerId,
          isActive: true,
          createdBy: ownerId,
          createdAt: now,
          updatedAt: now,
        });
        await ctx.db.insert('organizationMemberships', {
          organizationId,
          email: 'coordinator.walk@test.com',
          userId: coordinatorId,
          role: 'coordinator',
          status: 'active',
          invitedBy: ownerId,
          invitedAt: now,
          acceptedAt: now,
          updatedAt: now,
        });
        // Two cohorts per organization, so a limit of 1 also splits inside one.
        for (const suffix of ['a', 'b']) {
          cohortIds.push(
            await ctx.db.insert('cohorts', {
              organizationId,
              name: `Cohort ${index}${suffix}`,
              status: 'active',
              createdBy: ownerId,
              createdAt: now,
              updatedAt: now,
            }),
          );
        }
      }
      return { coordinatorId, cohortIds };
    });
    const coordinator = asUser(t, fixture.coordinatorId);

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let call = 0; call < 20; call++) {
      const page: { cohorts: Array<{ cohort: { id: Id<'cohorts'> } }>; nextCursor: string | null } =
        await coordinator.query(api.b2bMcp.listVisibleCohorts, { limit: 1, ...(cursor ? { cursor } : {}) });
      seen.push(...page.cohorts.map((row) => row.cohort.id));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    expect(cursor).toBeNull();
    expect(seen.sort()).toEqual([...fixture.cohortIds].sort());
  });

  it('grants the b2b OAuth scope only from live coordinator membership', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'oauth');
    const outsiderId = await t.run((ctx) => ctx.db.insert('users', { email: 'oauth.outsider@test.com' }));
    const coordinatorRequest = await t.run(async (ctx) => {
      await ctx.db.insert('oauthClients', {
        clientId: 'b2b-client',
        redirectUris: ['https://client.test/callback'],
        tokenEndpointAuthMethod: 'none',
        createdAt: Date.now(),
      });
      const requestId = 'coordinator-request';
      await ctx.db.insert('oauthAuthRequests', {
        requestId,
        clientId: 'b2b-client',
        redirectUri: 'https://client.test/callback',
        codeChallenge: 'challenge',
        codeChallengeMethod: 'S256',
        resource: 'https://www.toptech.es/api/mcp',
        expiresAt: Date.now() + 60_000,
      });
      return requestId;
    });

    await expect(
      asUser(t, tenant.coordinatorId).query(api.oauth.getAuthRequestPublic, {
        requestId: coordinatorRequest,
      }),
    ).resolves.toMatchObject({ role: 'user', scopes: ['user', 'b2b'] });
    await expect(
      asUser(t, tenant.coordinatorId).mutation(api.oauth.mintAuthCode, {
        requestId: coordinatorRequest,
        codeHash: 'coordinator-code',
      }),
    ).resolves.toMatchObject({ role: 'user', scopes: ['user', 'b2b'] });
    // The persisted grant carries the granted scopes, not a client-requested scope.
    const code = await t.run((ctx) =>
      ctx.db
        .query('oauthAuthCodes')
        .withIndex('by_codeHash', (q) => q.eq('codeHash', 'coordinator-code'))
        .first(),
    );
    expect(code?.scope).toBe('user b2b');

    const outsiderRequest = await t.run(async (ctx) => {
      const requestId = 'outsider-request';
      await ctx.db.insert('oauthAuthRequests', {
        requestId,
        clientId: 'b2b-client',
        redirectUri: 'https://client.test/callback',
        codeChallenge: 'challenge',
        codeChallengeMethod: 'S256',
        resource: 'https://www.toptech.es/api/mcp',
        expiresAt: Date.now() + 60_000,
      });
      return requestId;
    });
    // Any signed-in account still gets its own `user` scope, never `b2b`.
    await expect(
      asUser(t, outsiderId).query(api.oauth.getAuthRequestPublic, {
        requestId: outsiderRequest,
      }),
    ).resolves.toMatchObject({ role: 'user', scopes: ['user'] });
    await expect(
      asUser(t, outsiderId).mutation(api.oauth.mintAuthCode, {
        requestId: outsiderRequest,
        codeHash: 'outsider-code',
      }),
    ).resolves.toMatchObject({ scopes: ['user'] });
  });

  it('rejects foreign cohorts and manipulated enrollment ids across tenants', async () => {
    const t = makeConvexTest();
    const alpha = await seedTenant(t, 'alpha-cross');
    const bravo = await seedTenant(t, 'bravo-cross');
    const coordinator = asUser(t, alpha.coordinatorId);

    await expect(
      coordinator.mutation(api.b2bMcp.listStudentsForCohort, {
        cohortId: bravo.cohortId,
        limit: 10,
      }),
    ).rejects.toThrow('Not authorized for this cohort');
    await expect(
      coordinator.mutation(api.b2bMcp.getStudentProgress, {
        enrollmentId: bravo.enrollmentId,
      }),
    ).rejects.toThrow('Not authorized for this cohort');

    const audit = await t.run((ctx) => ctx.db.query('mcpAuditLog').collect());
    expect(audit).toEqual([]);
  });

  it.each(['suspended', 'revoked'] as const)(
    'denies %s coordinator memberships and drops the b2b scope from existing tokens',
    async (status) => {
      const t = makeConvexTest();
      const tenant = await seedTenant(t, status);
      const tokenHash = `token-${status}`;
      await t.run(async (ctx) => {
        await ctx.db.insert('oauthTokens', {
          accessTokenHash: tokenHash,
          refreshTokenHash: `refresh-${status}`,
          clientId: 'client',
          userId: tenant.coordinatorId,
          role: 'b2b',
          accessExpiresAt: Date.now() + 60_000,
          refreshExpiresAt: Date.now() + 60_000,
          revoked: false,
          createdAt: Date.now(),
        });
        await ctx.db.patch(tenant.coordinatorMembershipId, { status, updatedAt: Date.now() });
      });

      await expect(asUser(t, tenant.coordinatorId).query(api.b2bMcp.listVisibleCohorts, {})).rejects.toThrow(
        'Active coordinator membership required',
      );
      // The token stays valid for the account's own tools but loses `b2b` live.
      await expect(t.query(internal.oauth.verifyAccessToken, { accessTokenHash: tokenHash })).resolves.toMatchObject({
        userId: tenant.coordinatorId,
        role: 'user',
        scopes: ['user'],
      });
    },
  );

  it('refuses reads when the organization has been archived', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'archived');
    await t.run((ctx) =>
      ctx.db.patch(tenant.organizationId, { status: 'archived', isActive: false, updatedAt: Date.now() }),
    );

    await expect(
      asUser(t, tenant.coordinatorId).mutation(api.b2bMcp.listStudentsForCohort, {
        cohortId: tenant.cohortId,
      }),
    ).rejects.toThrow('Organization is not active');
  });

  it('fails closed when active memberships are ambiguous', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'ambiguous');
    await t.run((ctx) =>
      ctx.db.insert('organizationMemberships', {
        organizationId: tenant.organizationId,
        email: 'coordinator.ambiguous@test.com',
        userId: tenant.coordinatorId,
        role: 'student',
        status: 'active',
        invitedBy: tenant.ownerId,
        invitedAt: Date.now(),
        acceptedAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );

    const coordinator = asUser(t, tenant.coordinatorId);
    await expect(coordinator.query(api.b2bMcp.listVisibleCohorts, {})).rejects.toThrow(
      'Active coordinator membership required',
    );
    await expect(
      coordinator.mutation(api.b2bMcp.listStudentsForCohort, {
        cohortId: tenant.cohortId,
      }),
    ).rejects.toThrow('Not authorized for this cohort');
  });

  // `limit` is a public v.number(): NaN and decimals must not reach paginate's numItems.
  it('pages with a whole limit when the caller sends NaN or a decimal', async () => {
    const t = makeConvexTest();
    const tenant = await seedTenant(t, 'limits');
    await t.run(async (ctx) => {
      for (const name of ['Cohort limits 2', 'Cohort limits 3']) {
        await ctx.db.insert('cohorts', {
          organizationId: tenant.organizationId,
          name,
          status: 'active',
          createdBy: tenant.ownerId,
          createdAt: 1,
          updatedAt: 1,
        });
      }
    });
    const coordinator = asUser(t, tenant.coordinatorId);

    const decimal = await coordinator.query(api.b2bMcp.listVisibleCohorts, { limit: 1.5 });
    expect(decimal.cohorts).toHaveLength(1);
    expect(decimal.nextCursor).not.toBeNull();

    const notANumber = await coordinator.query(api.b2bMcp.listVisibleCohorts, { limit: Number.NaN });
    expect(notANumber.cohorts).toHaveLength(3);
    expect(notANumber.nextCursor).toBeNull();

    const roster = await coordinator.mutation(api.b2bMcp.listStudentsForCohort, {
      cohortId: tenant.cohortId,
      limit: Number.NaN,
    });
    expect(roster.students).toHaveLength(1);
  });
});

describe('B2B MCP audit retention', () => {
  it('chains bounded cleanup batches until all rows older than 180 days are deleted', async () => {
    vi.useFakeTimers();
    try {
      const t = makeConvexTest();
      const oldAt = Date.now() - 181 * 24 * 60 * 60 * 1000;
      await t.run(async (ctx) => {
        for (let index = 0; index < 501; index++) {
          await ctx.db.insert('mcpAuditLog', {
            tool: 'list_cohort_students',
            role: 'b2b',
            argsSummary: '{}',
            isError: false,
            at: oldAt,
          });
        }
        await ctx.db.insert('mcpAuditLog', {
          tool: 'list_cohort_students',
          role: 'b2b',
          argsSummary: '{}',
          isError: false,
          at: Date.now(),
        });
      });

      await expect(t.mutation(internal.mcpAudit.cleanupOld, {})).resolves.toBe(500);
      await t.finishAllScheduledFunctions(() => vi.runAllTimers());

      const remaining = await t.run((ctx) => ctx.db.query('mcpAuditLog').collect());
      expect(remaining).toHaveLength(1);
      expect(remaining[0].at).toBeGreaterThan(oldAt);
    } finally {
      vi.useRealTimers();
    }
  });
});
