// @vitest-environment node
/**
 * Results and invitations tools of the user MCP (src/lib/mcp/user/results-tools.ts):
 * the student's organization invitations, linking a finished result to an
 * application afterwards, and reading one saved result in full. Convex is
 * mocked; the assertions are on which refs run with what args, what the user
 * gets back, and the annotations the in-app assistant enforces.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

const fakeClient = { query: vi.fn(), mutation: vi.fn(), action: vi.fn() };
vi.mock('@/lib/mcp/user/convex-client', () => ({ getConvexUserClient: () => fakeClient }));
vi.mock('@/lib/mcp/request-context', () => ({ getRequestContext: () => ({ role: 'user', userId: 'user_123' }) }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/pdf/renderer', () => ({ renderPdfToBuffer: vi.fn() }));

import { registerUserFeatureTools } from '@/lib/mcp/user/tools';

type ToolResult = { content: Array<{ type: string; text?: string }>; isError?: boolean };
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

const DAY = 24 * 60 * 60 * 1000;

function invitation(overrides: { role?: string; status?: string; expiresAt?: number; orgStatus?: string } = {}) {
  return {
    membership: {
      _id: `mem_${overrides.role ?? 'student'}`,
      _creationTime: 1,
      organizationId: 'org_1',
      email: 'student@example.com',
      userId: 'user_123',
      role: overrides.role ?? 'student',
      status: overrides.status ?? 'invited',
      invitedBy: 'user_admin',
      invitedAt: Date.now() - DAY,
      expiresAt: overrides.expiresAt ?? Date.now() + 6 * DAY,
      invitationEmailStatus: 'sent',
    },
    organization: {
      _id: 'org_1',
      name: 'Escuela Ejemplo',
      slug: 'escuela',
      status: overrides.orgStatus ?? 'active',
      createdBy: 'user_admin',
    },
  };
}

beforeEach(() => {
  fakeClient.query.mockReset();
  fakeClient.mutation.mockReset();
  callInternalMutation.mockReset().mockResolvedValue('audit_1');
  vi.stubEnv('CONVEX_DEPLOY_KEY', 'test-deploy-key');
});

describe('organization invitations', () => {
  it('list_my_organization_invitations shows the student invitations of /job-search, without emails or internal ids', async () => {
    fakeClient.query.mockResolvedValue([invitation(), invitation({ role: 'coordinator' })]);
    const { config, handler } = tool('list_my_organization_invitations');

    const result = parse(await handler({}));

    expect(config.annotations?.readOnlyHint).toBe(true);
    expect(fakeClient.query).toHaveBeenCalledWith('organizationMemberships:listPendingInvitations', {});
    expect(result.invitations).toEqual([
      expect.objectContaining({ membershipId: 'mem_student', organization: 'Escuela Ejemplo', canAccept: true }),
    ]);
    expect(JSON.stringify(result)).not.toMatch(/student@example\.com|user_123|user_admin|invitationEmailStatus/);
    // What accepting means, as the web's data notice says it, before the user decides.
    expect(result.whatAcceptingShares).toEqual(expect.arrayContaining([expect.stringMatching(/coordinator/i)]));
  });

  it('marks an archived organization as not acceptable, like the disabled web button', async () => {
    fakeClient.query.mockResolvedValue([invitation({ orgStatus: 'archived' })]);

    const result = parse(await tool('list_my_organization_invitations').handler({}));

    expect(result.invitations[0]).toMatchObject({ archived: true, canAccept: false });
  });

  it('accept_organization_invitation is destructive, needs userConfirmed and calls the web mutation, audited', async () => {
    fakeClient.query.mockResolvedValue([invitation()]);
    fakeClient.mutation.mockResolvedValue({ success: true });
    const { config, handler } = tool('accept_organization_invitation');

    expect(config.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(schemaOf('accept_organization_invitation').safeParse({ membershipId: 'mem_student' }).success).toBe(false);
    const result = await handler({ membershipId: 'mem_student', userConfirmed: true });

    expect(result.isError).toBeUndefined();
    expect(fakeClient.mutation).toHaveBeenCalledWith('organizationMemberships:acceptInvitation', {
      membershipId: 'mem_student',
    });
    expect(callInternalMutation).toHaveBeenCalledWith(
      'mcpAudit:record',
      expect.objectContaining({ tool: 'accept_organization_invitation' }),
    );
    expect(parse(result)).toMatchObject({
      membershipId: 'mem_student',
      organization: 'Escuela Ejemplo',
      accepted: true,
    });
  });

  it('refuses an invitation that is not one of the caller’s pending student invitations', async () => {
    fakeClient.query.mockResolvedValue([invitation({ role: 'coordinator' })]);

    const result = await tool('accept_organization_invitation').handler({
      membershipId: 'mem_coordinator',
      userConfirmed: true,
    });

    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });
});

describe('link_result_to_job_application', () => {
  it('calls the "¿Es para <empresa>?" mutation with the feature, result and application', async () => {
    fakeClient.mutation.mockResolvedValue(null);
    const { config, handler } = tool('link_result_to_job_application');

    const result = await handler({ feature: 'mockInterview', resultId: 'mi_1', jobApplicationId: 'job_1' });

    expect(config.annotations?.readOnlyHint).not.toBe(true);
    expect(config.description).toMatch(/\bFree\b/);
    expect(fakeClient.mutation).toHaveBeenCalledWith('jobSearch:linkToolRun', {
      feature: 'mockInterview',
      resultId: 'mi_1',
      jobApplicationId: 'job_1',
    });
    expect(parse(result)).toEqual({
      feature: 'mockInterview',
      resultId: 'mi_1',
      jobApplicationId: 'job_1',
      linked: true,
    });
  });

  it('accepts only the four features the web prompt links', () => {
    const schema = schemaOf('link_result_to_job_application');
    for (const feature of ['cvRoast', 'salary', 'coverLetter', 'mockInterview']) {
      expect(schema.safeParse({ feature, resultId: 'r', jobApplicationId: 'j' }).success).toBe(true);
    }
    expect(schema.safeParse({ feature: 'linkedin', resultId: 'r', jobApplicationId: 'j' }).success).toBe(false);
  });

  it('passes the Convex ownership errors through', async () => {
    fakeClient.mutation.mockRejectedValue(new Error('Result not found'));

    const result = await tool('link_result_to_job_application').handler({
      feature: 'cvRoast',
      resultId: 'other_roast',
      jobApplicationId: 'job_1',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toMatch(/Result not found/);
  });
});

describe('saved result reads', () => {
  const READS = [
    { name: 'get_cv_roast', ref: 'cvRoasts:getById', extra: { cvFileId: 'storage_1', cvContent: 'CV' } },
    { name: 'get_salary_analysis', ref: 'salaryAnalyses:getById', extra: { formData: { role: 'Engineer' } } },
    { name: 'get_linkedin_review', ref: 'linkedinReviews:getById', extra: { profileData: { hasPhoto: true } } },
    { name: 'get_cover_letter', ref: 'coverLetters:getById', extra: { letter: 'Dear team' } },
  ];

  it.each(READS)('$name reads $ref, owner-scoped, without internal ids or the email', async ({ name, ref, extra }) => {
    fakeClient.query.mockResolvedValue({
      _id: 'row_1',
      _creationTime: 1,
      userId: 'user_123',
      email: 'student@example.com',
      aiJobId: 'job_ai',
      analysis: { score: 70 },
      createdAt: 2,
      ...extra,
    });
    const { config, handler } = tool(name);

    const result = parse(await handler({ id: 'row_1' }));

    expect(config.annotations?.readOnlyHint).toBe(true);
    expect(fakeClient.query).toHaveBeenCalledWith(ref, { id: 'row_1' });
    expect(result).toMatchObject({ id: 'row_1', createdAt: 2 });
    for (const hidden of ['_id', '_creationTime', 'userId', 'email', 'aiJobId', 'cvFileId']) {
      expect(result).not.toHaveProperty(hidden);
    }
  });

  it.each(READS)('$name reports another user’s or a missing result as not found', async ({ name }) => {
    fakeClient.query.mockResolvedValue(null);

    const result = await tool(name).handler({ id: 'row_x' });

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toMatch(/not found/i);
  });
});
