// @vitest-environment node
/**
 * Self Mapping over the user MCP: the same aiJobs the web routes create (one
 * `selfMapping` use for a map, free capped recomputes), the result handoff
 * through get_ai_job_result, and the target-role list. Convex is mocked; the
 * assertions are on which refs run with what args.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../convex/_generated/api', async () =>
  (await import('../../../helpers/mcp-tool-harness')).namedRefsApiModule(),
);

const oauthMocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));
vi.mock('@/lib/oauth/server', () => ({
  callInternalAction: vi.fn(),
  callInternalQuery: (ref: string, args: unknown) => oauthMocks.query(ref, args),
  callInternalMutation: (ref: string, args: unknown) => oauthMocks.mutation(ref, args),
}));

const fakeClient = { query: vi.fn(), mutation: vi.fn(), action: vi.fn() };
vi.mock('server-only', () => ({}));
vi.mock('@/lib/pdf/renderer', () => ({ renderPdfToBuffer: vi.fn() }));

import { registerUserFeatureTools } from '@/lib/mcp/user/tools';
import * as harness from '../../../helpers/mcp-tool-harness';

type ToolResult = { content: Array<{ text?: string }>; isError?: boolean };
type Handler = (input: Record<string, unknown>) => Promise<ToolResult>;

const collectTools = () =>
  harness.collectTools<Handler>((server) => registerUserFeatureTools(server, harness.fakePrincipal(fakeClient)));
const tool = (name: string) => collectTools().get(name)!;
const parse = (r: ToolResult) => JSON.parse(r.content[0]!.text as string);
const mutationArgs = (ref: string) => fakeClient.mutation.mock.calls.find((c) => c[0] === ref)?.[1];

const preferences = {
  wants: 'People and technology',
  avoid: 'Cold calling',
  workMode: 'hybrid',
  location: 'Madrid',
  targetSalary: 38000,
  currencyCode: 'EUR',
};

const map = {
  _id: 'map_1',
  preferences,
  locale: 'es',
  roles: [
    {
      title: 'Customer Success Manager',
      fit: 86,
      why: 'Follow-up of families',
      transferableSkills: [{ market: 'Account management', evidence: 'Followed up 40 families' }],
      atsKeywords: ['Customer Success'],
      salary: { min: 32000, max: 42000, currencyCode: 'EUR' },
      companies: [{ name: 'Factorial', why: 'Growing CS team' }],
      contactTitles: ['Head of Customer Success'],
    },
  ],
  discarded: [],
  refinementsLeft: 5,
  createdAt: 1,
  updatedAt: 1,
};

let hasCv = true;

beforeEach(() => {
  hasCv = true;
  fakeClient.query.mockReset();
  fakeClient.mutation.mockReset();
  oauthMocks.query.mockReset();
  oauthMocks.mutation.mockReset().mockResolvedValue(true);
  process.env.CONVEX_DEPLOY_KEY = 'deploy-key';
  fakeClient.query.mockImplementation(async (ref: string) => {
    if (ref === 'billing:getMyEntitlements') return { modelTier: 'haiku' };
    if (ref === 'onboarding:getMyProfile') return null;
    if (ref === 'resumeDocuments:getMyRecent') return hasCv ? [{ id: 'doc_1' }] : [];
    if (ref === 'resumeDocuments:getById')
      return {
        header: { name: 'S' },
        summary: 'Teacher 8 years',
        experiences: [],
        education: [],
        skills: [],
        languages: [],
        certifications: [],
        customSections: [],
      };
    if (ref === 'cvRoasts:getMyRecent') return [];
    if (ref === 'selfMaps:getLatest') return map;
    if (ref === 'selfMaps:listTargetRoles')
      return [{ _id: 'tr_1', title: 'Customer Success Manager', atsKeywords: [] }];
    return null;
  });
  fakeClient.mutation.mockImplementation(async (ref: string) => {
    if (ref === 'aiJobs:create') return 'job_1';
    if (ref === 'selfMaps:saveTargetRole') return 'tr_1';
    return null;
  });
});

describe('Self Mapping MCP tools', () => {
  it('exposes the map, the recompute and the target-role list', () => {
    const names = [...collectTools().keys()];
    for (const name of [
      'run_self_mapping',
      'refine_self_mapping',
      'get_my_self_mapping',
      'list_target_roles',
      'save_target_role',
      'remove_target_role',
      'add_self_mapping_contact',
    ]) {
      expect(names).toContain(name);
    }
  });

  it('refuses to map without a saved CV, before creating any job', async () => {
    hasCv = false;
    const result = await tool('run_self_mapping')({ ...preferences, locale: 'es' });
    expect(result.isError).toBe(true);
    expect(mutationArgs('aiJobs:create')).toBeUndefined();
  });

  it('enqueues the same selfMapping job the web route creates', async () => {
    const result = parse(await tool('run_self_mapping')({ ...preferences, locale: 'en' }));
    expect(result).toMatchObject({ jobId: 'job_1', status: 'pending', nextTool: 'get_ai_job_result' });
    expect(mutationArgs('aiJobs:create')).toMatchObject({
      type: 'selfMapping',
      persistContext: { feature: 'selfMapping', preferences, locale: 'en' },
    });
  });

  it('recomputes the latest map with the new discards', async () => {
    const discarded = [{ title: 'Customer Success Manager', reason: 'Too much sales' }];
    parse(await tool('refine_self_mapping')({ discarded, locale: 'es' }));
    expect(mutationArgs('aiJobs:create')).toMatchObject({
      type: 'selfMappingRefine',
      persistContext: { feature: 'selfMappingRefine', selfMapId: 'map_1', discarded },
      // The discarded role was the only one, so nothing stays.
      userMessage: expect.not.stringContaining('CURRENT_ROLES'),
    });
  });

  it('returns the map with people searches by job title, never people', async () => {
    const result = parse(await tool('get_my_self_mapping')({}));
    expect(result.roles[0].contacts).toEqual([
      {
        title: 'Head of Customer Success',
        company: 'Factorial',
        linkedInSearchUrl:
          'https://www.linkedin.com/search/results/people/?keywords=Head%20of%20Customer%20Success%20Factorial',
      },
    ]);
    expect(result.roles[0].salaryRadarUrl).toMatch(/\/es\/salary\?role=Customer%20Success%20Manager$/);
  });

  it('hands a completed map back from get_ai_job_result', async () => {
    oauthMocks.query.mockResolvedValue({
      status: 'completed',
      type: 'selfMapping',
      result: { roles: [] },
      modelUsed: 'gpt-5-mini',
      mcpContext: JSON.stringify({ version: 1, feature: 'selfMapping' }),
      resultId: 'map_1',
    });
    const result = parse(await collectTools().get('get_ai_job_result')!({ jobId: 'job_1' }));
    expect(result).toMatchObject({ status: 'completed', id: 'map_1', map: { _id: 'map_1' } });
  });

  it('saves a target role against the latest map', async () => {
    await tool('save_target_role')({ title: 'Customer Success Manager' });
    expect(mutationArgs('selfMaps:saveTargetRole')).toEqual({ title: 'Customer Success Manager', selfMapId: 'map_1' });
  });
});

describe('Self Mapping contact into the tracker over MCP', () => {
  it('saves the person the user named against the latest map', async () => {
    await tool('add_self_mapping_contact')({
      name: 'Ana Pérez',
      roleTitle: 'Customer Success Manager',
      company: 'Factorial',
      contactTitle: 'Head of Customer Success',
    });
    expect(mutationArgs('selfMaps:addContact')).toEqual({
      selfMapId: 'map_1',
      name: 'Ana Pérez',
      roleTitle: 'Customer Success Manager',
      company: 'Factorial',
      contactTitle: 'Head of Customer Success',
    });
  });
});
