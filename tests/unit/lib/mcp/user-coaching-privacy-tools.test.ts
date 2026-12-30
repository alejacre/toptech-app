// @vitest-environment node
/**
 * Progress, feedback and privacy tools of the user MCP. Convex is mocked; the
 * assertions are on which refs run with what args, the gates the web applies,
 * and the annotations the in-app assistant enforces.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('../../../../convex/_generated/api', async () =>
  (await import('../../../helpers/mcp-tool-harness')).namedRefsApiModule(),
);

const callInternalMutation = vi.fn();
vi.mock('@/lib/oauth/server', () => ({
  callInternalAction: vi.fn(),
  callInternalQuery: vi.fn(),
  callInternalMutation: (...args: unknown[]) => callInternalMutation(...args),
}));

const checkUserRouteBudget = vi.fn();
vi.mock('@/lib/api/with-rate-limit', () => ({
  checkRateLimit: vi.fn(),
  checkUserRouteBudget: (...args: unknown[]) => checkUserRouteBudget(...args),
}));

const fakeClient = { query: vi.fn(), mutation: vi.fn(), action: vi.fn() };
vi.mock('@/lib/mcp/user/convex-client', () => ({ getConvexUserClient: () => fakeClient }));
vi.mock('@/lib/mcp/request-context', () => ({ getRequestContext: () => ({ role: 'user', userId: 'user_123' }) }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/pdf/renderer', () => ({ renderPdfToBuffer: vi.fn() }));

import { registerUserFeatureTools } from '@/lib/mcp/user/tools';

type ToolResult = {
  content: Array<{ type: string; text?: string; resource?: { uri: string; mimeType: string; blob: string } }>;
  isError?: boolean;
};
type Handler = (input: Record<string, unknown>) => Promise<ToolResult>;
type Config = {
  description: string;
  inputSchema?: z.ZodRawShape;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
};

function collectTools() {
  const tools = new Map<string, { config: Config; handler: Handler }>();
  const stub = {
    registerTool: (name: string, config: Config, handler: Handler) => void tools.set(name, { config, handler }),
  } as never;
  registerUserFeatureTools(stub);
  return tools;
}
const tool = (name: string) => {
  const found = collectTools().get(name);
  if (!found) throw new Error(`tool ${name} is not registered`);
  return found;
};
const parse = (r: ToolResult) => JSON.parse(r.content[0]!.text as string);
const schemaOf = (name: string) => z.object(tool(name).config.inputSchema ?? {});

const ORG = 'org_1';

beforeEach(() => {
  fakeClient.query.mockReset();
  fakeClient.mutation.mockReset();
  callInternalMutation.mockReset().mockResolvedValue('audit_1');
  checkUserRouteBudget.mockReset().mockResolvedValue(null);
  vi.stubEnv('CONVEX_DEPLOY_KEY', 'test-deploy-key');
  vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', 'bridge');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://toptech.test');
});
afterEach(() => vi.unstubAllEnvs());

describe('progress tools', () => {
  it('registers no coaching tool: coaching ended (24/11/2026)', () => {
    const names = [...collectTools().keys()];
    for (const name of ['get_my_coaching_sessions', 'request_coaching_session', 'get_my_laura_check_in']) {
      expect(names).not.toContain(name);
    }
  });

  it('list_my_badges and get_my_milestones are reads of the web queries', async () => {
    fakeClient.query.mockResolvedValueOnce([{ _id: 'a1', userId: 'user_123', badgeId: 'first_cv', unlockedAt: 5 }]);
    const badges = parse(await tool('list_my_badges').handler({}));
    expect(fakeClient.query).toHaveBeenLastCalledWith('achievements:getUserBadges', {});
    expect(badges).toEqual({ badges: [{ badgeId: 'first_cv', unlockedAt: 5 }] });

    fakeClient.query.mockResolvedValueOnce({ milestones: [] });
    await tool('get_my_milestones').handler({});
    expect(fakeClient.query).toHaveBeenLastCalledWith('milestones:getMyProgress', {});

    for (const name of ['list_my_badges', 'get_my_milestones']) {
      expect(tool(name).config.annotations?.readOnlyHint).toBe(true);
    }
  });

  it('update_my_milestone maps the milestone id to a template or a personal key', async () => {
    fakeClient.mutation.mockResolvedValue('um_1');
    const { handler } = tool('update_my_milestone');

    await handler({ id: 'template:tpl_9', status: 'in_progress' });
    expect(fakeClient.mutation).toHaveBeenLastCalledWith('milestones:updateMine', {
      templateId: 'tpl_9',
      status: 'in_progress',
    });

    await handler({ id: 'personal:cv_updated', status: 'completed' });
    expect(fakeClient.mutation).toHaveBeenLastCalledWith('milestones:updateMine', {
      key: 'cv_updated',
      status: 'completed',
    });
  });

  it('update_my_milestone rejects ids that are not a milestone of get_my_milestones', async () => {
    const result = await tool('update_my_milestone').handler({ id: 'personal:other', status: 'completed' });
    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
    expect(schemaOf('update_my_milestone').safeParse({ id: 'template:x', status: 'waived' }).success).toBe(false);
  });

  it('list_resources lists the public catalogue with the page that sends each file', async () => {
    fakeClient.query.mockResolvedValue([{ slug: 'cv-template', title: 'CV template', downloads: 3 }]);
    const { config, handler } = tool('list_resources');

    const body = parse(await handler({ locale: 'en' }));

    expect(config.annotations?.readOnlyHint).toBe(true);
    expect(fakeClient.query).toHaveBeenCalledWith('resourceFiles:list', {});
    expect(body.resources[0]).toMatchObject({
      slug: 'cv-template',
      url: 'https://toptech.test/en/resources/cv-template',
    });
  });
});

describe('submit_feedback', () => {
  it('goes through feedback.submit with the same bounds as /api/feedback', async () => {
    fakeClient.mutation.mockResolvedValue({ success: true, feedbackId: 'fb_1' });
    const { config, handler } = tool('submit_feedback');

    const result = await handler({ message: '  The salary radar was very useful  ', feature: 'salaryRadar' });

    expect(config.description).toMatch(/\bFree\b/);
    expect(fakeClient.mutation).toHaveBeenCalledWith('feedback:submit', {
      bridgeSecret: 'bridge',
      message: 'The salary radar was very useful',
      feature: 'salaryRadar',
      pageUrl: 'mcp',
    });
    expect(parse(result)).toEqual({ success: true, feedbackId: 'fb_1' });
    const schema = schemaOf('submit_feedback');
    expect(schema.safeParse({ message: 'too short' }).success).toBe(false);
    expect(schema.safeParse({ message: 'x'.repeat(2001) }).success).toBe(false);
    expect(checkUserRouteBudget).toHaveBeenCalledWith('user_123', '/api/feedback');
  });

  it('stops at the hourly budget of /api/feedback before sending anything', async () => {
    checkUserRouteBudget.mockResolvedValue(new Response(null, { status: 429 }));

    const result = await tool('submit_feedback').handler({ message: 'The salary radar was very useful' });

    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });
});

describe('export_my_data', () => {
  it('pages accountData.exportPage to the end and returns the export as an audited JSON file', async () => {
    fakeClient.query
      .mockResolvedValueOnce({
        table: 'cvRoasts',
        rows: [{ score: 7 }],
        files: [{ table: 'cvRoasts', storageId: 's1', contentType: 'application/pdf', url: 'https://files/s1' }],
        next: { tableIndex: 1, sourceIndex: 0, keyIndex: 0, cursor: null },
      })
      .mockResolvedValueOnce({ table: 'users', rows: [{ name: 'Ana' }], files: [], next: null });
    const { config, handler } = tool('export_my_data');

    const result = await handler({ locale: 'es' });

    expect(config.annotations?.readOnlyHint).not.toBe(true);
    expect(config.description).toMatch(/\bFree\b/);
    expect(fakeClient.query).toHaveBeenNthCalledWith(1, 'accountData:exportPage', {});
    expect(fakeClient.query).toHaveBeenNthCalledWith(2, 'accountData:exportPage', {
      position: { tableIndex: 1, sourceIndex: 0, keyIndex: 0, cursor: null },
    });
    expect(callInternalMutation).toHaveBeenCalledWith(
      'mcpAudit:record',
      expect.objectContaining({ tool: 'export_my_data' }),
    );
    const summary = parse(result);
    expect(summary).toMatchObject({ rows: { cvRoasts: 1, users: 1 }, files: 1 });
    expect(summary.zipUrl).toBe('https://toptech.test/es/profile/account');
    const file = result.content.find((part) => part.type === 'resource')!.resource!;
    expect(file.mimeType).toBe('application/json');
    const data = JSON.parse(Buffer.from(file.blob, 'base64').toString('utf8'));
    expect(data.tables).toEqual({ cvRoasts: [{ score: 7 }], users: [{ name: 'Ana' }] });
    // Stored files stay in the web ZIP: no storage link leaves through the export.
    expect(JSON.stringify(data)).not.toContain('https://files/s1');
    expect(data.files).toEqual([{ table: 'cvRoasts', storageId: 's1', contentType: 'application/pdf' }]);
    expect(checkUserRouteBudget).toHaveBeenCalledWith('user_123', '/api/account/export');
  });

  it('stops at the hourly budget of /api/account/export before reading any data', async () => {
    checkUserRouteBudget.mockResolvedValue(new Response(null, { status: 429 }));

    const result = await tool('export_my_data').handler({ locale: 'es' });

    expect(result.isError).toBe(true);
    expect(fakeClient.query).not.toHaveBeenCalled();
  });

  it('refuses without the audit trail', async () => {
    vi.stubEnv('CONVEX_DEPLOY_KEY', '');
    const result = await tool('export_my_data').handler({ locale: 'es' });
    expect(result.isError).toBe(true);
    expect(fakeClient.query).not.toHaveBeenCalled();
  });
});

describe('organization progress sharing', () => {
  it('get_my_organization_sharing reads the Profile state and, on request, the full privacy record', async () => {
    fakeClient.query.mockImplementation(async (ref: string) => {
      if (ref === 'organizationProgress:listMine') return [{ organization: { id: ORG }, canGrant: true }];
      if (ref === 'organizationProgress:getMyPrivacyExportMetadata') return { currentPolicyVersion: 'v1' };
      return { page: [{ at: 1 }], isDone: true, continueCursor: '' };
    });
    const { config, handler } = tool('get_my_organization_sharing');

    const plain = parse(await handler({}));
    expect(config.annotations?.readOnlyHint).toBe(true);
    expect(plain.organizations).toHaveLength(1);
    expect(plain.consents).toBeUndefined();

    const full = parse(await handler({ includeHistory: true }));
    expect(fakeClient.query).toHaveBeenCalledWith('organizationProgress:listMyConsentsPage', {
      paginationOpts: { cursor: null, numItems: 100 },
    });
    expect(full).toMatchObject({
      currentPolicyVersion: 'v1',
      consents: [{ at: 1 }],
      consentEvents: [{ at: 1 }],
      institutionalReadAudit: [{ at: 1 }],
    });
  });

  it('grant needs the explicit decision, is destructive, audited and gated like the Profile controls', async () => {
    const { config, handler } = tool('grant_organization_progress_sharing');
    expect(config.annotations?.destructiveHint).toBe(true);
    const schema = schemaOf('grant_organization_progress_sharing');
    expect(schema.safeParse({ organizationId: ORG, scopes: ['tool_activity'] }).success).toBe(false);
    expect(schema.safeParse({ organizationId: ORG, scopes: [], userConfirmed: true }).success).toBe(false);

    vi.stubEnv('NEXT_PUBLIC_ORGANIZATION_PROGRESS_ENABLED', 'false');
    const off = await handler({ organizationId: ORG, scopes: ['tool_activity'], userConfirmed: true });
    expect(off.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();

    vi.stubEnv('NEXT_PUBLIC_ORGANIZATION_PROGRESS_ENABLED', 'true');
    fakeClient.mutation.mockResolvedValue({ consentId: 'c1', changed: true, policyVersion: 'v1', scopes: [] });
    await handler({ organizationId: ORG, scopes: ['tool_activity', 'journey_progress'], userConfirmed: true });
    expect(fakeClient.mutation).toHaveBeenCalledWith('organizationProgress:grant', {
      organizationId: ORG,
      scopes: ['tool_activity', 'journey_progress'],
    });
    expect(callInternalMutation).toHaveBeenCalledWith(
      'mcpAudit:record',
      expect.objectContaining({ tool: 'grant_organization_progress_sharing' }),
    );
  });

  it('revoke targets one organization or all of them, never both, and stays available when grants are off', async () => {
    vi.stubEnv('NEXT_PUBLIC_ORGANIZATION_PROGRESS_ENABLED', 'false');
    const { config, handler } = tool('revoke_organization_progress_sharing');
    expect(config.annotations?.destructiveHint).toBe(true);
    expect(schemaOf('revoke_organization_progress_sharing').safeParse({ organizationId: ORG }).success).toBe(false);

    fakeClient.mutation.mockResolvedValue({ changed: true, revokedCount: 1 });
    await handler({ organizationId: ORG, userConfirmed: true });
    expect(fakeClient.mutation).toHaveBeenLastCalledWith('organizationProgress:revoke', { organizationId: ORG });

    await handler({ allOrganizations: true, userConfirmed: true });
    expect(fakeClient.mutation).toHaveBeenLastCalledWith('organizationProgress:revokeAll', {});

    fakeClient.mutation.mockClear();
    const both = await handler({ organizationId: ORG, allOrganizations: true, userConfirmed: true });
    const neither = await handler({ userConfirmed: true });
    expect(both.isError).toBe(true);
    expect(neither.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });
});

describe('get_account_links', () => {
  it('returns the web pages for deletion, checkout and billing without calling Convex', async () => {
    const { config, handler } = tool('get_account_links');

    const links = parse(await handler({ locale: 'fr' }));

    expect(config.annotations?.readOnlyHint).toBe(true);
    expect(links).toMatchObject({
      deleteAccount: 'https://toptech.test/fr/profile/account',
      checkout: 'https://toptech.test/fr/pricing',
      billingPortal: 'https://toptech.test/fr/profile/plan',
    });
    expect(links).not.toHaveProperty('coachingSessions');
    expect(fakeClient.query).not.toHaveBeenCalled();
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });
});
