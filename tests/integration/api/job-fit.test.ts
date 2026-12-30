// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setupApiRouteMocks, resetApiRouteMocks, makeJsonRequest } from './helpers';
import { mockConvexMutation, mockConvexQuery } from './integration-helpers';

const { buildJobFitJobParams } = vi.hoisted(() => ({ buildJobFitJobParams: vi.fn() }));

vi.mock('@/lib/ai/features/job-fit/params', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildJobFitJobParams,
}));

const PARAMS = {
  systemPrompt: 'test',
  userMessage: JSON.stringify([{ type: 'text', text: 'test' }]),
  toolDefinition: JSON.stringify({ name: 'evaluate_job_fit', input_schema: {} }),
  toolChoiceType: 'tool',
  toolChoiceName: 'evaluate_job_fit',
  maxTokens: 4096,
  temperature: 0.3,
};

setupApiRouteMocks();

import { POST } from '@/app/api/job-fit/route';

describe('POST /api/job-fit', () => {
  beforeEach(() => {
    resetApiRouteMocks();
    buildJobFitJobParams.mockReset().mockReturnValue(PARAMS);
    mockConvexQuery('jobApplications:getById', {
      _id: 'app_1',
      company: 'Acme',
      role: 'Engineer',
      jobDescription: 'Build data pipelines',
    });
  });

  const resumeDoc = (name: string) => ({
    header: { name },
    summary: `${name} summary`,
    experiences: [],
    education: [],
    skills: ['SQL'],
    languages: [],
    certifications: [],
    customSections: [],
  });

  it('hands completeJob the verified job application it persists the fit result on', async () => {
    let createArgs: Record<string, unknown> | undefined;
    mockConvexQuery('resumeDocuments:getMyRecent', [{ id: 'doc_1', jobApplicationId: null, parentDocumentId: null }]);
    mockConvexQuery('resumeDocuments:getById', resumeDoc('Base CV'));
    mockConvexMutation('aiJobs:create', async (args) => {
      createArgs = args as Record<string, unknown>;
      return 'fake_job_id_123';
    });

    const response = await POST(
      makeJsonRequest('http://localhost/api/job-fit', { jobApplicationId: 'app_1', locale: 'it' }),
    );

    expect(response.status).toBe(200);
    expect(createArgs?.persistContext).toEqual({ feature: 'jobFit', jobApplicationId: 'app_1' });
  });

  it('refuses with no_cv, before creating a job, when the user has no CV', async () => {
    const create = vi.fn();
    mockConvexQuery('resumeDocuments:getMyRecent', []);
    mockConvexQuery('cvRoasts:getMyRecent', []);
    mockConvexMutation('aiJobs:create', create);

    const response = await POST(
      makeJsonRequest('http://localhost/api/job-fit', { jobApplicationId: 'app_1', locale: 'en' }),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ success: false, code: 'no_cv' });
    expect(create).not.toHaveBeenCalled();
    expect(buildJobFitJobParams).not.toHaveBeenCalled();
  });

  it('prefers the Mi CV variant tailored to this application', async () => {
    mockConvexQuery('resumeDocuments:getMyRecent', [
      { id: 'doc_base', jobApplicationId: null, parentDocumentId: null },
      { id: 'doc_variant', jobApplicationId: 'app_1', parentDocumentId: 'doc_base' },
    ]);
    mockConvexQuery('resumeDocuments:getById', (args: unknown) =>
      resumeDoc((args as { id: string }).id === 'doc_variant' ? 'Tailored CV' : 'Base CV'),
    );
    mockConvexMutation('aiJobs:create', async () => 'fake_job_id_123');

    const response = await POST(
      makeJsonRequest('http://localhost/api/job-fit', { jobApplicationId: 'app_1', locale: 'es' }),
    );

    expect(response.status).toBe(200);
    expect(buildJobFitJobParams.mock.calls[0][0].candidateCv).toContain('Tailored CV');
  });

  it('falls back to the CV text of the latest CV Roast', async () => {
    mockConvexQuery('resumeDocuments:getMyRecent', []);
    mockConvexQuery('cvRoasts:getMyRecent', [{ id: 'roast_1' }]);
    mockConvexQuery('cvRoasts:getById', { cvContent: 'Roasted CV text' });
    mockConvexMutation('aiJobs:create', async () => 'fake_job_id_123');

    const response = await POST(
      makeJsonRequest('http://localhost/api/job-fit', { jobApplicationId: 'app_1', locale: 'es' }),
    );

    expect(response.status).toBe(200);
    expect(buildJobFitJobParams.mock.calls[0][0].candidateCv).toBe('Roasted CV text');
  });
});
