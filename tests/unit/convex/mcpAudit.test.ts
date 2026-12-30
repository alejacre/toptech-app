// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

describe('mcpAudit', () => {
  it('record returns the row id so a failed operation can be flipped to isError', async () => {
    const t = makeConvexTest();

    const auditId = await t.mutation(internal.mcpAudit.record, {
      tool: 'users_set_admin',
      role: 'admin',
      argsSummary: '{"email":"synthetic"}',
      isError: false,
    });
    expect(auditId).toBeDefined();

    await t.mutation(internal.mcpAudit.markError, { auditId });
    const row = await t.run((ctx) => ctx.db.get(auditId));
    expect(row).toMatchObject({ tool: 'users_set_admin', isError: true });
  });
});
