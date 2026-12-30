// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Audited tools pre-write their mcpAuditLog row and abort when it cannot be
// persisted, so these contract tests stub a working audit path.
const auditMocks = vi.hoisted(() => ({
  callInternalMutation: vi.fn(),
  getRequestContext: vi.fn(),
}));

vi.mock('@/lib/oauth/server', () => ({
  callInternalMutation: auditMocks.callInternalMutation,
}));

vi.mock('@/lib/mcp/request-context', () => ({
  getRequestContext: auditMocks.getRequestContext,
}));

vi.mock('../../../../convex/_generated/api', () => ({
  api: {
    admin: {
      listOrganizations: 'admin:listOrganizations',
      createOrganization: 'admin:createOrganization',
    },
  },
  internal: { mcpAudit: { record: 'mcpAudit:record', markError: 'mcpAudit:markError' } },
}));

const fakeClient = {
  query: vi.fn(),
  mutation: vi.fn(),
};

vi.mock('@/lib/mcp/convex-client', () => ({
  getConvexAdminClient: () => fakeClient,
}));

import { registerOrganizationTools } from '@/lib/mcp/tools/organizations';

type ToolResult = { content: { text: string }[]; isError?: boolean };
type Handler = (input: Record<string, unknown>) => Promise<ToolResult>;

function collectTools() {
  const tools = new Map<
    string,
    {
      config: { annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } };
      handler: Handler;
    }
  >();
  const server = {
    registerTool: (
      name: string,
      config: { annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } },
      handler: Handler,
    ) => tools.set(name, { config, handler }),
  } as never;
  registerOrganizationTools(server);
  return tools;
}

beforeEach(() => {
  vi.stubEnv('CONVEX_DEPLOY_KEY', 'test-deploy-key');
  auditMocks.callInternalMutation.mockReset().mockResolvedValue('audit_row_1');
  auditMocks.getRequestContext.mockReset().mockReturnValue({ role: 'admin', userId: 'user_123' });
  fakeClient.query.mockReset();
  fakeClient.mutation.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('admin organization MCP tools', () => {
  it('registers one read operation and one audited destructive operation', () => {
    const tools = collectTools();
    expect([...tools.keys()]).toEqual(['organizations_list', 'organizations_create']);
    expect(tools.get('organizations_list')?.config.annotations?.readOnlyHint).toBe(true);
    expect(tools.get('organizations_create')?.config.annotations?.destructiveHint).toBe(true);
  });

  it('filters bounded organization summaries after the admin Convex query', async () => {
    fakeClient.query.mockResolvedValue([
      {
        name: 'Central University',
        slug: 'central-university',
        owner: { email: 'owner@central.edu' },
      },
      {
        name: 'North Academy',
        slug: 'north-academy',
        owner: { email: 'admin@north.edu' },
      },
    ]);

    const result = await collectTools().get('organizations_list')!.handler({
      search: 'central',
      limit: 10,
    });

    expect(fakeClient.query).toHaveBeenCalledWith('admin:listOrganizations', { limit: 100 });
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      count: 1,
      totalMatched: 1,
      organizations: [{ slug: 'central-university' }],
    });
  });

  it('creates an organization only through the admin Convex mutation', async () => {
    fakeClient.mutation.mockResolvedValue({
      organizationId: 'organization_1',
      ownerUserId: 'user_1',
    });
    const args = {
      name: 'Central University',
      slug: 'central-university',
      ownerEmail: 'owner@central.edu',
    };

    const result = await collectTools().get('organizations_create')!.handler(args);

    expect(result.isError).not.toBe(true);
    expect(fakeClient.mutation).toHaveBeenCalledWith('admin:createOrganization', args);
  });
});
