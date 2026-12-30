// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildSituation, type AssistantState } from '@/lib/assistant/next-steps';

const NOW = Date.UTC(2026, 9, 5);
const DAY = 24 * 60 * 60 * 1000;
const noPrep = { cvRoast: false, coverLetter: false, salary: false, mockInterview: false, resume: false };

function job(overrides: Partial<AssistantState['jobs'][number]> = {}): AssistantState['jobs'][number] {
  return {
    id: 'job1',
    company: 'Acme',
    role: 'Engineer',
    status: 'saved',
    referral: false,
    hasJobDescription: true,
    updatedAt: NOW,
    prep: noPrep,
    ...overrides,
  } as AssistantState['jobs'][number];
}

function state(jobs: AssistantState['jobs'], activity: Partial<AssistantState['activity']> = {}): AssistantState {
  return {
    hasProfile: true,
    jobs,
    activity: {
      cvRoasts: [],
      salaryAnalyses: [],
      linkedinReviews: [],
      mockInterviews: [],
      coverLetters: [],
      generatedResumes: [],
      resumeDocuments: [],
      jobApplications: [],
      ...activity,
    },
  } as AssistantState;
}

describe('buildSituation', () => {
  it.each([
    ['/resume-builder/doc1', 'resumeBuilder'],
    ['/cv-roast/roast1', 'cvRoast'],
    ['/mock-interview/session/s1', 'mockInterview'],
  ])('knows the tool of a saved result or session page (%s)', (pathname, tool) => {
    expect(buildSituation(state([]), { pathname }, NOW).here).toEqual({ kind: 'tool', tool });
  });

  it('on a candidatura, lists its missing prep and offers to mark it applied', () => {
    const s = buildSituation(
      state([job({ prep: { ...noPrep, cvRoast: true } })]),
      { pathname: '/roadmap', jobId: 'job1' },
      NOW,
    );

    expect(s.here).toMatchObject({ kind: 'job', company: 'Acme', status: 'saved' });
    expect(s.steps.map((step) => step.id)).toEqual(['resumeBuilder-job1', 'coverLetter-job1', 'applied-job1']);
    expect(s.steps[0].action).toEqual({ kind: 'open_page', href: '/resume-builder?jobId=job1' });
    expect(s.steps[2].action).toEqual({
      kind: 'run_tool',
      tool: 'update_job_application_status',
      input: { id: 'job1', status: 'applied' },
    });
  });

  it('puts interview practice first when an interview is close', () => {
    const s = buildSituation(
      state([job({ status: 'interviewing', interviewAt: NOW + 3 * DAY })]),
      { pathname: '/roadmap', jobId: 'job1' },
      NOW,
    );
    expect(s.steps[0]).toMatchObject({
      messageKey: 'practiceInterview',
      action: { href: '/mock-interview?jobId=job1' },
    });
    expect(s.steps.some((step) => step.messageKey === 'markApplied')).toBe(false);
  });

  it('on a tool page, follows the banner matrix once that tool is done for the job', () => {
    const s = buildSituation(
      state([job({ status: 'applied', prep: { ...noPrep, cvRoast: true, coverLetter: true } })]),
      { pathname: '/cover-letter', jobId: 'job1' },
      NOW,
    );
    expect(s.steps[0].id).toBe('mockInterview-job1');
  });

  it('without a job, recommends the next journey tool and counts saved jobs', () => {
    const s = buildSituation(
      state([job(), job({ id: 'job2' as AssistantState['jobs'][number]['id'], status: 'applied' })]),
      { pathname: '/salary' },
      NOW,
    );

    expect(s.here).toEqual({ kind: 'tool', tool: 'salary' });
    expect(s.steps.map((step) => step.messageKey)).toEqual(['useTool', 'reviewSaved']);
    expect(s.steps[0]).toMatchObject({ tool: 'cvRoast', action: { href: '/cv-roast' } });
    expect(s.steps[1].params).toEqual({ count: 1 });
  });
});

describe('Modo candidatura context', () => {
  it('reads the application id from the workspace path and accepts its links', async () => {
    const { applicationIdFromPath, isSafeAssistantHref } = await import('@/lib/assistant/shared');
    expect(applicationIdFromPath('/applications/abc123')).toBe('abc123');
    expect(applicationIdFromPath('/fr/applications/abc123')).toBe('abc123');
    expect(applicationIdFromPath('/applications')).toBeNull();
    expect(applicationIdFromPath('/applications/abc/extra')).toBeNull();
    expect(isSafeAssistantHref('/applications/abc123')).toBe(true);
    expect(isSafeAssistantHref('/applications/../admin')).toBe(false);
  });
});
