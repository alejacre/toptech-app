// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { resolve } from 'path';

const mocks = vi.hoisted(() => ({
  callInternalMutation: vi.fn(),
  getRequestContext: vi.fn(),
}));

vi.mock('@/lib/oauth/server', () => ({
  callInternalMutation: mocks.callInternalMutation,
}));

vi.mock('@/lib/mcp/request-context', () => ({
  getRequestContext: mocks.getRequestContext,
}));

vi.mock('../../../../convex/_generated/api', () => ({
  internal: { mcpAudit: { record: 'mcpAudit:record', markError: 'mcpAudit:markError' } },
}));

import { ConvexError } from 'convex/values';
import { jsonResult, runAudited, runDestructive, runTool } from '@/lib/mcp/tool-helpers';

// Every staff tool module, read from disk so a new module is covered without
// editing this list.
const ADMIN_TOOL_DIR = resolve(process.cwd(), 'src/lib/mcp/tools');
const ADMIN_TOOL_MODULES = readdirSync(ADMIN_TOOL_DIR)
  .filter((file) => file.endsWith('.ts'))
  .map((file) => file.replace(/\.ts$/, ''))
  .sort();

beforeEach(() => {
  vi.stubEnv('CONVEX_DEPLOY_KEY', 'test-deploy-key');
  mocks.callInternalMutation.mockReset().mockResolvedValue('audit_row_1');
  mocks.getRequestContext.mockReset().mockReturnValue({ role: 'admin', userId: 'user_123' });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('runDestructive', () => {
  it('records the invocation before running and reports success', async () => {
    const result = await runDestructive('users_set_admin', { email: 'user@example.com' }, async () =>
      jsonResult({ success: true }),
    );

    expect(result.isError).not.toBe(true);
    expect(mocks.callInternalMutation).toHaveBeenCalledTimes(1);
    expect(mocks.callInternalMutation).toHaveBeenCalledWith('mcpAudit:record', {
      tool: 'users_set_admin',
      role: 'admin',
      userId: 'user_123',
      argsSummary: '{"email":"user@example.com"}',
      isError: false,
    });
  });

  it('writes the audit row before the operation and flips it on failure', async () => {
    const callOrder: string[] = [];
    mocks.callInternalMutation.mockImplementation(async (ref: string) => {
      callOrder.push(ref);
      return 'audit_row_1';
    });

    const result = await runDestructive('stripe_create_refund', { charge: 'ch_123' }, async () => {
      callOrder.push('operation');
      throw new Error('refund failed');
    });

    expect(result).toMatchObject({ isError: true });
    expect(result.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining('refund failed') });
    expect(callOrder).toEqual(['mcpAudit:record', 'operation', 'mcpAudit:markError']);
    expect(mocks.callInternalMutation).toHaveBeenCalledWith('mcpAudit:markError', { auditId: 'audit_row_1' });
  });

  it('records sensitive read calls without marking the tool as destructive', async () => {
    const result = await runAudited('users_progress_report', { userCount: 2 }, async () =>
      jsonResult({ foundCount: 2 }),
    );

    expect(result.isError).not.toBe(true);
    expect(mocks.callInternalMutation).toHaveBeenCalledWith(
      'mcpAudit:record',
      expect.objectContaining({
        tool: 'users_progress_report',
        argsSummary: '{"userCount":2}',
        isError: false,
      }),
    );
  });

  it('aborts the operation when the audit insert fails', async () => {
    mocks.callInternalMutation.mockRejectedValue(new Error('convex unavailable'));
    const operation = vi.fn(async () => jsonResult({ success: true }));

    const result = await runDestructive('users_set_admin', {}, operation);

    expect(result).toMatchObject({ isError: true });
    expect(result.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining('aborted') });
    expect(operation).not.toHaveBeenCalled();
  });

  it('aborts the operation when request context is unavailable', async () => {
    mocks.getRequestContext.mockReturnValue(undefined);
    const operation = vi.fn(async () => jsonResult({ success: true }));

    const result = await runDestructive('users_set_admin', {}, operation);

    expect(result).toMatchObject({ isError: true });
    expect(operation).not.toHaveBeenCalled();
    expect(mocks.callInternalMutation).not.toHaveBeenCalled();
  });

  it('aborts the operation when the deploy key is unavailable', async () => {
    vi.stubEnv('CONVEX_DEPLOY_KEY', '');
    const operation = vi.fn(async () => jsonResult({ success: true }));

    const result = await runDestructive('users_set_admin', {}, operation);

    expect(result).toMatchObject({ isError: true });
    expect(operation).not.toHaveBeenCalled();
    expect(mocks.callInternalMutation).not.toHaveBeenCalled();
  });
});

describe('admin MCP destructive tool registration', () => {
  function registrationsOf(moduleName: string) {
    const source = readFileSync(resolve(ADMIN_TOOL_DIR, `${moduleName}.ts`), 'utf8');
    return source
      .split('server.registerTool(')
      .slice(1)
      .map((body) => ({ body, toolName: body.match(/^\s*['"]([^'"]+)['"]/)?.[1] }));
  }

  it('reads every module of the tools folder', () => {
    expect(ADMIN_TOOL_MODULES).toEqual(expect.arrayContaining(['users', 'stripe', 'newsletter', 'campaign']));
  });

  it.each(ADMIN_TOOL_MODULES)('%s routes every destructive tool through runDestructive', (moduleName) => {
    for (const { body, toolName } of registrationsOf(moduleName)) {
      if (!body.includes('destructiveHint: true')) continue;

      expect(toolName, `Could not read tool name in ${moduleName}.ts`).toBeDefined();
      expect(body).toMatch(new RegExp(`runDestructive\\(\\s*['"]${toolName}['"]`));
    }
  });

  it.each(ADMIN_TOOL_MODULES)('%s audits every tool that is not read-only', (moduleName) => {
    for (const { body, toolName } of registrationsOf(moduleName)) {
      if (body.includes('readOnlyHint: true')) continue;

      expect(toolName, `Could not read tool name in ${moduleName}.ts`).toBeDefined();
      expect(body, `${toolName} in ${moduleName}.ts`).toMatch(
        new RegExp(`run(Destructive|Audited)\\(\\s*['"]${toolName}['"]`),
      );
    }
  });
});

describe('runTool AI refusals', () => {
  it('explains a Convex AI refusal code to the MCP client instead of echoing it bare', async () => {
    const result = await runTool(async () => {
      throw new ConvexError('AI_USAGE_CEILING');
    });

    expect(result).toEqual({
      isError: true,
      content: [
        {
          type: 'text',
          text: "Error: AI_USAGE_CEILING: You've reached the internal usage limit for this tool. Write to us if you need more.",
        },
      ],
    });
  });
});
