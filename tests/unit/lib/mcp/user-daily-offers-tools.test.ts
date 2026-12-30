// @vitest-environment node
/**
 * Daily offers over the user MCP: list today's offers and decide one by one.
 * Convex is mocked; the assertions are on which refs run with what args.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../convex/_generated/api', async () =>
  (await import('../../../helpers/mcp-tool-harness')).namedRefsApiModule(),
);

vi.mock('@/lib/oauth/server', () => ({
  callInternalAction: vi.fn(),
  callInternalQuery: vi.fn(),
  callInternalMutation: vi.fn(),
}));

const fakeClient = { query: vi.fn(), mutation: vi.fn(), action: vi.fn() };
vi.mock('server-only', () => ({}));
vi.mock('@/lib/pdf/renderer', () => ({ renderPdfToBuffer: vi.fn() }));

import { registerUserFeatureTools } from '@/lib/mcp/user/tools';
import { fakePrincipal } from '../../../helpers/mcp-tool-harness';

type ToolResult = { content: Array<{ text?: string }>; isError?: boolean };
type Handler = (input: Record<string, unknown>) => Promise<ToolResult>;
type Config = { annotations?: { readOnlyHint?: boolean } };

function collectTools() {
  const tools = new Map<string, { config: Config; handler: Handler }>();
  const stub = {
    registerTool: (name: string, config: Config, handler: Handler) => void tools.set(name, { config, handler }),
  } as never;
  registerUserFeatureTools(stub, fakePrincipal(fakeClient));
  return tools;
}
const parse = (r: ToolResult) => JSON.parse(r.content[0]!.text as string);

describe('daily offers MCP tools', () => {
  beforeEach(() => {
    fakeClient.query.mockReset();
    fakeClient.mutation.mockReset();
  });

  it('list_daily_offers is read-only and returns the day with each offer', async () => {
    const today = {
      enabled: true,
      day: '2026-10-21',
      hasTargetRoles: true,
      offers: [{ _id: 'pick_1', company: 'Cabify', title: 'Data Analyst', status: 'proposed' }],
    };
    fakeClient.query.mockResolvedValue(today);
    const { config, handler } = collectTools().get('list_daily_offers')!;

    const result = await handler({});

    expect(config.annotations?.readOnlyHint).toBe(true);
    expect(fakeClient.query).toHaveBeenCalledWith('dailyOffers:listToday', {});
    expect(parse(result)).toEqual(today);
  });

  it('list_daily_offers explains when the feature is not available', async () => {
    fakeClient.query.mockResolvedValue({ enabled: false });
    const result = await collectTools().get('list_daily_offers')!.handler({});
    expect(result.isError).toBe(true);
  });

  it('decide_daily_offer approves one offer and returns the tracker entry', async () => {
    fakeClient.mutation.mockResolvedValue({ jobApplicationId: 'job_9' });
    const result = await collectTools().get('decide_daily_offer')!.handler({ id: 'pick_1', decision: 'approve' });
    expect(fakeClient.mutation).toHaveBeenCalledWith('dailyOffers:decide', { pickId: 'pick_1', decision: 'approve' });
    expect(parse(result)).toMatchObject({ jobApplicationId: 'job_9' });
  });

  it('decide_daily_offer passes the discard reason and note', async () => {
    fakeClient.mutation.mockResolvedValue({ jobApplicationId: null });
    await collectTools().get('decide_daily_offer')!.handler({
      id: 'pick_2',
      decision: 'discard',
      reason: 'company',
      note: 'Bad reviews',
    });
    expect(fakeClient.mutation).toHaveBeenCalledWith('dailyOffers:decide', {
      pickId: 'pick_2',
      decision: 'discard',
      reason: 'company',
      note: 'Bad reviews',
    });
  });
});
