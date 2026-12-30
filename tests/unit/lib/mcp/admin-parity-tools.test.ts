// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';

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
      getStudentProgressReport: 'admin:getStudentProgressReport',
      getUsersWithCredits: 'admin:getUsersWithCredits',
      searchUsersWithCredits: 'admin:searchUsersWithCredits',
      getUserBillingDiagnostics: 'admin:getUserBillingDiagnostics',
      setUserBlocked: 'admin:setUserBlocked',
      updateUserLimits: 'admin:updateUserLimits',
      adminProvisionSubscription: 'admin:adminProvisionSubscription',
      adminCancelWithRefund: 'admin:adminCancelWithRefund',
    },
    withdrawals: {
      adminListForUser: 'withdrawals:adminListForUser',
      adminReject: 'withdrawals:adminReject',
    },
    asrEval: { runAsrEval: 'asrEval:runAsrEval' },
    careerDiagnosticLeads: {
      list: 'careerDiagnosticLeads:list',
      update: 'careerDiagnosticLeads:update',
      deleteByEmail: 'careerDiagnosticLeads:deleteByEmail',
    },
    asrEvalQueries: { getEvalResults: 'asrEvalQueries:getEvalResults' },
    enterpriseLeads: {
      list: 'enterpriseLeads:list',
      updateStatus: 'enterpriseLeads:updateStatus',
      deleteLead: 'enterpriseLeads:deleteLead',
    },
    errorLogs: {
      list: 'errorLogs:list',
      updateStatus: 'errorLogs:updateStatus',
      remove: 'errorLogs:remove',
    },
    feedback: {
      list: 'feedback:list',
      updateStatus: 'feedback:updateStatus',
      remove: 'feedback:remove',
    },
    mcpAdmin: { findUser: 'mcpAdmin:findUser' },
    newsletter: {
      listSubscribers: 'newsletter:listSubscribers',
      bulkSubscribe: 'newsletter:bulkSubscribe',
    },
    newsletterEditions: {
      list: 'newsletterEditions:list',
      getById: 'newsletterEditions:getById',
      getNextEditionNumber: 'newsletterEditions:getNextEditionNumber',
      create: 'newsletterEditions:create',
      update: 'newsletterEditions:update',
      deleteEdition: 'newsletterEditions:deleteEdition',
      schedule: 'newsletterEditions:schedule',
      sendNow: 'newsletterEditions:sendNow',
      sendToAdmins: 'newsletterEditions:sendToAdmins',
      duplicateAsDraft: 'newsletterEditions:duplicateAsDraft',
    },
    resourceFiles: {
      listAdmin: 'resourceFiles:listAdmin',
      generateUploadUrl: 'resourceFiles:generateUploadUrl',
      createResource: 'resourceFiles:createResource',
      updateFile: 'resourceFiles:updateFile',
      deleteResource: 'resourceFiles:deleteResource',
      updateDownloads: 'resourceFiles:updateDownloads',
      toggleVisibility: 'resourceFiles:toggleVisibility',
    },
    settings: {
      getAll: 'settings:getAll',
      set: 'settings:set',
      setMultiple: 'settings:setMultiple',
      reset: 'settings:reset',
    },
    staff: {
      list: 'staff:list',
      create: 'staff:create',
      update: 'staff:update',
      remove: 'staff:remove',
      reorder: 'staff:reorder',
    },
    users: {
      getAdmins: 'users:getAdmins',
      setAdmin: 'users:setAdmin',
      setTester: 'users:setTester',
    },
    whitelist: { add: 'whitelist:add' },
  },
  internal: { mcpAudit: { record: 'mcpAudit:record', markError: 'mcpAudit:markError' } },
}));

const fakeClient = {
  query: vi.fn(),
  mutation: vi.fn(),
  action: vi.fn(),
};

vi.mock('@/lib/mcp/convex-client', () => ({
  getConvexAdminClient: () => fakeClient,
}));

const refundMocks = vi.hoisted(() => ({ cancelSubscriptionWithRefund: vi.fn() }));
vi.mock('@/lib/billing/cancel-with-refund', () => refundMocks);
vi.mock('@/lib/billing/stripe', () => ({ getStripeClient: () => ({}) }));

import { registerAdvancedTools } from '@/lib/mcp/tools/advanced';
import { registerAsrTools } from '@/lib/mcp/tools/asr';
import { registerContentTools } from '@/lib/mcp/tools/content';
import { registerErrorsTools } from '@/lib/mcp/tools/errors';
import { registerFeedbackTools } from '@/lib/mcp/tools/feedback';
import { registerLeadsTools } from '@/lib/mcp/tools/leads';
import { registerNewsletterTools } from '@/lib/mcp/tools/newsletter';
import { registerResourcesTools } from '@/lib/mcp/tools/resources';
import { registerStaffTools } from '@/lib/mcp/tools/staff';
import { registerUserTools } from '@/lib/mcp/tools/users';

type ToolResult = { content: { text: string }[]; isError?: boolean };
type Handler = (input: Record<string, never>) => Promise<ToolResult>;
type ToolConfig = { annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } };

function collectTools(...registers: Array<(server: McpServer) => void>) {
  const tools = new Map<string, { config: ToolConfig; handler: Handler }>();
  const server = {
    registerTool: (name: string, config: ToolConfig, handler: Handler) => tools.set(name, { config, handler }),
  } as unknown as McpServer;
  for (const register of registers) register(server);
  return tools;
}

function body(result: ToolResult): unknown {
  return JSON.parse(result.content[0].text);
}

beforeEach(() => {
  vi.stubEnv('CONVEX_DEPLOY_KEY', 'test-deploy-key');
  auditMocks.callInternalMutation.mockReset().mockResolvedValue('audit_row_1');
  auditMocks.getRequestContext.mockReset().mockReturnValue({ role: 'admin', userId: 'user_123' });
  fakeClient.query.mockReset();
  fakeClient.mutation.mockReset();
  fakeClient.action.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('newsletter admin parity tools', () => {
  it('registers the full edition and subscriber lifecycle', () => {
    const tools = collectTools(registerNewsletterTools);
    expect([...tools.keys()]).toEqual([
      'newsletter_list_subscribers',
      'newsletter_update_subscribers',
      'newsletter_list_editions',
      'newsletter_get_edition',
      'newsletter_get_next_edition_number',
      'newsletter_create_edition',
      'newsletter_preview_audience',
      'newsletter_update_edition',
      'newsletter_delete_edition',
      'newsletter_schedule',
      'newsletter_send_now',
      'newsletter_send_test',
      'newsletter_duplicate_draft',
    ]);
    expect(tools.get('newsletter_create_edition')?.config.annotations?.destructiveHint).toBe(true);
  });

  it('normalizes and deduplicates subscriber emails before the Convex mutation', async () => {
    fakeClient.mutation.mockResolvedValue({ success: 2, skipped: 0 });
    const result = await collectTools(registerNewsletterTools)
      .get('newsletter_update_subscribers')!
      .handler({
        emails: ['A@example.com', 'a@example.com', 'b@example.com'],
        action: 'subscribe',
      } as never);

    expect(result.isError).not.toBe(true);
    expect(fakeClient.mutation).toHaveBeenCalledWith('newsletter:bulkSubscribe', {
      emails: ['a@example.com', 'b@example.com'],
      action: 'subscribe',
    });
  });

  it('creates an edition through the canonical Convex mutation', async () => {
    fakeClient.mutation.mockResolvedValue({ id: 'edition_1', editionNumber: 8 });
    const args = {
      title: 'Career Drop',
      previewText: 'This week',
      tipOfTheWeek: { title: 'Tip', content: 'Content' },
      featuredResource: {
        title: 'Guide',
        description: 'Description',
        url: '/resources/guide',
        type: 'guide',
      },
      motivationalQuote: { quote: 'Keep going', author: 'TOPTECH' },
    };

    const result = await collectTools(registerNewsletterTools)
      .get('newsletter_create_edition')!
      .handler(args as never);

    expect(result.isError).not.toBe(true);
    expect(fakeClient.mutation).toHaveBeenCalledWith('newsletterEditions:create', args);
  });

  it('rejects an edition update with no changed fields', async () => {
    const result = await collectTools(registerNewsletterTools)
      .get('newsletter_update_edition')!
      .handler({ id: 'edition_1' } as never);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('at least one edition field');
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });
});

describe('resource admin parity tools', () => {
  it('uses the two-step Convex upload contract without fetching arbitrary URLs', async () => {
    fakeClient.mutation.mockResolvedValueOnce('https://upload.example.test').mockResolvedValueOnce('resource_1');
    const tools = collectTools(registerResourcesTools);

    expect(body(await tools.get('resources_get_upload_url')!.handler({}))).toEqual({
      uploadUrl: 'https://upload.example.test',
    });
    await tools.get('resources_create')!.handler({
      slug: 'cv-guide',
      title: 'CV guide',
      description: 'A guide',
      category: 'cv',
      storageId: 'storage_1',
      fileName: 'guide.pdf',
    } as never);

    expect(fakeClient.mutation).toHaveBeenNthCalledWith(1, 'resourceFiles:generateUploadUrl', {});
    expect(fakeClient.mutation).toHaveBeenNthCalledWith(2, 'resourceFiles:createResource', {
      slug: 'cv-guide',
      title: 'CV guide',
      description: 'A guide',
      category: 'cv',
      fileId: 'storage_1',
      fileName: 'guide.pdf',
    });
  });

  it('marks file replacement and deletion as destructive', () => {
    const tools = collectTools(registerResourcesTools);
    expect(tools.get('resources_replace_file')?.config.annotations?.destructiveHint).toBe(true);
    expect(tools.get('resources_delete')?.config.annotations?.destructiveHint).toBe(true);
  });
});

describe('remaining admin parity tools', () => {
  it('writes settings in bulk and resets individual overrides', async () => {
    fakeClient.mutation.mockResolvedValue(undefined);
    const tools = collectTools(registerContentTools);
    const settings = [{ key: 'hero.stat1.label', value: 'CVs analizados' }];

    await tools.get('settings_set_many')!.handler({ settings } as never);
    await tools.get('settings_reset')!.handler({ key: 'hero.stat1.label' } as never);

    expect(fakeClient.mutation).toHaveBeenNthCalledWith(1, 'settings:setMultiple', { settings });
    expect(fakeClient.mutation).toHaveBeenNthCalledWith(2, 'settings:reset', { key: 'hero.stat1.label' });
  });

  it('rejects ambiguous duplicate setting keys', async () => {
    const result = await collectTools(registerContentTools)
      .get('settings_set_many')!
      .handler({
        settings: [
          { key: 'hero.stat1.label', value: 'first' },
          { key: 'hero.stat1.label', value: 'second' },
        ],
      } as never);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('must be unique');
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('manages testimonials through the existing admin-gated Convex mutations', async () => {
    fakeClient.mutation.mockResolvedValue('staff_1');
    const tools = collectTools(registerStaffTools);

    await tools.get('staff_create')!.handler({
      quote: 'Useful product',
      name: 'Ada',
      role: 'Engineer',
      isActive: true,
    } as never);
    await tools.get('staff_update')!.handler({ id: 'staff_1', isActive: false } as never);

    expect(fakeClient.mutation).toHaveBeenNthCalledWith(1, 'staff:create', {
      quote: 'Useful product',
      name: 'Ada',
      role: 'Engineer',
      isActive: true,
    });
    expect(fakeClient.mutation).toHaveBeenNthCalledWith(2, 'staff:update', {
      id: 'staff_1',
      isActive: false,
    });
  });

  it('rejects a testimonial update with no changed fields', async () => {
    const result = await collectTools(registerStaffTools)
      .get('staff_update')!
      .handler({ id: 'staff_1' } as never);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('at least one testimonial field');
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('runs ASR evaluation as an audited external side effect', async () => {
    fakeClient.action.mockResolvedValue({ evaluated: 2, failed: 0, meanWer: 0.1, meanLatencyMs: 800 });
    const tool = collectTools(registerAsrTools).get('asr_eval_run')!;

    const result = await tool.handler({});

    expect(tool.config.annotations?.destructiveHint).toBe(true);
    expect(fakeClient.action).toHaveBeenCalledWith('asrEval:runAsrEval', {});
    expect(body(result)).toMatchObject({ evaluated: 2, failed: 0 });
  });

  it('covers report deletion and exposes no CV file access', async () => {
    fakeClient.mutation.mockResolvedValue({ success: true });
    const tools = collectTools(registerErrorsTools, registerFeedbackTools);

    await tools.get('errors_delete')!.handler({ errorId: 'error_1' } as never);
    await tools.get('feedback_delete')!.handler({ feedbackId: 'feedback_1' } as never);

    expect(tools.has('errors_get_cv_file_url')).toBe(false);
    expect(fakeClient.mutation).toHaveBeenCalledWith('errorLogs:remove', { errorId: 'error_1' });
    expect(fakeClient.mutation).toHaveBeenCalledWith('feedback:remove', { feedbackId: 'feedback_1' });
  });

  it('returns bounded user progress as JSON and CSV', async () => {
    fakeClient.action.mockResolvedValue({
      requestedCount: 1,
      foundCount: 0,
      missingCount: 1,
      maxUsers: 25,
      readBudget: { activityDocumentsPerSource: 9, maxDocuments: 1626 },
      rows: [],
    });
    const result = await collectTools(registerUserTools)
      .get('users_progress_report')!
      .handler({
        userIds: ['user_1'],
        format: 'both',
      } as never);
    const parsed = body(result) as { report: { requestedCount: number }; csv: string };

    expect(fakeClient.action).toHaveBeenCalledWith('admin:getStudentProgressReport', {
      userIds: ['user_1'],
    });
    expect(parsed.report.requestedCount).toBe(1);
    expect(parsed.csv).toContain('"Email"');
  });

  it('users_search finds users by email prefix through the admin search query', async () => {
    const users = [{ id: 'u1', email: 'ana@example.com' }];
    fakeClient.query.mockResolvedValueOnce({ users, hasMore: true });

    const result = await collectTools(registerUserTools)
      .get('users_search')!
      .handler({ search: 'ana' } as never);

    expect(fakeClient.query).toHaveBeenCalledWith('admin:searchUsersWithCredits', { search: 'ana' });
    expect(body(result)).toEqual({ count: 1, hasMore: true, users });
  });

  describe('users_list paging', () => {
    const row = (n: number) => ({ id: `u${n}`, email: n % 2 ? `odd${n}@example.com` : `even${n}@example.com` });
    const rows = (from: number, count: number) => Array.from({ length: count }, (_, i) => row(from + i));
    const run = (input: Record<string, unknown>) =>
      collectTools(registerUserTools)
        .get('users_list')!
        .handler(input as never);

    it('scans page after page from the given cursor and matches the search in every scanned user', async () => {
      fakeClient.query
        .mockResolvedValueOnce({ page: rows(0, 50), isDone: false, continueCursor: 'c1' })
        .mockResolvedValueOnce({ page: rows(50, 20), isDone: true, continueCursor: 'c2' });

      const parsed = body(await run({ search: 'ODD', limit: 10, cursor: 'c0' })) as Record<string, unknown>;

      expect(fakeClient.query.mock.calls.map(([, args]) => args)).toEqual([
        { paginationOpts: { numItems: 50, cursor: 'c0' } },
        { paginationOpts: { numItems: 50, cursor: 'c1' } },
      ]);
      expect(parsed).toMatchObject({
        count: 10,
        totalMatched: 35,
        truncated: true,
        scannedUsers: 70,
        nextCursor: null,
      });
    });

    it('without a search asks only for the users that fill the limit and hands back the cursor', async () => {
      fakeClient.query.mockResolvedValueOnce({ page: rows(0, 30), isDone: false, continueCursor: 'c1' });

      const parsed = body(await run({ limit: 30 })) as { users: unknown[]; nextCursor: string | null };

      expect(fakeClient.query).toHaveBeenCalledTimes(1);
      expect(fakeClient.query).toHaveBeenCalledWith('admin:getUsersWithCredits', {
        paginationOpts: { numItems: 30, cursor: null },
      });
      expect(parsed.users).toHaveLength(30);
      expect(parsed.nextCursor).toBe('c1');
    });

    const endless = () =>
      fakeClient.query.mockImplementation(
        async (_name: string, { paginationOpts }: { paginationOpts: { cursor: string | null; numItems: number } }) => {
          const index = paginationOpts.cursor === null ? 0 : Number(paginationOpts.cursor);
          return {
            page: rows(index * 50, paginationOpts.numItems),
            isDone: false,
            continueCursor: String(index + 1),
          };
        },
      );

    // Each page is a sequential Convex query; the MCP route has 60 s in all.
    it('stops a search at its smaller scan budget and returns where to continue', async () => {
      endless();

      const parsed = body(await run({ search: 'nobody' })) as Record<string, unknown>;

      expect(fakeClient.query).toHaveBeenCalledTimes(10);
      expect(parsed).toMatchObject({ count: 0, scannedUsers: 500, truncated: true, nextCursor: '10' });
    });

    it('lists at most 1000 users in one call without a search', async () => {
      endless();

      const parsed = body(await run({ limit: 1000 })) as { count: number; scannedUsers: number };

      expect(fakeClient.query).toHaveBeenCalledTimes(20);
      expect(parsed).toMatchObject({ count: 1000, scannedUsers: 1000 });
    });

    it('points prefix lookups to users_search', () => {
      const tool = collectTools(registerUserTools).get('users_list') as unknown as {
        config: { description: string };
      };

      expect(tool.config.description).toContain('users_search');
    });
  });

  it('overrides the limit of every feature, Job Fit and Self Mapping included', async () => {
    fakeClient.mutation.mockResolvedValue({ success: true });
    const tool = collectTools(registerUserTools).get('users_update_limits')! as unknown as {
      config: { inputSchema: Record<string, unknown> };
      handler: Handler;
    };

    expect(Object.keys(tool.config.inputSchema)).toEqual(
      expect.arrayContaining(['userId', 'jobFitLimit', 'selfMappingLimit', 'cvRoastLimit']),
    );
    await tool.handler({ userId: 'user_1', jobFitLimit: 4, selfMappingLimit: null } as never);

    expect(fakeClient.mutation).toHaveBeenCalledWith('admin:updateUserLimits', {
      userId: 'user_1',
      jobFitLimit: 4,
      selfMappingLimit: null,
    });
  });
});

describe('career diagnostic lead admin parity tools', () => {
  it('lists leads with the marketing opt-in filter passed through to Convex', async () => {
    fakeClient.query.mockResolvedValue({
      leads: [{ email: 'ana@example.com', marketingOptIn: true }],
      counts: { all: 1, hot: 0, warm: 0, cold: 1 },
      total: 1,
    });
    const tool = collectTools(registerLeadsTools).get('diagnostic_leads_list')!;

    const result = await tool.handler({ marketingOptIn: true } as never);

    expect(tool.config.annotations?.readOnlyHint).toBe(true);
    expect(fakeClient.query).toHaveBeenCalledWith('careerDiagnosticLeads:list', {
      segment: undefined,
      classification: undefined,
      source: undefined,
      formVersion: undefined,
      marketingOptIn: true,
    });
    expect(body(result)).toEqual([{ email: 'ana@example.com', marketingOptIn: true }]);
  });

  it('updates status and notes through the admin-gated Convex mutation as a destructive write', async () => {
    fakeClient.mutation.mockResolvedValue(null);
    const tool = collectTools(registerLeadsTools).get('diagnostic_leads_update')!;

    const result = await tool.handler({ id: 'lead_1', status: 'won', adminNotes: 'cerrado' } as never);

    expect(tool.config.annotations?.destructiveHint).toBe(true);
    expect(fakeClient.mutation).toHaveBeenCalledWith('careerDiagnosticLeads:update', {
      id: 'lead_1',
      status: 'won',
      adminNotes: 'cerrado',
    });
    expect(body(result)).toEqual({ success: true, id: 'lead_1', fields: ['status', 'adminNotes'] });
    expect(JSON.stringify(auditMocks.callInternalMutation.mock.calls)).not.toContain('cerrado');
  });

  it('rejects an update with neither status nor notes', async () => {
    const result = await collectTools(registerLeadsTools)
      .get('diagnostic_leads_update')!
      .handler({ id: 'lead_1' } as never);

    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('erases every submission for an email and keeps the address out of the audit row', async () => {
    fakeClient.mutation.mockResolvedValue(3);
    const tool = collectTools(registerLeadsTools).get('diagnostic_leads_delete')!;

    const result = await tool.handler({ email: 'ana@example.com' } as never);

    expect(tool.config.annotations?.destructiveHint).toBe(true);
    expect(fakeClient.mutation).toHaveBeenCalledWith('careerDiagnosticLeads:deleteByEmail', {
      email: 'ana@example.com',
    });
    expect(body(result)).toEqual({ success: true, deleted: 3 });
    expect(JSON.stringify(auditMocks.callInternalMutation.mock.calls)).not.toContain('ana@example.com');
  });
});

describe('withdrawal admin parity tools', () => {
  it("reads a user's withdrawals and refund quotes as an audited read", async () => {
    const data = { requests: [{ _id: 'wr_1', status: 'received' }], quotes: [] };
    fakeClient.query.mockResolvedValue(data);
    const tool = collectTools(registerUserTools).get('withdrawals_list_for_user')!;

    const result = await tool.handler({ userId: 'user_1' } as never);

    expect(tool.config.annotations?.readOnlyHint).toBe(true);
    expect(fakeClient.query).toHaveBeenCalledWith('withdrawals:adminListForUser', { userId: 'user_1' });
    expect(body(result)).toEqual(data);
    expect(auditMocks.callInternalMutation).toHaveBeenCalledWith(
      'mcpAudit:record',
      expect.objectContaining({ tool: 'withdrawals_list_for_user' }),
    );
  });

  it('rejects a request with its note and keeps the note out of the audit row', async () => {
    fakeClient.mutation.mockResolvedValue({ success: true });
    const tool = collectTools(registerUserTools).get('withdrawals_reject')!;

    const result = await tool.handler({ requestId: 'wr_1', note: 'Duplicate of the email notice' } as never);

    expect(tool.config.annotations?.destructiveHint).toBe(true);
    expect(fakeClient.mutation).toHaveBeenCalledWith('withdrawals:adminReject', {
      requestId: 'wr_1',
      note: 'Duplicate of the email notice',
    });
    expect(body(result)).toEqual({ success: true, requestId: 'wr_1', status: 'rejected' });
    expect(JSON.stringify(auditMocks.callInternalMutation.mock.calls)).not.toContain('Duplicate');
  });

  it('surfaces an already-resolved request as a tool error', async () => {
    fakeClient.mutation.mockRejectedValue(new Error('Withdrawal request is already refunded'));

    const result = await collectTools(registerUserTools)
      .get('withdrawals_reject')!
      .handler({ requestId: 'wr_1' } as never);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('already refunded');
    expect(fakeClient.mutation).toHaveBeenCalledWith('withdrawals:adminReject', { requestId: 'wr_1' });
  });
});

describe('PII read tools are audited', () => {
  // Every read whose result carries people's emails, names or contact details.
  // Each must write its mcpAuditLog row before reading, refuse the read when the
  // row cannot be written, and keep the lookup value itself out of the row.
  const LOOKUP = 'pii-lookup@example.com';
  const PII_READ_TOOLS: Array<{ name: string; input: Record<string, unknown> }> = [
    { name: 'users_find', input: { query: LOOKUP, limit: 5 } },
    { name: 'users_list', input: { search: LOOKUP } },
    { name: 'users_search', input: { search: LOOKUP } },
    { name: 'users_billing_diagnostics', input: { email: LOOKUP } },
    { name: 'newsletter_list_subscribers', input: {} },
    { name: 'leads_list', input: {} },
    { name: 'diagnostic_leads_list', input: {} },
    { name: 'errors_list', input: {} },
    { name: 'withdrawals_list_for_user', input: { userId: 'user_1' } },
  ];
  const allTools = () =>
    collectTools(
      registerAdvancedTools,
      registerUserTools,
      registerNewsletterTools,
      registerLeadsTools,
      registerErrorsTools,
    );

  it.each(PII_READ_TOOLS)('$name records the read without the lookup value', async ({ name, input }) => {
    const rows = [{ email: LOOKUP, name: 'Placeholder Person' }];
    // users_list reads the paginated admin query and users_search its search; the other tools return the rows.
    const pageShaped = {
      users_list: { page: rows, isDone: true, continueCursor: '' },
      users_search: { users: rows, hasMore: false },
    };
    fakeClient.query.mockResolvedValue(pageShaped[name as keyof typeof pageShaped] ?? rows);

    const result = await allTools()
      .get(name)!
      .handler(input as never);

    expect(result.isError).not.toBe(true);
    expect(fakeClient.query).toHaveBeenCalledTimes(1);
    expect(auditMocks.callInternalMutation).toHaveBeenCalledWith(
      'mcpAudit:record',
      expect.objectContaining({ tool: name, role: 'admin', isError: false }),
    );
    expect(auditMocks.callInternalMutation.mock.invocationCallOrder[0]).toBeLessThan(
      fakeClient.query.mock.invocationCallOrder[0],
    );
    expect(JSON.stringify(auditMocks.callInternalMutation.mock.calls)).not.toContain(LOOKUP);
  });

  it.each(PII_READ_TOOLS)('$name refuses the read when the audit row cannot be written', async ({ name, input }) => {
    auditMocks.callInternalMutation.mockRejectedValue(new Error('convex unavailable'));

    const result = await allTools()
      .get(name)!
      .handler(input as never);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('audited operation aborted');
    expect(fakeClient.query).not.toHaveBeenCalled();
  });

  it('leads_list still returns the enterprise leads query result as JSON', async () => {
    const leads = [{ _id: 'lead_1', name: 'Placeholder Person', email: 'lead@example.com', status: 'new' }];
    fakeClient.query.mockResolvedValue(leads);

    const result = await collectTools(registerLeadsTools).get('leads_list')!.handler({});

    expect(fakeClient.query).toHaveBeenCalledWith('enterpriseLeads:list', {});
    expect(body(result)).toEqual(leads);
  });
});

describe('billing_cancel_with_refund', () => {
  it('refunds a partial amount for an email withdrawal and passes the notice date on', async () => {
    refundMocks.cancelSubscriptionWithRefund.mockReset().mockResolvedValue({
      refundId: 're_1',
      refundAmountCents: 9_000,
      stripeSubscriptionCanceled: false,
    });
    const result = await collectTools(registerUserTools)
      .get('billing_cancel_with_refund')!
      .handler({
        subscriptionId: 'sub_row_1',
        amount_cents: 9_000,
        notice_at: '2026-11-05',
        note: 'Withdrawal by email',
      } as never);

    expect(result.isError).not.toBe(true);
    expect(refundMocks.cancelSubscriptionWithRefund).toHaveBeenCalledWith(fakeClient, {}, 'sub_row_1', {
      amountCents: 9_000,
      noticeAt: Date.UTC(2026, 10, 5, 22, 59, 59, 999),
      note: 'Withdrawal by email',
    });
    expect(body(result)).toMatchObject({ refundAmountCents: 9_000 });
  });

  it('refuses a notice date it cannot read', async () => {
    refundMocks.cancelSubscriptionWithRefund.mockReset();
    const result = await collectTools(registerUserTools)
      .get('billing_cancel_with_refund')!
      .handler({ subscriptionId: 'sub_row_1', notice_at: 'yesterday' } as never);

    expect(result.isError).toBe(true);
    expect(refundMocks.cancelSubscriptionWithRefund).not.toHaveBeenCalled();
  });
});
