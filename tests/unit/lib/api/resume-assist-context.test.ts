// @vitest-environment node
/**
 * Inputs of the Mi CV "questions, then rewrite" flow, shared by the web routes
 * (/api/resume/questions, /api/resume/assist) and the user MCP tools, so both
 * send the model the same document, material excerpts and accepted answers.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ProfileSource } from '@/lib/api/profile-utils';

vi.mock('../../../../convex/_generated/api', async () =>
  (await import('../../../helpers/mcp-tool-harness')).namedRefsApiModule(),
);

import { loadResumeAssistContext, loadResumeQuestionsContext } from '@/lib/api/resume-assist-context';

const doc = {
  _id: 'doc_1',
  header: { name: 'Test Person' },
  summary: 'Analyst.',
  experiences: [{ company: 'Acme', role: 'Analyst', bullets: ['Built reports'] }],
  education: [],
  skills: ['SQL'],
  languages: [],
  certifications: [],
  customSections: [],
  jobApplicationId: 'job_1',
};

function client(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    'resumeDocuments:getById': doc,
    'resumeMaterials:textsForAssist': [{ title: 'Old CV', text: 'Built reports in SQL for finance.' }],
    'jobApplications:getById': { company: 'Acme', role: 'Data Engineer', jobDescription: 'dbt' },
    'aiJobs:getStatus': {
      type: 'resumeQuestions',
      result: { questions: [{ question: 'How many reports?' }] },
    },
    ...overrides,
  };
  return {
    query: vi.fn(async (ref: string) => (ref in values ? values[ref] : null)),
  } as unknown as ProfileSource['convex'];
}

/** The success branch, asserted without a conditional in the test body. */
function ok<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  expect(result.ok).toBe(true);
  return result as Extract<T, { ok: true }>;
}

describe('loadResumeQuestionsContext', () => {
  it('reads another user document as not found', async () => {
    const convex = client({ 'resumeDocuments:getById': null });
    const result = await loadResumeQuestionsContext({ convex }, { documentId: 'doc_x', target: 'summary' });
    expect(result).toEqual({ ok: false, code: 'document_not_found' });
  });

  it('refuses an empty field', async () => {
    const convex = client({ 'resumeDocuments:getById': { ...doc, summary: '  ' } });
    const result = await loadResumeQuestionsContext({ convex }, { documentId: 'doc_1', target: 'summary' });
    expect(result).toEqual({ ok: false, code: 'field_not_found' });
  });

  it('carries the document, the field text and the matching material', async () => {
    const result = ok(
      await loadResumeQuestionsContext(
        { convex: client() },
        { documentId: 'doc_1', target: 'experiences.0.bullets.0' },
      ),
    );
    expect(result.documentId).toBe('doc_1');
    expect(result.input.currentText).toBe('Built reports');
    expect(result.input.material?.[0]?.title).toBe('Old CV');
  });
});

describe('loadResumeAssistContext', () => {
  it('keeps only answers to questions that job asked and marks the rewrite prepaid', async () => {
    const result = ok(
      await loadResumeAssistContext(
        { convex: client() },
        {
          documentId: 'doc_1',
          target: 'summary',
          kind: 'improve',
          questionsJobId: 'qjob_1',
          answers: [
            { question: 'How many reports?', answer: 'Twelve a month' },
            { question: 'Invented question', answer: 'Anything' },
          ],
        },
      ),
    );
    expect(result.prepaidByJobId).toBe('qjob_1');
    expect(result.input.answers).toEqual([{ question: 'How many reports?', answer: 'Twelve a month' }]);
  });

  it('refuses a questions job id that is not a questions job', async () => {
    const convex = client({ 'aiJobs:getStatus': { type: 'cvRoast', result: {} } });
    const result = await loadResumeAssistContext(
      { convex },
      { documentId: 'doc_1', target: 'summary', kind: 'improve', questionsJobId: 'job_9' },
    );
    expect(result).toEqual({ ok: false, code: 'questions_not_found' });
  });

  it('tailors to the document application, with a pasted posting taking precedence', async () => {
    const result = ok(
      await loadResumeAssistContext(
        { convex: client() },
        { documentId: 'doc_1', target: 'summary', kind: 'tailor', offerText: 'Airflow role' },
      ),
    );
    expect(result.input.jobContext).toEqual({ company: 'Acme', role: 'Data Engineer', jobDescription: 'Airflow role' });
    expect(result.prepaidByJobId).toBeUndefined();
  });
});
