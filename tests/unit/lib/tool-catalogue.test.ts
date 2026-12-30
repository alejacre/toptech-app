// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isAiJobType } from '@/lib/constants/ai-job-types';
import {
  COMPLETABLE_TOOLS,
  JOB_PREP_TOOLS,
  NAV_CATEGORIES,
  PHASES,
  TOOLS,
  UI_TO_BILLING_KEY,
  getCompletedToolIds,
  getNextRecommendedTool,
  getTool,
  nextToolAfterResult,
  toolHrefForJob,
  toolOfPath,
  type History,
} from '@/lib/tool-catalogue';

function history(overrides: Partial<Record<keyof History, unknown[]>> = {}): History {
  return {
    cvRoasts: [],
    salaryAnalyses: [],
    linkedinReviews: [],
    mockInterviews: [],
    coverLetters: [],
    generatedResumes: [],
    resumeDocuments: [],
    jobApplications: [],
    selfMaps: [],
    ...overrides,
  } as History;
}

const activity = { id: 'activity', createdAt: 1 };

describe('journey recommendation', () => {
  it('prioritizes profile, CV, LinkedIn, and first application, then follows the phase order', () => {
    expect(getNextRecommendedTool(history(), false)?.id).toBe('selfMapping');
    expect(getNextRecommendedTool(history(), true)?.id).toBe('cvRoast');
    expect(getNextRecommendedTool(history({ cvRoasts: [activity] }), true)?.id).toBe('brandBoost');
    expect(getNextRecommendedTool(history({ cvRoasts: [activity], linkedinReviews: [activity] }), true)?.id).toBe(
      'firstApplication',
    );
    expect(
      getNextRecommendedTool(
        history({ cvRoasts: [activity], linkedinReviews: [activity], jobApplications: [activity] }),
        true,
      )?.id,
    ).toBe('resumeBuilder');
  });

  it('skips a step just finished that the activity does not show yet', () => {
    expect(getNextRecommendedTool(history(), false, 'selfMapping')?.id).toBe('cvRoast');
  });

  it('groups the journey as the sidebar does: CV tools in Prepare, salary and letters in Act', () => {
    expect(PHASES.map((phase) => [phase.nameKey, phase.tools.map((tool) => tool.id)])).toEqual([
      ['phases.prepare', ['selfMapping', 'cvRoast', 'resumeBuilder', 'selfMap', 'brandBoost']],
      ['phases.execute', ['firstApplication', 'salary', 'coverLetter']],
      ['phases.practice', ['mockInterview', 'resources']],
    ]);
    expect(PHASES[1].tools[0].href).toBe('/applications');
  });

  it('marks completed steps and always lists Mi CV (it no longer depends on a roast)', () => {
    const emptyHistory = history();
    expect(getCompletedToolIds(emptyHistory, false)).toEqual([]);
    expect(COMPLETABLE_TOOLS.some((tool) => tool.id === 'resumeBuilder')).toBe(true);
    expect(COMPLETABLE_TOOLS.find((tool) => tool.id === 'resumeBuilder')?.href).toBe('/resume-builder');

    const withFoundation = history({
      cvRoasts: [activity],
      linkedinReviews: [activity],
      jobApplications: [activity],
    });
    expect(getCompletedToolIds(withFoundation, true)).toEqual([
      'selfMapping',
      'cvRoast',
      'brandBoost',
      'firstApplication',
    ]);
    expect(getCompletedToolIds(history({ resumeDocuments: [activity] }), false)).toEqual(['resumeBuilder']);
  });
});

describe('journey during a release', () => {
  it('does not break when the backend activity has no selfMaps yet', () => {
    const { selfMaps: _omitted, ...previousBackend } = history();
    expect(() => getCompletedToolIds(previousBackend as History, true)).not.toThrow();
  });
});

describe('tool catalogue', () => {
  it('gives every tool its own id, href and design key', () => {
    for (const key of ['id', 'href', 'featureKey'] as const) {
      expect(new Set(TOOLS.map((tool) => tool[key])).size).toBe(TOOLS.length);
    }
  });

  it('names only job types aiJobs.create accepts', () => {
    const jobTypes = TOOLS.flatMap((tool) => (tool.aiJobType ? [tool.aiJobType] : []));
    expect(jobTypes.filter((type) => !isAiJobType(type))).toEqual([]);
  });

  it('walks every job preparation step once, in the order the checklist and the assistant show', () => {
    expect(JOB_PREP_TOOLS.map((tool) => tool.prepKey)).toEqual([
      'cvRoast',
      'resume',
      'coverLetter',
      'salary',
      'mockInterview',
    ]);
    expect(JOB_PREP_TOOLS).toHaveLength(TOOLS.filter((tool) => tool.prepKey).length);
  });

  it('counts every step but Recursos', () => {
    expect(COMPLETABLE_TOOLS.map((tool) => tool.id)).not.toContain('resources');
    expect(COMPLETABLE_TOOLS).toHaveLength(TOOLS.length - 1);
  });

  it('keeps journey-only steps out of the menus and marks the tour anchors', () => {
    const menuIds = NAV_CATEGORIES.flatMap((category) => category.tools.map((tool) => tool.id));
    expect(menuIds).not.toContain('selfMapping');
    expect(menuIds).not.toContain('firstApplication');
    expect(NAV_CATEGORIES.map((category) => category.tourAnchor)).toEqual(['prepare', 'execute', 'practice']);
    expect(NAV_CATEGORIES.flatMap((c) => c.tools).find((tool) => tool.id === 'resources')?.tourAnchor).toBe(
      'resources',
    );
  });

  it('maps design keys to the plan features they meter', () => {
    expect(UI_TO_BILLING_KEY).toEqual({
      cv: 'cvRoast',
      salary: 'salary',
      linkedin: 'linkedin',
      interview: 'mockInterview',
      coverLetter: 'coverLetter',
      resume: 'resumeBuilder',
      selfMap: 'selfMapping',
      jobTracker: null,
      profile: null,
      resources: null,
    });
  });

  it('finds the tool of a page, its results and query included', () => {
    expect(toolOfPath('/cv-roast/k57abc?jobId=j1')?.id).toBe('cvRoast');
    expect(toolOfPath('/salary?jobId=j1')?.id).toBe('salary');
    expect(toolOfPath('/profile')).toBeUndefined();
  });

  it('opens only job preparation steps for a job', () => {
    expect(toolHrefForJob(getTool('coverLetter'), 'j1')).toBe('/cover-letter?jobId=j1');
    expect(toolHrefForJob(getTool('brandBoost'), 'j1')).toBe('/brand-boost');
    expect(toolHrefForJob(getTool('salary'), null)).toBe('/salary');
  });

  it('suggests one next tool after each result', () => {
    expect(nextToolAfterResult('cvRoast')?.id).toBe('coverLetter');
    expect(nextToolAfterResult('brandBoost')?.id).toBe('cvRoast');
    expect(nextToolAfterResult('resumeBuilder')?.id).toBe('cvRoast');
    expect(nextToolAfterResult('resources')).toBeNull();
  });
});
