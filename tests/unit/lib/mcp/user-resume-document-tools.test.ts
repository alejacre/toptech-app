/**
 * Mi CV over the user MCP (src/lib/mcp/user/resume-document-tools.ts): every
 * page action has a tool, and the two AI tools bill exactly like the web routes
 * by going through aiJobs.create with the same job type and resumeContext. The
 * Convex client is mocked; assertions are on which refs run with what args.
 */
import JSZip from 'jszip';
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
vi.mock('@/lib/mcp/user/convex-client', () => ({ getConvexUserClient: () => fakeClient }));
vi.mock('@/lib/mcp/request-context', () => ({ getRequestContext: () => ({ role: 'user', userId: 'user_123' }) }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/pdf/renderer', () => ({ renderPdfToBuffer: vi.fn(async () => Buffer.from('%PDF-1.7 fake')) }));

import { registerUserFeatureTools } from '@/lib/mcp/user/tools';
import * as harness from '../../../helpers/mcp-tool-harness';

type ToolResult = { content: Array<Record<string, unknown> & { text?: string }>; isError?: boolean };
type Handler = (input: Record<string, unknown>) => Promise<ToolResult>;

const collectTools = () => harness.collectTools<Handler>(registerUserFeatureTools);
const mutationArgs = (ref: string) => harness.mutationArgs(fakeClient, ref);

const parse = (r: ToolResult) => JSON.parse(r.content[0].text as string);

const doc = {
  _id: 'doc_1',
  userId: 'user_123',
  title: 'Mi CV',
  locale: 'es',
  header: { name: 'Ada Lovelace', email: 'ada@example.com' },
  summary: 'Analista y ingeniera.',
  experiences: [
    { company: 'Babbage & Co', role: 'Engineer', startDate: '1842', bullets: ['Escribí el primer programa'] },
  ],
  education: [],
  skills: ['SQL'],
  languages: [],
  certifications: [],
  customSections: [],
  userEditedPaths: ['summary'],
  jobApplicationId: 'job_1',
  createdAt: 1,
  updatedAt: 1,
};

beforeEach(() => {
  fakeClient.query.mockReset();
  fakeClient.mutation.mockReset();
  oauthMocks.query.mockReset();
  oauthMocks.mutation.mockReset();
  oauthMocks.mutation.mockResolvedValue(true);
  process.env.CONVEX_DEPLOY_KEY = 'deploy-key';
  fakeClient.query.mockImplementation(async (ref: string) => {
    if (ref === 'resumeDocuments:getById') return doc;
    if (ref === 'resumeDocuments:getVariants') return [{ id: 'doc_2' }];
    if (ref === 'resumeMaterials:textsForAssist') return [];
    if (ref === 'billing:getMyEntitlements') return { modelTier: 'haiku' };
    if (ref === 'cvRoasts:getById') return { cvContent: 'x'.repeat(200) };
    if (ref === 'jobApplications:getById')
      return { company: 'Acme', role: 'Data Engineer', jobDescription: 'dbt and Airflow' };
    if (ref === 'jobFitResults:getByJobApplication')
      return { overallScore: 62, recommendation: 'apply', gaps: ['Airflow', 'dbt'], strengths: ['SQL'], createdAt: 0 };
    return null;
  });
  fakeClient.mutation.mockImplementation(async (ref: string) => {
    if (ref === 'aiJobs:create') return 'job_async_1';
    if (ref === 'resumeDocuments:create' || ref === 'resumeDocuments:duplicate') return 'doc_new';
    if (ref === 'resumeDocuments:importFromGeneratedResume') return 'doc_imported';
    if (ref === 'resumeDocuments:createFromExtraction') return 'doc_extracted';
    if (ref === 'aiUsageReservations:reservePdfRender')
      return { status: 'reserved', reservationId: 'render_1', expiresAt: 2 };
    return `${ref}:result`;
  });
});

describe('Mi CV tool surface', () => {
  it('exposes every page action as a tool', () => {
    const names = [...collectTools().keys()];
    for (const tool of [
      'list_my_resume_documents',
      'get_resume_document',
      'list_my_legacy_resumes',
      'create_resume_document',
      'extract_resume_document',
      'assist_resume_field',
      'set_resume_document_field',
      'update_resume_document',
      'duplicate_resume_document',
      'import_legacy_resume',
      'export_resume_document',
      'delete_resume_document',
      'add_resume_item',
      'get_job_fit_gaps',
    ]) {
      expect(names).toContain(tool);
    }
  });

  it('reads a document with its variants through the owner-scoped query', async () => {
    const result = await collectTools().get('get_resume_document')!({ id: 'doc_1' });
    expect(parse(result)).toMatchObject({
      _id: 'doc_1',
      summary: 'Analista y ingeniera.',
      variants: [{ id: 'doc_2' }],
    });
    fakeClient.query.mockResolvedValue(null);
    expect((await collectTools().get('get_resume_document')!({ id: 'someone_elses' })).isError).toBe(true);
  });
});

describe('AI tools bill like the web routes', () => {
  it('extract_resume_document enqueues a resumeExtract job with the extract context and no direct write', async () => {
    const result = await collectTools().get('extract_resume_document')!({
      roastId: 'roast_1',
      title: 'Desde roast',
      locale: 'es',
    });
    expect(result.isError).not.toBe(true);
    expect(mutationArgs('aiJobs:create')).toMatchObject({
      type: 'resumeExtract',
      resumeContext: { target: 'document', kind: 'extract' },
      mcpContext: expect.stringContaining('"feature":"resumeExtract"'),
    });
    expect(fakeClient.mutation.mock.calls.some((c) => String(c[0]).startsWith('resumeDocuments:'))).toBe(false);
    expect(parse(result)).toMatchObject({ jobId: 'job_async_1', nextTool: 'get_ai_job_result' });
  });

  it('extract_resume_document refuses ambiguous or too-short input before touching quota', async () => {
    const tool = collectTools().get('extract_resume_document')!;
    expect((await tool({ cvText: 'a'.repeat(200), roastId: 'roast_1' })).isError).toBe(true);
    expect((await tool({ cvText: 'too short' })).isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalledWith('aiJobs:create', expect.anything());
  });

  it('assist_resume_field enqueues a resumeAssist job bound to the document and field, reading the current text server-side', async () => {
    const result = await collectTools().get('assist_resume_field')!({
      documentId: 'doc_1',
      target: 'experiences.0.bullets.0',
      kind: 'tailor',
      instruction: 'Cuantifica el impacto',
      locale: 'es',
    });
    expect(result.isError).not.toBe(true);
    const args = mutationArgs('aiJobs:create');
    expect(args).toMatchObject({
      type: 'resumeAssist',
      resumeContext: { documentId: 'doc_1', target: 'experiences.0.bullets.0', kind: 'tailor' },
    });
    // The document's own job application steers a tailor when none is given.
    expect(fakeClient.query).toHaveBeenCalledWith('jobApplications:getById', { id: 'job_1' });
    expect(String(args.userMessage)).toContain('Escribí el primer programa');
    expect(String(args.userMessage)).toContain('Data Engineer');
  });

  it('assist_resume_field sends the "Mi material" excerpts, like the web assist', async () => {
    const base = fakeClient.query.getMockImplementation()!;
    fakeClient.query.mockImplementation(async (ref: string, args: unknown) =>
      ref === 'resumeMaterials:textsForAssist'
        ? [{ title: 'Old CV', text: 'Escribí el primer programa para la máquina analítica de Babbage.' }]
        : base(ref, args),
    );

    const result = await collectTools().get('assist_resume_field')!({
      documentId: 'doc_1',
      target: 'experiences.0.bullets.0',
      locale: 'es',
    });

    expect(result.isError).not.toBe(true);
    expect(String(mutationArgs('aiJobs:create').userMessage)).toContain('máquina analítica');
  });

  it('assist_resume_field rejects an unknown field without creating a job', async () => {
    const result = await collectTools().get('assist_resume_field')!({
      documentId: 'doc_1',
      target: 'experiences.3.bullets.0',
    });
    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalledWith('aiJobs:create', expect.anything());
  });

  it('get_ai_job_result creates the document once for an extraction and returns proposals for an assist', async () => {
    const handler = collectTools().get('get_ai_job_result')!;
    oauthMocks.query.mockResolvedValueOnce({
      status: 'completed',
      type: 'resumeExtract',
      result: { header: {}, summary: 's' },
      modelUsed: 'gpt-6-luna',
      mcpContext: JSON.stringify({
        version: 1,
        feature: 'resumeExtract',
        title: 'T',
        locale: 'es',
        sourceRoastId: 'roast_1',
      }),
    });
    const extracted = await handler({ jobId: 'job_e' });
    expect(fakeClient.mutation).toHaveBeenCalledWith(
      'resumeDocuments:createFromExtraction',
      expect.objectContaining({ aiJobId: 'job_e', title: 'T', locale: 'es', sourceRoastId: 'roast_1' }),
    );
    expect(parse(extracted)).toMatchObject({
      status: 'completed',
      documentId: 'doc_extracted',
      nextTool: 'get_resume_document',
    });

    oauthMocks.query.mockResolvedValueOnce({
      status: 'completed',
      type: 'resumeAssist',
      result: { proposals: [{ text: 'Escribí el primer programa publicado', rationale: 'r' }] },
      modelUsed: 'gpt-6-luna',
      mcpContext: JSON.stringify({
        version: 1,
        feature: 'resumeAssist',
        documentId: 'doc_1',
        target: 'experiences.0.bullets.0',
        kind: 'improve',
      }),
    });
    const assisted = await handler({ jobId: 'job_a' });
    expect(parse(assisted)).toMatchObject({
      status: 'completed',
      documentId: 'doc_1',
      target: 'experiences.0.bullets.0',
      proposals: [{ text: 'Escribí el primer programa publicado' }],
      nextTool: 'set_resume_document_field',
    });
    // Proposals are never written by the poll itself.
    expect(fakeClient.mutation).not.toHaveBeenCalledWith('resumeDocuments:updateSections', expect.anything());
  });
});

describe('free document edits', () => {
  it('set_resume_document_field writes one field and keeps the edited marks coherent', async () => {
    const tool = collectTools().get('set_resume_document_field')!;
    await tool({ id: 'doc_1', target: 'experiences.0.bullets.0', text: 'Nuevo logro', source: 'user' });
    expect(mutationArgs('resumeDocuments:updateSections')).toEqual({
      id: 'doc_1',
      patch: { experiences: [{ ...doc.experiences[0], bullets: ['Nuevo logro'] }] },
      userEditedPaths: ['summary', 'experiences.0.bullets.0'],
    });

    fakeClient.mutation.mockClear();
    await tool({ id: 'doc_1', target: 'summary', text: 'Resumen de la IA', source: 'ai' });
    // Accepting a proposal clears the user's mark on that field, as in the app.
    expect(mutationArgs('resumeDocuments:updateSections')).toMatchObject({
      patch: { summary: 'Resumen de la IA' },
      userEditedPaths: [],
    });
    expect(fakeClient.mutation).not.toHaveBeenCalledWith('aiJobs:create', expect.anything());
  });

  it('set_resume_document_field writes a whole bullet list from an AI proposal and clears its items’ marks', async () => {
    fakeClient.query.mockResolvedValue({ ...doc, userEditedPaths: ['summary', 'experiences.0.bullets.0'] });
    const tool = collectTools().get('set_resume_document_field')!;
    await tool({ id: 'doc_1', target: 'experiences.0.bullets', text: 'Primer logro\nSegundo logro', source: 'ai' });
    expect(mutationArgs('resumeDocuments:updateSections')).toEqual({
      id: 'doc_1',
      patch: { experiences: [{ ...doc.experiences[0], bullets: ['Primer logro', 'Segundo logro'] }] },
      userEditedPaths: ['summary'],
    });

    fakeClient.mutation.mockClear();
    const long = await tool({ id: 'doc_1', target: 'summary', text: 'x'.repeat(2001), source: 'user' });
    expect(long.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('update_resume_document replaces whole sections, marks them edited and can rename', async () => {
    await collectTools().get('update_resume_document')!({
      id: 'doc_1',
      title: 'CV Data',
      patch: { skills: ['SQL', 'dbt'] },
    });
    expect(mutationArgs('resumeDocuments:updateSections')).toEqual({
      id: 'doc_1',
      title: 'CV Data',
      patch: { skills: ['SQL', 'dbt'] },
      userEditedPaths: ['summary', 'skills'],
    });
  });

  it('create, duplicate and import go straight to the free mutations', async () => {
    const tools = collectTools();
    await tools.get('create_resume_document')!({ title: 'Nuevo', locale: 'en', content: { summary: 'Hi' } });
    expect(mutationArgs('resumeDocuments:create')).toMatchObject({
      title: 'Nuevo',
      locale: 'en',
      content: expect.objectContaining({ summary: 'Hi', skills: [] }),
    });
    await tools.get('duplicate_resume_document')!({ id: 'doc_1', jobApplicationId: 'job_9' });
    expect(mutationArgs('resumeDocuments:duplicate')).toEqual({
      id: 'doc_1',
      title: undefined,
      jobApplicationId: 'job_9',
    });
    await tools.get('import_legacy_resume')!({ generatedResumeId: 'legacy_1' });
    expect(mutationArgs('resumeDocuments:importFromGeneratedResume')).toEqual({
      generatedResumeId: 'legacy_1',
      title: undefined,
    });
    expect(fakeClient.mutation).not.toHaveBeenCalledWith('aiJobs:create', expect.anything());
  });

  it('delete_resume_document is audited before it removes the row', async () => {
    const result = await collectTools().get('delete_resume_document')!({ id: 'doc_1' });
    expect(result.isError).not.toBe(true);
    expect(oauthMocks.mutation).toHaveBeenCalledWith(
      'mcpAudit:record',
      expect.objectContaining({ tool: 'delete_resume_document', userId: 'user_123' }),
    );
    expect(mutationArgs('resumeDocuments:remove')).toEqual({ id: 'doc_1' });
  });
});

describe('tailoring to a job end to end', () => {
  it('get_job_fit_gaps reads the gaps of the job the document is tailored to', async () => {
    const result = await collectTools().get('get_job_fit_gaps')!({ documentId: 'doc_1' });
    expect(result.isError).not.toBe(true);
    expect(fakeClient.query).toHaveBeenCalledWith('jobFitResults:getByJobApplication', { jobApplicationId: 'job_1' });
    expect(parse(result)).toMatchObject({ jobApplicationId: 'job_1', role: 'Data Engineer', gaps: ['Airflow', 'dbt'] });
  });

  it('get_job_fit_gaps points to run_job_fit when the job has no analysis yet', async () => {
    const base = fakeClient.query.getMockImplementation()!;
    fakeClient.query.mockImplementation(async (ref: string, args: unknown) =>
      ref === 'jobFitResults:getByJobApplication' ? null : base(ref, args),
    );
    const result = await collectTools().get('get_job_fit_gaps')!({ jobApplicationId: 'job_1' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('duplicate_resume_document');
  });

  it('add_resume_item appends through the atomic mutation and returns the new path', async () => {
    const base = fakeClient.mutation.getMockImplementation()!;
    fakeClient.mutation.mockImplementation(async (ref: string, args: unknown) =>
      ref === 'resumeDocuments:appendItem' ? { path: 'experiences.0.bullets.1', added: true } : base(ref, args),
    );
    const result = await collectTools().get('add_resume_item')!({
      id: 'doc_1',
      list: 'bullets',
      experienceIndex: 0,
      text: 'Orquesté 40 pipelines con Airflow',
    });
    expect(mutationArgs('resumeDocuments:appendItem')).toEqual({
      id: 'doc_1',
      list: 'bullets',
      experienceIndex: 0,
      text: 'Orquesté 40 pipelines con Airflow',
    });
    expect(parse(result)).toMatchObject({ target: 'experiences.0.bullets.1', added: true });
    // A read-modify-write through updateSections would lose parallel adds.
    expect(fakeClient.mutation).not.toHaveBeenCalledWith('resumeDocuments:updateSections', expect.anything());
  });

  it('add_resume_item asks for the experience before adding a bullet', async () => {
    const result = await collectTools().get('add_resume_item')!({ id: 'doc_1', list: 'bullets', text: 'Algo' });
    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalledWith('resumeDocuments:appendItem', expect.anything());
  });
});

describe('export_resume_document', () => {
  it('releases the PDF render slot even when rendering fails', async () => {
    const { renderPdfToBuffer } = await import('@/lib/pdf/renderer');
    vi.mocked(renderPdfToBuffer).mockRejectedValueOnce(new Error('render failed'));
    const result = await collectTools().get('export_resume_document')!({ id: 'doc_1', format: 'pdf' });
    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).toHaveBeenCalledWith('aiUsageReservations:reservePdfRender', {});
    expect(fakeClient.mutation).toHaveBeenCalledWith('aiUsageReservations:releasePdfRender', {
      reservationId: 'render_1',
    });
  });

  it('does not render a PDF while another render of the same user holds the slot', async () => {
    const { renderPdfToBuffer } = await import('@/lib/pdf/renderer');
    vi.mocked(renderPdfToBuffer).mockClear();
    const base = fakeClient.mutation.getMockImplementation()!;
    fakeClient.mutation.mockImplementation(async (ref: string, args: unknown) =>
      ref === 'aiUsageReservations:reservePdfRender' ? { status: 'denied', retryAt: 0 } : base(ref, args),
    );
    const result = await collectTools().get('export_resume_document')!({ id: 'doc_1', format: 'pdf' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('PDF export limit reached');
    expect(renderPdfToBuffer).not.toHaveBeenCalled();
  });

  it('refuses to export for a blocked account', async () => {
    const base = fakeClient.query.getMockImplementation()!;
    fakeClient.query.mockImplementation(async (ref: string, args: unknown) =>
      ref === 'billing:getMyEntitlements' ? { blocked: true } : base(ref, args),
    );
    const result = await collectTools().get('export_resume_document')!({ id: 'doc_1', format: 'pdf' });
    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalledWith('aiUsageReservations:reservePdfRender', {});
  });

  it('returns the ATS PDF as a base64 resource, audited, with no quota call', async () => {
    const result = await collectTools().get('export_resume_document')!({ id: 'doc_1', format: 'pdf' });
    expect(result.isError).not.toBe(true);
    expect(oauthMocks.mutation).toHaveBeenCalledWith(
      'mcpAudit:record',
      expect.objectContaining({ tool: 'export_resume_document' }),
    );
    const [meta, file] = result.content as [
      { text: string },
      { type: string; resource: { mimeType: string; blob: string } },
    ];
    expect(JSON.parse(meta.text)).toMatchObject({
      id: 'doc_1',
      filename: 'cv-Ada-Lovelace.pdf',
      mimeType: 'application/pdf',
    });
    expect(file.type).toBe('resource');
    expect(Buffer.from(file.resource.blob, 'base64').toString()).toBe('%PDF-1.7 fake');
    expect(fakeClient.mutation).toHaveBeenCalledWith('aiUsageReservations:releasePdfRender', {
      reservationId: 'render_1',
    });
    expect(fakeClient.mutation).not.toHaveBeenCalledWith('aiJobs:create', expect.anything());
  });

  it('exports with the template and career level the user picked', async () => {
    const { renderPdfToBuffer } = await import('@/lib/pdf/renderer');
    vi.mocked(renderPdfToBuffer).mockClear();
    const base = fakeClient.query.getMockImplementation()!;
    fakeClient.query.mockImplementation(async (ref: string, args: unknown) =>
      ref === 'resumeDocuments:getById'
        ? { ...doc, template: 'modern', careerLevel: 'student', education: [{ school: 'UPM', degree: 'Física' }] }
        : base(ref, args),
    );

    await collectTools().get('export_resume_document')!({ id: 'doc_1', format: 'pdf' });
    expect(vi.mocked(renderPdfToBuffer).mock.calls[0][0]).toMatchObject({
      kind: 'resumeDocument',
      payload: { template: 'modern', careerLevel: 'student' },
    });

    const result = await collectTools().get('export_resume_document')!({ id: 'doc_1', format: 'docx' });
    const zip = await JSZip.loadAsync(
      Buffer.from((result.content[1] as { resource: { blob: string } }).resource.blob, 'base64'),
    );
    const styles = await zip.file('word/styles.xml')!.async('string');
    const documentXml = await zip.file('word/document.xml')!.async('string');
    expect(styles).toContain('227577'); // modern heading ink
    expect(documentXml.indexOf('>Formación<')).toBeLessThan(documentXml.indexOf('>Experiencia<')); // student order
  });

  it('builds a real DOCX package for format docx', async () => {
    const result = await collectTools().get('export_resume_document')!({ id: 'doc_1', format: 'docx' });
    const file = result.content[1] as { resource: { mimeType: string; blob: string } };
    expect(file.resource.mimeType).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    // A zip starts with PK; the document XML inside carries the name.
    expect(Buffer.from(file.resource.blob, 'base64').subarray(0, 2).toString()).toBe('PK');
    expect(JSON.parse((result.content[0] as { text: string }).text).filename).toBe('cv-Ada-Lovelace.docx');
  });
});
