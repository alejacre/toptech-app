// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';

const mocks = vi.hoisted(() => ({
  callInternalMutation: vi.fn(),
  createGitHubIssue: vi.fn(),
  getRequestContext: vi.fn(),
}));

vi.mock('@/lib/oauth/server', () => ({
  callInternalMutation: mocks.callInternalMutation,
}));

vi.mock('@/lib/mcp/request-context', () => ({
  getRequestContext: mocks.getRequestContext,
}));

vi.mock('@/lib/mcp/github-client', () => ({
  GITHUB_ISSUES_REPOSITORY: 'your-org/toptech',
  createGitHubIssue: mocks.createGitHubIssue,
}));

vi.mock('../../../../convex/_generated/api', () => ({
  internal: { mcpAudit: { record: 'mcpAudit:record', markError: 'mcpAudit:markError' } },
}));

import { registerGitHubTools } from '@/lib/mcp/tools/github';

type ToolResult = { content: { text: string }[]; isError?: boolean };
type Handler = (input: { title: string; body?: string; labels?: string[] }) => Promise<ToolResult>;

function collectTool() {
  let collected:
    | {
        name: string;
        config: { annotations?: { destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean } };
        handler: Handler;
      }
    | undefined;
  const server = {
    registerTool: (name: string, config: never, handler: Handler) => {
      collected = { name, config, handler };
    },
  } as unknown as McpServer;
  registerGitHubTools(server);
  return collected!;
}

beforeEach(() => {
  vi.stubEnv('CONVEX_DEPLOY_KEY', 'test-deploy-key');
  mocks.callInternalMutation.mockReset().mockResolvedValue('audit_row_1');
  mocks.createGitHubIssue.mockReset().mockResolvedValue({
    number: 91,
    title: 'Improve MCP issue flow',
    state: 'open',
    url: 'https://github.com/your-org/toptech/issues/91',
  });
  mocks.getRequestContext.mockReset().mockReturnValue({ role: 'admin', userId: 'user_123' });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GitHub admin MCP tool', () => {
  it('registers issue creation as a non-idempotent external mutation', () => {
    const tool = collectTool();
    expect(tool.name).toBe('github_create_issue');
    expect(tool.config.annotations).toEqual({
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
  });

  it('creates a normalized issue for an admin', async () => {
    const result = await collectTool().handler({
      title: '  Improve MCP issue flow  ',
      body: 'Acceptance criteria',
      labels: ['admin', ' admin ', 'mcp'],
    });

    expect(result.isError).not.toBe(true);
    expect(mocks.createGitHubIssue).toHaveBeenCalledWith({
      title: 'Improve MCP issue flow',
      body: 'Acceptance criteria',
      labels: ['admin', 'mcp'],
    });
  });

  it('audits metadata without persisting issue content', async () => {
    await collectTool().handler({
      title: 'Sensitive issue title',
      body: 'Sensitive issue body',
      labels: ['security'],
    });

    expect(mocks.callInternalMutation).toHaveBeenCalledWith('mcpAudit:record', {
      tool: 'github_create_issue',
      role: 'admin',
      userId: 'user_123',
      argsSummary: JSON.stringify({
        repository: 'your-org/toptech',
        titleLength: 21,
        bodyLength: 20,
        labelCount: 1,
      }),
      isError: false,
    });
    const auditPayload = JSON.stringify(mocks.callInternalMutation.mock.calls);
    expect(auditPayload).not.toContain('Sensitive issue title');
    expect(auditPayload).not.toContain('Sensitive issue body');
  });

  it('denies a non-admin context even if registration scoping regresses', async () => {
    mocks.getRequestContext.mockReturnValue({ role: 'support', userId: 'user_456' });

    const result = await collectTool().handler({ title: 'Should not be created' });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Administrator access is required');
    expect(mocks.createGitHubIssue).not.toHaveBeenCalled();
  });
});
