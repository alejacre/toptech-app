// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';

const client = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), action: vi.fn() }));
const getConvexUserClient = vi.hoisted(() => vi.fn(() => client));
vi.mock('@/lib/mcp/user/convex-client', () => ({ getConvexUserClient }));

import { registerUserFeatureTools } from '@/lib/mcp/user/tools';
import { executeUserTool, getUserToolRegistry, toolResultText } from '@/lib/mcp/user/tool-registry';

function mcpToolNames(): string[] {
  const names: string[] = [];
  registerUserFeatureTools({ registerTool: (name: string) => names.push(name) } as unknown as McpServer);
  return names.sort();
}

describe('user tool registry', () => {
  beforeEach(() => vi.clearAllMocks());

  it('holds exactly the tools /api/mcp registers for the user scope', () => {
    expect([...getUserToolRegistry().keys()].sort()).toEqual(mcpToolNames());
  });

  it('carries the MCP safety annotations the assistant classifies by', () => {
    const registry = getUserToolRegistry();
    expect(registry.get('get_resume_document')).toMatchObject({ readOnly: true, destructive: false });
    expect(registry.get('delete_resume_document')).toMatchObject({ readOnly: false, destructive: true });
    expect(registry.get('run_salary_analysis')).toMatchObject({ readOnly: false, destructive: false });
  });

  it('runs a tool as the given user with the MCP input defaults applied', async () => {
    client.mutation.mockResolvedValue('job_1');
    const result = await executeUserTool('user_42', 'add_job_application', { company: 'Acme', role: 'Engineer' });

    expect(result.isError).not.toBe(true);
    expect(getConvexUserClient).toHaveBeenCalledWith('user_42');
    expect(client.mutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ company: 'Acme', role: 'Engineer', status: 'saved' }),
    );
  });

  const jobFit = {
    company: 'Acme',
    role: 'Engineer',
    jobDescription: 'Build things',
    candidateProfile: 'Placeholder CV text long enough to pass the fifty character minimum.',
  };

  it.each([
    { tool: 'add_job_application', field: 'company', value: 'an empty', input: { company: '' } },
    // The tracker trims and refuses a blank company or role; run_job_fit applies
    // the same rule before the paid AI call.
    { tool: 'run_job_fit', field: 'company', value: 'a blank', input: { ...jobFit, company: '   ' } },
    { tool: 'run_job_fit', field: 'role', value: 'a blank', input: { ...jobFit, role: '\t \n' } },
    // Whitespace is not a posting or a CV: scoring it would still spend a jobFit use.
    { tool: 'run_job_fit', field: 'jobDescription', value: 'a blank', input: { ...jobFit, jobDescription: '  \n ' } },
    {
      tool: 'run_job_fit',
      field: 'candidateProfile',
      value: 'a blank',
      input: { ...jobFit, candidateProfile: ' '.repeat(60) },
    },
    // The other paid AI tools apply the same rule to their free text.
    {
      tool: 'run_salary_analysis',
      field: 'role',
      value: 'a blank',
      input: { role: '   ', yearsExperience: 5 },
    },
    {
      tool: 'run_linkedin_review',
      field: 'profileText',
      value: 'a blank',
      input: { profileText: ' '.repeat(60) },
    },
    {
      tool: 'run_cover_letter',
      field: 'company',
      value: 'a blank',
      input: { company: '  ', role: 'Engineer' },
    },
    {
      tool: 'run_cover_letter',
      field: 'role',
      value: 'a blank',
      input: { company: 'Acme', role: '\t \n' },
    },
    { tool: 'run_cv_roast', field: 'cvContent', value: 'a blank', input: { cvContent: ' \n ' } },
  ])('rejects $tool with $value $field before the tool runs', async ({ tool, field, input }) => {
    const result = await executeUserTool('user_42', tool, input);
    expect(result.isError).toBe(true);
    expect(toolResultText(result)).toMatch(/^Invalid input/);
    expect(toolResultText(result)).toContain(`→ at ${field}`);
    expect(client.query).not.toHaveBeenCalled();
    expect(client.mutation).not.toHaveBeenCalled();
    expect(client.action).not.toHaveBeenCalled();
  });
});
