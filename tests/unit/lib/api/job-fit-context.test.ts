// @vitest-environment node
/**
 * The Job Fit inputs for one tracked application, shared by the web route
 * (/api/job-fit) and the user MCP tool run_job_fit, so both score the same
 * posting with the same CV, profile and preferences.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ProfileSource } from '@/lib/api/profile-utils';

vi.mock('../../../../convex/_generated/api', async () =>
  (await import('../../../helpers/mcp-tool-harness')).namedRefsApiModule(),
);

import { loadJobFitForApplication } from '@/lib/api/job-fit-context';

const application = {
  _id: 'job_1',
  company: 'Acme',
  role: 'Data Engineer',
  jobDescription: 'Build pipelines with dbt and Airflow.',
  salaryMin: 40000,
  salaryMax: 50000,
  location: 'Madrid',
  workMode: 'hybrid',
};

function client(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    'jobApplications:getById': application,
    'onboarding:getMyProfile': { summary: 'Engineer.', structuredProfile: { keySkills: ['dbt'] } },
    'resumeDocuments:getMyRecent': [],
    'cvRoasts:getMyRecent': [{ id: 'roast_1' }],
    'cvRoasts:getById': { cvContent: 'Synthetic CV: five years of SQL.' },
    'selfMaps:getLatest': null,
    ...overrides,
  };
  return { query: vi.fn(async (ref: string) => values[ref] ?? null) } as unknown as ProfileSource['convex'];
}

/** The success branch, asserted without a conditional in the test body. */
function ok<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  expect(result.ok).toBe(true);
  return result as Extract<T, { ok: true }>;
}

describe('loadJobFitForApplication', () => {
  it('refuses an application the caller does not own (owner-scoped getById)', async () => {
    const convex = client({ 'jobApplications:getById': null });
    expect(await loadJobFitForApplication({ convex }, { jobApplicationId: 'job_x', locale: 'es' })).toEqual({
      ok: false,
      code: 'not_found',
    });
  });

  it('refuses an application without a job description', async () => {
    const convex = client({ 'jobApplications:getById': { ...application, jobDescription: '' } });
    const result = await loadJobFitForApplication({ convex }, { jobApplicationId: 'job_1', locale: 'es' });
    expect(result).toEqual({ ok: false, code: 'no_description' });
  });

  it('refuses when the user has no CV', async () => {
    const convex = client({ 'cvRoasts:getMyRecent': [] });
    const result = await loadJobFitForApplication({ convex }, { jobApplicationId: 'job_1', locale: 'es' });
    expect(result).toEqual({ ok: false, code: 'no_cv' });
  });

  it('builds the prompt from the application, its posting facts, the CV and the profile', async () => {
    const convex = client();
    const result = ok(await loadJobFitForApplication({ convex }, { jobApplicationId: 'job_1', locale: 'es' }));
    expect(result.job).toMatchObject({ _id: 'job_1', company: 'Acme' });
    expect(result.params.systemPrompt).toContain('dbt');
    expect(result.params.userMessage).toContain('five years of SQL');
    expect(result.params.userMessage).toContain('Madrid');
  });
});
