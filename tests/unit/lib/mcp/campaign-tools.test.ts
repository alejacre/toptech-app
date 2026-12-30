// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';

const auditMocks = vi.hoisted(() => ({ callInternalMutation: vi.fn(), getRequestContext: vi.fn() }));
vi.mock('@/lib/oauth/server', () => ({ callInternalMutation: auditMocks.callInternalMutation }));
vi.mock('@/lib/mcp/request-context', () => ({ getRequestContext: auditMocks.getRequestContext }));

vi.mock('../../../../convex/_generated/api', () => ({
  api: {
    newsletter: { listSubscribers: 'newsletter:listSubscribers', bulkSubscribe: 'newsletter:bulkSubscribe' },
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
      previewAudience: 'newsletterEditions:previewAudience',
    },
    newsletterCampaign: {
      createPlain: 'newsletterCampaign:createPlain',
      updatePlain: 'newsletterCampaign:updatePlain',
      previewEdition: 'newsletterCampaign:previewEdition',
      previewCampaignAudience: 'newsletterCampaign:previewCampaignAudience',
      sendTestTo: 'newsletterCampaign:sendTestTo',
      getEditionStats: 'newsletterCampaign:getEditionStats',
      getDiagnosticFollowUp: 'newsletterCampaign:getDiagnosticFollowUp',
      setDiagnosticFollowUp: 'newsletterCampaign:setDiagnosticFollowUp',
      liftSuppression: 'newsletterCampaign:liftSuppression',
      abandonArm: 'newsletterCampaign:abandonArm',
      markCampaignInactive: 'newsletterCampaign:markCampaignInactive',
      unmarkCampaignInactive: 'newsletterCampaign:unmarkCampaignInactive',
    },
  },
  internal: { mcpAudit: { record: 'mcpAudit:record', markError: 'mcpAudit:markError' } },
}));

const fakeClient = { query: vi.fn(), mutation: vi.fn(), action: vi.fn() };
vi.mock('@/lib/mcp/convex-client', () => ({ getConvexAdminClient: () => fakeClient }));

import { registerCampaignTools } from '@/lib/mcp/tools/campaign';
import { registerNewsletterTools, requireAdminForCampaign } from '@/lib/mcp/tools/newsletter';
import { parseInstant } from '@/lib/mcp/campaign-inputs';

type ToolResult = { content: { text: string }[]; isError?: boolean };
type Handler = (input: Record<string, unknown>) => Promise<ToolResult>;

function collectTools(...registers: Array<(server: McpServer) => void>) {
  const tools = new Map<string, Handler>();
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => tools.set(name, handler),
  } as unknown as McpServer;
  for (const register of registers) register(server);
  return tools;
}

/** The argsSummary written to the audit log for the last audited call. */
const lastAuditSummary = () => auditMocks.callInternalMutation.mock.calls.at(-1)?.[1]?.argsSummary as string;

beforeEach(() => {
  vi.stubEnv('CONVEX_DEPLOY_KEY', 'test-deploy-key');
  auditMocks.callInternalMutation.mockReset().mockResolvedValue('audit_row_1');
  auditMocks.getRequestContext.mockReset().mockReturnValue({ role: 'admin', userId: 'user_123' });
  fakeClient.query.mockReset().mockResolvedValue({ ok: true });
  fakeClient.mutation.mockReset().mockResolvedValue({ ok: true });
  fakeClient.action.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => vi.unstubAllEnvs());

describe('campaign MCP tools', () => {
  it('registers the campaign surface', () => {
    expect([...collectTools(registerCampaignTools).keys()]).toEqual([
      'newsletter_create_plain_edition',
      'newsletter_update_plain_edition',
      'newsletter_preview_edition',
      'newsletter_preview_campaign_audience',
      'newsletter_send_test_to',
      'newsletter_edition_stats',
      'newsletter_abandon_arm',
      'newsletter_lift_suppression',
      'newsletter_get_diagnostic_follow_up',
      'newsletter_set_diagnostic_follow_up',
      'newsletter_mark_campaign_inactive',
      'newsletter_unmark_campaign_inactive',
    ]);
  });

  it('passes the extra line, the thumbnail and the inactive filter through, auditing field names only', async () => {
    const args = {
      title: 'V2',
      subject: 'Asunto',
      body: 'Hola, {nombre}:\n\n[vídeo](https://youtu.be/x)',
      extraLine: { text: 'Línea privada del perfil', segments: ['D'], secondBrakes: ['english'] },
      image: { src: 'https://www.toptech.es/email/bf26/v2-d.png', href: 'https://youtu.be/x', alt: 'Vídeo' },
      audience: { segments: [], excludeCampaignInactive: true },
    };
    const tools = collectTools(registerCampaignTools);
    expect((await tools.get('newsletter_create_plain_edition')!(args)).isError).not.toBe(true);
    expect(fakeClient.mutation).toHaveBeenCalledWith('newsletterCampaign:createPlain', args);
    expect(lastAuditSummary()).toContain('extraLine');
    expect(lastAuditSummary()).not.toContain('Línea privada');
    await tools.get('newsletter_update_plain_edition')!({ id: 'ed_1', extraLine: null, image: null });
    expect(fakeClient.mutation).toHaveBeenLastCalledWith('newsletterCampaign:updatePlain', {
      id: 'ed_1',
      extraLine: null,
      image: null,
    });
    await tools.get('newsletter_preview_edition')!({ id: 'ed_1', segment: 'D', secondBrake: 'money' });
    expect(fakeClient.query).toHaveBeenLastCalledWith('newsletterCampaign:previewEdition', {
      id: 'ed_1',
      segment: 'D',
      secondBrake: 'money',
    });
    // A segment the diagnostic does not have is refused before Convex.
    expect((await tools.get('newsletter_preview_edition')!({ id: 'ed_1', segment: 'T' })).isError).toBe(true);
  });

  it('marks inactive subscribers through the admin action, dry run by default, counts only', async () => {
    const tools = collectTools(registerCampaignTools);
    await tools.get('newsletter_mark_campaign_inactive')!({ editionIds: ['ed_1', 'ed_2'] });
    expect(fakeClient.action).toHaveBeenLastCalledWith('newsletterCampaign:markCampaignInactive', {
      editionIds: ['ed_1', 'ed_2'],
      dryRun: true,
    });
    await tools.get('newsletter_mark_campaign_inactive')!({ editionIds: ['ed_1'], dryRun: false });
    expect(fakeClient.action).toHaveBeenLastCalledWith('newsletterCampaign:markCampaignInactive', {
      editionIds: ['ed_1'],
      dryRun: false,
    });
    await tools.get('newsletter_mark_campaign_inactive')!({
      editionIds: ['ed_1'],
      dryRun: false,
      openTrackingCheckedEditionIds: ['ed_1'],
    });
    expect(fakeClient.action).toHaveBeenLastCalledWith('newsletterCampaign:markCampaignInactive', {
      editionIds: ['ed_1'],
      dryRun: false,
      openTrackingCheckedEditionIds: ['ed_1'],
    });
    expect(lastAuditSummary()).toContain('"dryRun":false');
  });

  it('shows a ConvexError’s data (code, markedAt) in the tool error', async () => {
    const { ConvexError } = await import('convex/values');
    // As ConvexHttpClient builds it: the message is the server's (redacted) text, the data rides apart.
    const error = new ConvexError<string | { code: string; markedAt: number }>('[Request ID: r1] Server Error');
    error.data = { code: 'INACTIVE_PARTIAL', markedAt: 1_765_000_000_123 };
    fakeClient.action.mockRejectedValueOnce(error);
    const result = await collectTools(registerCampaignTools).get('newsletter_mark_campaign_inactive')!({
      editionIds: ['ed_1'],
      dryRun: false,
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"code":"INACTIVE_PARTIAL"');
    expect(result.content[0].text).toContain('"markedAt":1765000000123');
  });

  it('shows error data found by duck typing, not only a ConvexError instance', async () => {
    // A ConvexError from another copy of the convex package fails instanceof but has the same shape.
    const foreign = Object.assign(new Error('Server Error'), { data: { code: 'TRACKING_OFF', editionIds: ['ed_9'] } });
    fakeClient.action.mockRejectedValueOnce(foreign);
    const result = await collectTools(registerCampaignTools).get('newsletter_mark_campaign_inactive')!({
      editionIds: ['ed_9'],
      dryRun: false,
    });
    expect(result.content[0].text).toContain('"code":"TRACKING_OFF"');
    expect(result.content[0].text).toContain('"editionIds":["ed_9"]');
  });

  it('keeps a readable tool error when the error data cannot be serialized', async () => {
    // A BigInt (Convex int64) or a cycle makes JSON.stringify throw inside the catch.
    const odd = Object.assign(new Error('Server Error'), { data: { code: 'X', big: BigInt(1) } });
    fakeClient.action.mockRejectedValueOnce(odd);
    const result = await collectTools(registerCampaignTools).get('newsletter_mark_campaign_inactive')!({
      editionIds: ['ed_9'],
      dryRun: false,
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Server Error');
    expect(result.content[0].text).toContain('[error data not serializable]');
  });

  it('caps long error data, keeping a real refusal of 7 editions whole', async () => {
    const ids = Array.from({ length: 7 }, (_, i) => `m17${String(i).repeat(29)}`);
    const refusal = {
      code: 'OPEN_TRACKING_UNCHECKED',
      editionIds: ids,
      refusals: [
        { code: 'TRACKING_OFF', editionIds: ids.slice(0, 1) },
        { code: 'OPEN_TRACKING_UNCHECKED', editionIds: ids },
      ],
      message: 'x'.repeat(300),
    };
    fakeClient.action.mockRejectedValueOnce(Object.assign(new Error('Server Error'), { data: refusal }));
    const tools = collectTools(registerCampaignTools);
    const whole = await tools.get('newsletter_mark_campaign_inactive')!({ editionIds: ids, dryRun: false });
    expect(whole.content[0].text).toContain(JSON.stringify(refusal));
    fakeClient.action.mockRejectedValueOnce(
      Object.assign(new Error('Server Error'), { data: { code: 'X', blob: 'y'.repeat(5000) } }),
    );
    const capped = await tools.get('newsletter_mark_campaign_inactive')!({ editionIds: ids, dryRun: false });
    const suffix = capped.content[0].text.slice(capped.content[0].text.indexOf('{'));
    expect(suffix.length).toBe(2000);
    expect(suffix.endsWith('…')).toBe(true);
  });

  it('undoes a run by timestamp or subscriber ids, dry run by default, never logging ids', async () => {
    const tools = collectTools(registerCampaignTools);
    await tools.get('newsletter_unmark_campaign_inactive')!({ markedAt: 1_765_000_000_000 });
    expect(fakeClient.mutation).toHaveBeenLastCalledWith('newsletterCampaign:unmarkCampaignInactive', {
      markedAt: 1_765_000_000_000,
      dryRun: true,
    });
    await tools.get('newsletter_unmark_campaign_inactive')!({ subscriberIds: ['sub_secret_1'], dryRun: false });
    expect(fakeClient.mutation).toHaveBeenLastCalledWith('newsletterCampaign:unmarkCampaignInactive', {
      subscriberIds: ['sub_secret_1'],
      dryRun: false,
    });
    expect(lastAuditSummary()).not.toContain('sub_secret_1');
    await tools.get('newsletter_unmark_campaign_inactive')!({ emails: ['replied@example.com'], dryRun: false });
    expect(fakeClient.mutation).toHaveBeenLastCalledWith('newsletterCampaign:unmarkCampaignInactive', {
      emails: ['replied@example.com'],
      dryRun: false,
    });
    expect(lastAuditSummary()).toContain('"emails":1');
    expect(lastAuditSummary()).not.toContain('replied@');
    expect(
      (await tools.get('newsletter_unmark_campaign_inactive')!({ subscriberIds: ['s'], emails: ['a@example.com'] }))
        .isError,
    ).toBe(true);
    // Exactly one selector.
    expect((await tools.get('newsletter_unmark_campaign_inactive')!({})).isError).toBe(true);
    expect(
      (await tools.get('newsletter_unmark_campaign_inactive')!({ markedAt: 1, subscriberIds: ['s'] })).isError,
    ).toBe(true);
  });

  it('creates a plain edition and audits field names only, never the body', async () => {
    const args = {
      title: 'E01 a',
      subject: 'Hola, {nombre}',
      body: 'Texto privado de la campaña',
      audience: { segments: [], split: { key: 'e01', arm: 'a' } },
    };
    const result = await collectTools(registerCampaignTools).get('newsletter_create_plain_edition')!(args);
    expect(result.isError).not.toBe(true);
    expect(fakeClient.mutation).toHaveBeenCalledWith('newsletterCampaign:createPlain', args);
    expect(lastAuditSummary()).toContain('subject');
    expect(lastAuditSummary()).not.toContain('Texto privado');
  });

  it('test-sends to one address without writing the address to the audit log', async () => {
    await collectTools(registerCampaignTools).get('newsletter_send_test_to')!({
      id: 'ed_1',
      email: 'laura@example.com',
    });
    expect(fakeClient.mutation).toHaveBeenCalledWith('newsletterCampaign:sendTestTo', {
      id: 'ed_1',
      email: 'laura@example.com',
    });
    expect(lastAuditSummary()).not.toContain('laura@');
  });

  it('switches the follow-up with an absolute deadline', async () => {
    await collectTools(registerCampaignTools).get('newsletter_set_diagnostic_follow_up')!({
      enabled: true,
      editionId: 'ed_3',
      sendBeforeAt: '2026-12-06T23:59:00+01:00',
    });
    expect(fakeClient.mutation).toHaveBeenCalledWith('newsletterCampaign:setDiagnosticFollowUp', {
      enabled: true,
      editionId: 'ed_3',
      sendBefore: Date.UTC(2026, 11, 6, 22, 59),
    });
  });

  it('rejects an update with no fields and an audience preview with no target', async () => {
    const tools = collectTools(registerCampaignTools);
    expect((await tools.get('newsletter_update_plain_edition')!({ id: 'ed_1' })).isError).toBe(true);
    expect((await tools.get('newsletter_preview_campaign_audience')!({})).isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
    expect(fakeClient.action).not.toHaveBeenCalled();
  });
});

describe('absolute scheduling instants', () => {
  it('parses ISO-8601 with an explicit offset and refuses a local time', () => {
    // 9:00 in Madrid on Sun 29/11/2026 (CET, UTC+1) is 08:00 UTC.
    expect(parseInstant('2026-11-29T09:00:00+01:00')).toBe(Date.UTC(2026, 10, 29, 8, 0));
    expect(parseInstant('2026-11-29T08:00:00Z')).toBe(Date.UTC(2026, 10, 29, 8, 0));
    expect(() => parseInstant('2026-11-29T09:00:00')).toThrow(/offset/);
    expect(() => parseInstant('29/11/2026 9:00')).toThrow(/offset/);
  });

  it('newsletter_schedule accepts scheduledAt', async () => {
    await collectTools(registerNewsletterTools).get('newsletter_schedule')!({
      id: 'ed_1',
      scheduledAt: '2026-11-30T09:00:00+01:00',
    });
    expect(fakeClient.mutation).toHaveBeenCalledWith('newsletterEditions:schedule', {
      id: 'ed_1',
      scheduledFor: Date.UTC(2026, 10, 30, 8, 0),
    });
    const missing = await collectTools(registerNewsletterTools).get('newsletter_schedule')!({ id: 'ed_1' });
    expect(missing.isError).toBe(true);
  });

  it('a non-admin staff role may schedule or send a template edition, never a campaign (plain or A/B) one', async () => {
    auditMocks.getRequestContext.mockReturnValue({ role: 'marketing', userId: 'user_456' });
    const tools = collectTools(registerNewsletterTools);
    fakeClient.query.mockResolvedValueOnce({ kind: 'plain' });
    const plainSchedule = await tools.get('newsletter_schedule')!({
      id: 'ed_plain',
      scheduledAt: '2026-11-29T09:00:00+01:00',
    });
    expect(plainSchedule.isError).toBe(true);
    expect(plainSchedule.content[0].text).toMatch(/Only an admin/);
    fakeClient.query.mockResolvedValueOnce({ audience: { segments: [], split: { key: 'k', arm: 'a' } } });
    expect((await tools.get('newsletter_send_now')!({ id: 'ed_split' })).isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();

    fakeClient.query.mockResolvedValueOnce({ title: 'Career Drop' });
    expect((await tools.get('newsletter_send_now')!({ id: 'ed_template' })).isError).not.toBe(true);
    expect(fakeClient.mutation).toHaveBeenCalledWith('newsletterEditions:sendNow', { id: 'ed_template' });
  });

  it('without a request context the campaign check fails closed', async () => {
    auditMocks.getRequestContext.mockReturnValue(undefined);
    const tools = collectTools(registerNewsletterTools);
    // runDestructive aborts first without an audit context; the role check never lets it through either.
    fakeClient.query.mockResolvedValueOnce({ kind: 'plain' });
    const result = await tools.get('newsletter_send_now')!({ id: 'ed_plain' });
    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
    // The role check on its own: no context is not admin.
    fakeClient.query.mockResolvedValueOnce({ kind: 'plain' });
    await expect(requireAdminForCampaign('ed_plain' as never)).rejects.toThrow(/Only an admin/);
  });
});
