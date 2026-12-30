// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setupApiRouteMocks, resetApiRouteMocks, makeJsonRequest } from './helpers';
import { mockConvexMutation, mockConvexQuery } from './integration-helpers';

const { buildSelfMappingJobParams } = vi.hoisted(() => ({ buildSelfMappingJobParams: vi.fn() }));

vi.mock('@/lib/ai/features/self-mapping/params', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildSelfMappingJobParams,
}));

const PARAMS = {
  systemPrompt: 'test',
  userMessage: JSON.stringify([{ type: 'text', text: 'test' }]),
  toolDefinition: JSON.stringify({ name: 'submit_self_mapping', input_schema: {} }),
  toolChoiceType: 'tool',
  toolChoiceName: 'submit_self_mapping',
  maxTokens: 12000,
  temperature: 0.5,
};

const preferences = {
  wants: 'People and technology',
  avoid: 'Cold calling',
  workMode: 'hybrid',
  location: 'Madrid',
  targetSalary: 38000,
  currencyCode: 'EUR',
};

setupApiRouteMocks();

import { POST } from '@/app/api/self-mapping/route';
import { POST as REFINE } from '@/app/api/self-mapping/refine/route';

const withSavedCv = () => {
  mockConvexQuery('resumeDocuments:getMyRecent', [{ id: 'doc_1', jobApplicationId: null, parentDocumentId: null }]);
  mockConvexQuery('resumeDocuments:getById', {
    header: { name: 'Synthetic' },
    summary: 'Primary school teacher, 8 years',
    experiences: [],
    education: [],
    skills: ['Moodle'],
    languages: [],
    certifications: [],
    customSections: [],
  });
};

describe('POST /api/self-mapping', () => {
  beforeEach(() => {
    resetApiRouteMocks();
    buildSelfMappingJobParams.mockReset().mockReturnValue(PARAMS);
  });

  it('starts a map from the saved CV and the preferences, persisted by the job', async () => {
    let createArgs: Record<string, unknown> | undefined;
    withSavedCv();
    mockConvexMutation('aiJobs:create', async (args) => {
      createArgs = args as Record<string, unknown>;
      return 'job_1';
    });

    const response = await POST(makeJsonRequest('http://localhost/api/self-mapping', { preferences, locale: 'en' }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, jobId: 'job_1' });
    expect(createArgs).toMatchObject({
      type: 'selfMapping',
      persistContext: { feature: 'selfMapping', preferences, locale: 'en' },
    });
    expect(buildSelfMappingJobParams).toHaveBeenCalledWith(
      expect.objectContaining({ locale: 'en', preferences, discarded: [], cv: expect.stringContaining('teacher') }),
    );
  });

  it('refuses with no_cv, before creating a job, when the user has no CV', async () => {
    const create = vi.fn();
    mockConvexQuery('resumeDocuments:getMyRecent', []);
    mockConvexQuery('cvRoasts:getMyRecent', []);
    mockConvexMutation('aiJobs:create', create);

    const response = await POST(makeJsonRequest('http://localhost/api/self-mapping', { preferences }));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ success: false, code: 'no_cv' });
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a preference longer than the form allows', async () => {
    const response = await POST(
      makeJsonRequest('http://localhost/api/self-mapping', { preferences: { ...preferences, avoid: 'x'.repeat(501) } }),
    );
    expect(response.status).toBe(400);
  });
});

describe('POST /api/self-mapping/refine', () => {
  const map = {
    _id: 'map_1',
    preferences,
    locale: 'es',
    roles: [{ title: 'Customer Success Manager' }, { title: 'Community Manager' }],
    discarded: [{ title: 'Teacher', reason: 'Never again' }],
    refinementsLeft: 4,
  };

  beforeEach(() => {
    resetApiRouteMocks();
    buildSelfMappingJobParams.mockReset().mockReturnValue(PARAMS);
  });

  it('recomputes with every discard so far, and persists only the new ones on the map', async () => {
    let createArgs: Record<string, unknown> | undefined;
    withSavedCv();
    mockConvexQuery('selfMaps:getLatest', map);
    mockConvexMutation('aiJobs:create', async (args) => {
      createArgs = args as Record<string, unknown>;
      return 'job_2';
    });
    const discarded = [{ title: 'Community Manager', reason: 'Low pay' }];

    const response = await REFINE(
      makeJsonRequest('http://localhost/api/self-mapping/refine', { selfMapId: 'map_1', discarded, locale: 'es' }),
    );

    expect(response.status).toBe(200);
    expect(createArgs).toMatchObject({
      type: 'selfMappingRefine',
      persistContext: { feature: 'selfMappingRefine', selfMapId: 'map_1', discarded },
    });
    expect(buildSelfMappingJobParams).toHaveBeenCalledWith(
      expect.objectContaining({
        preferences,
        discarded: [...map.discarded, ...discarded],
        keep: ['Customer Success Manager'],
      }),
    );
  });

  it('requires a reason for every discard', async () => {
    const response = await REFINE(
      makeJsonRequest('http://localhost/api/self-mapping/refine', {
        selfMapId: 'map_1',
        discarded: [{ title: 'Community Manager', reason: '  ' }],
      }),
    );
    expect(response.status).toBe(400);
  });

  it('answers 404 when the map is not the caller’s latest', async () => {
    mockConvexQuery('selfMaps:getLatest', map);
    const response = await REFINE(
      makeJsonRequest('http://localhost/api/self-mapping/refine', {
        selfMapId: 'someone_else',
        discarded: [{ title: 'X', reason: 'No' }],
      }),
    );
    expect(response.status).toBe(404);
  });

  it('answers 429 with a code when the map has no recomputes left', async () => {
    mockConvexQuery('selfMaps:getLatest', { ...map, refinementsLeft: 0 });
    const response = await REFINE(
      makeJsonRequest('http://localhost/api/self-mapping/refine', {
        selfMapId: 'map_1',
        discarded: [{ title: 'X', reason: 'No' }],
      }),
    );
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ code: 'no_refinements_left' });
  });
});
