import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { ConvexHttpClient } from 'convex/browser';
import { jsonResult, errorResult, runTool, runAudited, runDestructive } from '../tool-helpers';
import { billedJobFinalizer, savedResultIdOf } from './job-finalizers';
import { buildResumeAssistJobParams, buildResumeExtractJobParams, type AiJobParams } from '@/lib/ai/client';
import { loadResumeAssistContext } from '@/lib/api/resume-assist-context';
import { APPENDABLE_LISTS, isListTarget, sectionOfPath, setTextAtPath } from '@/lib/resume/document-paths';
import { assistTargetSchema } from '@/lib/resume/assist-target';
import { markEdited } from '@/lib/resume/edited-paths';
import { buildResumeDocx, DOCX_MEDIA_TYPE, resumeDocxFilename } from '@/lib/resume/docx';
import { MAX_CV_TEXT_CHARS, MIN_CV_TEXT_LENGTH } from '@/lib/resume/cv-text';
import { RESUME_DOCUMENT_LOCALES } from '@/lib/validations/resume-document';
import { RESUME_EXTRACTS_PER_DAY } from '@/lib/constants/plan-limits';
import { api } from '../../../../convex/_generated/api';
import type { Doc, Id } from '../../../../convex/_generated/dataModel';
import {
  RESUME_DOCUMENT_LIMITS as L,
  resumeDocumentContentOf,
  type ResumeDocumentContent,
} from '../../../../convex/lib/resumeDocumentValidators';

/**
 * Mi CV over the user MCP, one tool per thing the web page can do. Every call
 * runs as the token's own user through the impersonating client, so ownership,
 * size caps and quota are the Convex functions' rules, unchanged:
 *
 * - creating, editing, duplicating, exporting and deleting a document is free,
 *   exactly as in the app;
 * - `extract_resume_document` and `assist_resume_field` enqueue the same
 *   `resumeExtract` / `resumeAssist` jobs the web routes do. `aiJobs.create`
 *   checks the `resumeBuilder` quota up front and `completeJob` records the
 *   `resumeAssists` row on delivery, so a failed or rejected proposal is never
 *   charged, and a delivered one is charged once whether it came from the page
 *   or from here.
 */

/** What the job result handoff needs to finish a Mi CV job (stored as `mcpContext`). */
export const resumeMcpContextSchema = z.discriminatedUnion('feature', [
  z.object({
    version: z.literal(1),
    feature: z.literal('resumeExtract'),
    title: z.string(),
    locale: z.enum(RESUME_DOCUMENT_LOCALES),
    sourceRoastId: z.string().optional(),
  }),
  z.object({
    version: z.literal(1),
    feature: z.literal('resumeAssist'),
    documentId: z.string(),
    target: z.string(),
    kind: z.enum(['improve', 'tailor']),
  }),
]);
type ResumeMcpContext = z.infer<typeof resumeMcpContextSchema>;
type ContextOf<F extends ResumeMcpContext['feature']> = Extract<ResumeMcpContext, { feature: F }>;

export const resumeDocumentFinalizers = [
  billedJobFinalizer<ContextOf<'resumeExtract'>>({
    jobType: 'resumeExtract',
    startedBy: ['extract_resume_document'],
    contextSchema: resumeMcpContextSchema.options[0],
    // Idempotent per job on the Convex side: the body is read from the
    // server-stored result, and the assist was recorded on completion.
    complete: async (job, context, _result, { client, typedJobId }) => {
      const resultId =
        savedResultIdOf(job) ??
        (await client.mutation(api.resumeDocuments.createFromExtraction, {
          aiJobId: typedJobId,
          title: context.title,
          locale: context.locale,
          sourceRoastId: context.sourceRoastId as Id<'cvRoasts'> | undefined,
        }));
      return { resultId, response: { documentId: resultId, nextTool: 'get_resume_document' } };
    },
  }),
  billedJobFinalizer<ContextOf<'resumeAssist'>>({
    jobType: 'resumeAssist',
    startedBy: ['assist_resume_field', 'answer_resume_questions'],
    contextSchema: resumeMcpContextSchema.options[1],
    // Proposals are never written on their own: the user applies one with
    // set_resume_document_field, exactly like accepting in the app.
    complete: async (job, context, result) => {
      const { proposals } = result as { proposals?: unknown[] };
      return {
        resultId: job.mcpResultId ?? context.documentId,
        response: {
          documentId: context.documentId,
          target: context.target,
          kind: context.kind,
          proposals: proposals ?? [],
          nextTool: 'set_resume_document_field',
        },
      };
    },
  }),
];

export interface ResumeToolDeps {
  userClient: () => ConvexHttpClient;
  /** Enqueue a quota-bearing job through `aiJobs.create` and return the poll handle. */
  enqueue: (
    client: ConvexHttpClient,
    jobType: 'resumeExtract' | 'resumeAssist',
    params: AiJobParams,
    context: ResumeMcpContext,
  ) => Promise<CallToolResult>;
}

const locale = z.enum(RESUME_DOCUMENT_LOCALES).default('es');
const text = (max: number) => z.string().max(max);
const list = (max: number, item: number) => z.array(text(item)).max(max);

/** Zod twin of `resumeDocumentContentValidator`, with the same caps, for tool inputs. */
const headerSchema = z
  .object({
    name: text(L.headerField).optional(),
    headline: text(L.headerField).optional(),
    email: text(L.headerField).optional(),
    phone: text(L.headerField).optional(),
    location: text(L.headerField).optional(),
    linkedin: text(L.headerField).optional(),
    website: text(L.headerField).optional(),
  })
  .strict();
const experienceSchema = z
  .object({
    company: text(L.headerField),
    role: text(L.headerField),
    location: text(L.headerField).optional(),
    startDate: text(40).optional(),
    endDate: text(40).optional(),
    bullets: list(L.bulletsPerExperience, L.bullet),
  })
  .strict();
const educationSchema = z
  .object({
    school: text(L.headerField),
    degree: text(L.headerField),
    field: text(L.headerField).optional(),
    startDate: text(40).optional(),
    endDate: text(40).optional(),
  })
  .strict();
const customSectionSchema = z.object({ title: text(L.headerField), items: list(L.customItems, L.bullet) }).strict();

const resumeContentPatchSchema = z
  .object({
    header: headerSchema.optional(),
    summary: text(L.summary).optional(),
    experiences: z.array(experienceSchema).max(L.experiences).optional(),
    education: z.array(educationSchema).max(L.education).optional(),
    skills: list(L.skills, L.listItem).optional(),
    languages: list(L.languages, L.listItem).optional(),
    certifications: list(L.certifications, L.listItem).optional(),
    customSections: z.array(customSectionSchema).max(L.customSections).optional(),
  })
  .strict();

async function ownedDocument(client: ConvexHttpClient, id: string): Promise<Doc<'resumeDocuments'> | null> {
  // getById is owner-scoped: another user's id reads as "not found".
  return client.query(api.resumeDocuments.getById, { id: id as Id<'resumeDocuments'> });
}

const NOT_FOUND = 'Resume document not found. Use list_my_resume_documents to see yours.';

export function registerResumeDocumentTools(server: McpServer, deps: ResumeToolDeps): void {
  const { userClient, enqueue } = deps;

  server.registerTool(
    'list_my_resume_documents',
    {
      title: 'List my Mi CV documents',
      description: 'Your Mi CV documents, newest first, with their variants (read-only).',
      annotations: { readOnlyHint: true },
    },
    () => runTool(async () => jsonResult(await userClient().query(api.resumeDocuments.getMyRecent, {}))),
  );

  server.registerTool(
    'get_resume_document',
    {
      title: 'Get a Mi CV document',
      description:
        'Full content of one of your Mi CV documents plus its variants. Field paths for assist_resume_field and set_resume_document_field follow the shape: summary, header.headline, experiences.<i>.bullets.<j>, skills.<i>, languages.<i>, certifications.<i>, customSections.<i>.items.<j>.',
      inputSchema: { id: z.string().min(1).max(64) },
      annotations: { readOnlyHint: true },
    },
    ({ id }) =>
      runTool(async () => {
        const client = userClient();
        const doc = await ownedDocument(client, id);
        if (!doc) return errorResult(NOT_FOUND);
        const variants = await client.query(api.resumeDocuments.getVariants, { id: doc._id });
        return jsonResult({ ...doc, variants });
      }),
  );

  server.registerTool(
    'list_my_legacy_resumes',
    {
      title: 'List results of the old resume builder',
      description:
        'Results of run_resume_builder that are not yet Mi CV documents. Import one with import_legacy_resume (free).',
      annotations: { readOnlyHint: true },
    },
    () => runTool(async () => jsonResult(await userClient().query(api.generatedResumes.getMyRecent, {}))),
  );

  server.registerTool(
    'create_resume_document',
    {
      title: 'Create a Mi CV document',
      description:
        'Create a document from content you already have (or empty). Free: no AI, no quota. To build one from a CV text or a roast with AI, use extract_resume_document instead.',
      inputSchema: {
        title: z.string().min(1).max(L.title),
        locale,
        content: resumeContentPatchSchema.optional(),
        sourceRoastId: z.string().min(1).max(64).optional(),
        jobApplicationId: z.string().min(1).max(64).optional(),
      },
    },
    (input) =>
      runTool(async () => {
        const id = await userClient().mutation(api.resumeDocuments.create, {
          title: input.title,
          locale: input.locale,
          content: input.content ? completeContent(input.content) : undefined,
          sourceRoastId: input.sourceRoastId as Id<'cvRoasts'> | undefined,
          jobApplicationId: input.jobApplicationId as Id<'jobApplications'> | undefined,
        });
        return jsonResult({ id, nextTool: 'get_resume_document' });
      }),
  );

  server.registerTool(
    'extract_resume_document',
    {
      title: 'Build a Mi CV document from a CV with AI',
      description: `Read a CV (its text, or one of your roasts by id) into a structured Mi CV document. Free: it does not spend a Mi CV assist (up to ${RESUME_EXTRACTS_PER_DAY} extractions a day). Returns a jobId; poll get_ai_job_result until completed, which creates the document and returns its id. Use after run_cv_roast so the user can edit the CV. Next: assist_resume_field on the weakest line, or duplicate_resume_document to tailor it to a job.`,
      inputSchema: {
        cvText: z.string().min(1).max(MAX_CV_TEXT_CHARS).optional().describe('Full CV text. Provide this or roastId.'),
        roastId: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe('One of your CV roast ids; its text is read server-side.'),
        title: z.string().max(L.title).optional(),
        locale,
      },
    },
    (input) =>
      runTool(async () => {
        if (Boolean(input.cvText) === Boolean(input.roastId)) {
          return errorResult('Provide exactly one of cvText or roastId.');
        }
        const client = userClient();
        let cvText = input.cvText ?? '';
        if (input.roastId) {
          const roast = await client.query(api.cvRoasts.getById, { id: input.roastId as Id<'cvRoasts'> });
          if (!roast) return errorResult('CV roast not found. Use list_my_cv_roasts to see yours.');
          cvText = roast.cvContent;
        }
        if (cvText.trim().length < MIN_CV_TEXT_LENGTH) return errorResult('The CV does not have enough text.');
        return enqueue(client, 'resumeExtract', buildResumeExtractJobParams(cvText, input.locale), {
          version: 1,
          feature: 'resumeExtract',
          title: input.title ?? '',
          locale: input.locale,
          sourceRoastId: input.roastId,
        });
      }),
  );

  server.registerTool(
    'assist_resume_field',
    {
      title: 'Ask the AI for rewrites of one field',
      description:
        'Request 1-3 grounded rewrites of one field of a Mi CV document (a bullet, the summary, the headline, a skill...). Counts one Mi CV assist of your plan when the proposals are delivered; nothing is charged if every proposal fails the grounding gate. Nothing is written to the document: poll get_ai_job_result for the proposals, then apply the one you choose with set_resume_document_field (source "ai").',
      inputSchema: {
        documentId: z.string().min(1).max(64),
        target: assistTargetSchema.describe('Field path, e.g. experiences.0.bullets.2'),
        kind: z.enum(['improve', 'tailor']).default('improve').describe('"tailor" steers toward a job application.'),
        instruction: z.string().max(600).optional().describe('Optional steer, e.g. a roast quick win.'),
        jobApplicationId: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe('For "tailor": the job to target (defaults to the document\'s).'),
        locale,
      },
    },
    (input) =>
      runTool(async () => {
        const client = userClient();
        // The web assist's own context: the document, the job to tailor to and
        // the "Mi material" excerpts relevant to this field.
        const context = await loadResumeAssistContext({ convex: client }, input);
        if (!context.ok)
          return errorResult(
            context.code === 'document_not_found'
              ? NOT_FOUND
              : 'Field not found in this document. Check the path with get_resume_document.',
          );
        return enqueue(
          client,
          'resumeAssist',
          buildResumeAssistJobParams(context.input, context.documentId, input.locale),
          {
            version: 1,
            feature: 'resumeAssist',
            documentId: context.documentId,
            target: input.target,
            kind: input.kind,
          },
        );
      }),
  );

  server.registerTool(
    'set_resume_document_field',
    {
      title: 'Write one field of a Mi CV document',
      description:
        'Set the text of one field by path. Free. source "ai" applies a proposal from assist_resume_field (the field loses its "edited by you" mark, as when accepting in the app); source "user" is your own text and marks the field as edited by you.',
      inputSchema: {
        id: z.string().min(1).max(64),
        target: assistTargetSchema,
        // A whole list (`experiences.0.bullets`) takes one item per line, so it can be longer than one field.
        text: z.string().max(L.bullet * L.bulletsPerExperience),
        source: z.enum(['ai', 'user']).default('user'),
      },
    },
    (input) =>
      runTool(async () => {
        const client = userClient();
        const doc = await ownedDocument(client, input.id);
        if (!doc) return errorResult(NOT_FOUND);
        if (!isListTarget(input.target) && input.text.length > L.summary) {
          return errorResult(`Text too long for one field (max ${L.summary} characters).`);
        }
        const next = setTextAtPath(resumeDocumentContentOf(doc), input.target, input.text);
        if (!next) return errorResult('Field not found in this document. Check the path with get_resume_document.');
        const key = sectionOfPath(input.target);
        const userEditedPaths =
          input.source === 'user'
            ? markEdited(doc.userEditedPaths, input.target)
            : // As when accepting in the app: a list target also clears the marks of its items.
              doc.userEditedPaths.filter((p) => p !== input.target && !p.startsWith(`${input.target}.`));
        await client.mutation(api.resumeDocuments.updateSections, {
          id: doc._id,
          patch: { [key]: next[key] },
          userEditedPaths,
        });
        return jsonResult({ id: doc._id, target: input.target, text: input.text, source: input.source });
      }),
  );

  server.registerTool(
    'add_resume_item',
    {
      title: 'Add an item to a Mi CV document',
      description:
        'Append one new item: an achievement bullet to an experience, or a skill, language or certification. Free. Use it for a missing keyword from get_job_fit_gaps only after the user confirms it matches real experience; never invent experience. The item is marked as written by the user. An item already in the list is not added again (added: false). Safe to call in parallel.',
      inputSchema: {
        id: z.string().min(1).max(64),
        list: z.enum(APPENDABLE_LISTS),
        text: z.string().trim().min(1).max(L.bullet).describe(`Up to ${L.listItem} characters except for bullets.`),
        experienceIndex: z
          .number()
          .int()
          .min(0)
          .max(L.experiences - 1)
          .optional()
          .describe('Required for list "bullets": the experience to add it to (0 = first in get_resume_document).'),
      },
    },
    (input) =>
      runTool(async () => {
        if (input.list === 'bullets' && input.experienceIndex === undefined)
          return errorResult(
            'experienceIndex is required to add a bullet. Check the experiences with get_resume_document.',
          );
        if (input.list !== 'bullets' && input.text.length > L.listItem)
          return errorResult(`Too long: ${input.list} items take up to ${L.listItem} characters.`);
        const { path, added } = await userClient().mutation(api.resumeDocuments.appendItem, {
          id: input.id as Id<'resumeDocuments'>,
          list: input.list,
          text: input.text,
          experienceIndex: input.list === 'bullets' ? input.experienceIndex : undefined,
        });
        return jsonResult({ id: input.id, target: path, text: input.text, added });
      }),
  );

  server.registerTool(
    'get_job_fit_gaps',
    {
      title: 'Get the job-fit gaps of an application',
      description:
        'The latest job-fit analysis of one of your job applications: score, gaps (what the offer asks for that your profile does not show) and strengths. Free, read-only. Pass the job application id, or a Mi CV document id to use the job it is tailored to. Gaps compare the offer with your profile, not with the document, so some may already be in it. Ask the user which gaps they really have experience with before adding them with add_resume_item.',
      inputSchema: {
        jobApplicationId: z.string().min(1).max(64).optional(),
        documentId: z.string().min(1).max(64).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    (input) =>
      runTool(async () => {
        if (Boolean(input.jobApplicationId) === Boolean(input.documentId))
          return errorResult('Provide exactly one of jobApplicationId or documentId.');
        const client = userClient();
        let jobApplicationId = input.jobApplicationId;
        if (input.documentId) {
          const doc = await ownedDocument(client, input.documentId);
          if (!doc) return errorResult(NOT_FOUND);
          if (!doc.jobApplicationId)
            return errorResult('This document is not tied to a job application. Pass jobApplicationId instead.');
          jobApplicationId = doc.jobApplicationId;
        }
        const id = jobApplicationId as Id<'jobApplications'>;
        // Both queries are owner-scoped: another user's application reads as null.
        const [job, fit] = await Promise.all([
          client.query(api.jobApplications.getById, { id }),
          client.query(api.jobFitResults.getByJobApplication, { jobApplicationId: id }),
        ]);
        if (!job) return errorResult('Job application not found. Use list_my_job_applications to see yours.');
        if (!fit)
          return errorResult(
            'No job-fit analysis for this application yet. run_job_fit (uses your plan) returns the gaps directly but saves them on a new application; to tailor this document to it, call duplicate_resume_document with that jobApplicationId.',
          );
        return jsonResult({
          jobApplicationId: id,
          company: job.company,
          role: job.role,
          overallScore: fit.overallScore,
          recommendation: fit.recommendation,
          gaps: fit.gaps,
          strengths: fit.strengths,
          analyzedAt: new Date(fit.createdAt).toISOString(),
          nextTool: 'add_resume_item',
        });
      }),
  );

  server.registerTool(
    'update_resume_document',
    {
      title: 'Update sections of a Mi CV document',
      description:
        'Replace whole sections (header, summary, experiences, education, skills, languages, certifications, customSections) and/or rename the document. Free. Every section you send is marked as edited by you. For one field, prefer set_resume_document_field.',
      inputSchema: {
        id: z.string().min(1).max(64),
        title: z.string().min(1).max(L.title).optional(),
        patch: resumeContentPatchSchema.default({}),
      },
    },
    (input) =>
      runTool(async () => {
        const client = userClient();
        const doc = await ownedDocument(client, input.id);
        if (!doc) return errorResult(NOT_FOUND);
        const patch = Object.fromEntries(
          Object.entries(input.patch).filter(([, value]) => value !== undefined),
        ) as z.infer<typeof resumeContentPatchSchema>;
        if (!input.title && Object.keys(patch).length === 0) return errorResult('Nothing to update.');
        let userEditedPaths = doc.userEditedPaths;
        for (const key of Object.keys(patch)) userEditedPaths = markEdited(userEditedPaths, key);
        await client.mutation(api.resumeDocuments.updateSections, {
          id: doc._id,
          title: input.title,
          patch,
          userEditedPaths,
        });
        return jsonResult({ id: doc._id, updated: Object.keys(patch), title: input.title ?? doc.title });
      }),
  );

  server.registerTool(
    'duplicate_resume_document',
    {
      title: 'Duplicate a Mi CV document',
      description: 'Copy a document, e.g. to tailor it to one job application. Free. The copy remembers its original.',
      inputSchema: {
        id: z.string().min(1).max(64),
        title: z.string().min(1).max(L.title).optional(),
        jobApplicationId: z.string().min(1).max(64).optional(),
      },
    },
    (input) =>
      runTool(async () => {
        const id = await userClient().mutation(api.resumeDocuments.duplicate, {
          id: input.id as Id<'resumeDocuments'>,
          title: input.title,
          jobApplicationId: input.jobApplicationId as Id<'jobApplications'> | undefined,
        });
        return jsonResult({ id, nextTool: 'get_resume_document' });
      }),
  );

  server.registerTool(
    'import_legacy_resume',
    {
      title: 'Import an old resume builder result into Mi CV',
      description: 'Turn a run_resume_builder result into a Mi CV document. Free, idempotent per result.',
      inputSchema: { generatedResumeId: z.string().min(1).max(64), title: z.string().max(L.title).optional() },
    },
    (input) =>
      runTool(async () => {
        const id = await userClient().mutation(api.resumeDocuments.importFromGeneratedResume, {
          generatedResumeId: input.generatedResumeId as Id<'generatedResumes'>,
          title: input.title,
        });
        return jsonResult({ id, nextTool: 'get_resume_document' });
      }),
  );

  server.registerTool(
    'export_resume_document',
    {
      title: 'Export a Mi CV document as PDF or DOCX',
      description:
        "The ATS-ready file of a document: one column, real text, headings in its language. Free on every plan, like in the app; PDF exports share the app's per-user PDF limit (one at a time, a few per hour). Returns the file as a base64 resource.",
      inputSchema: { id: z.string().min(1).max(64), format: z.enum(['pdf', 'docx']).default('pdf') },
      annotations: { readOnlyHint: true },
    },
    (input) =>
      runAudited('export_resume_document', { id: input.id, format: input.format }, async () => {
        const client = userClient();
        const doc = await ownedDocument(client, input.id);
        if (!doc) return errorResult(NOT_FOUND);
        const content = resumeDocumentContentOf(doc);
        const base = `cv-${content.header.name || doc.title}`;
        const docLocale = (RESUME_DOCUMENT_LOCALES as readonly string[]).includes(doc.locale)
          ? (doc.locale as (typeof RESUME_DOCUMENT_LOCALES)[number])
          : 'es';
        // The same look and section order the user picked in the editor.
        const settings = { template: doc.template, careerLevel: doc.careerLevel };
        if (input.format === 'docx') {
          const blob = await buildResumeDocx(content, { title: doc.title, locale: docLocale, ...settings });
          return fileResult(doc._id, resumeDocxFilename(base), DOCX_MEDIA_TYPE, Buffer.from(await blob.arrayBuffer()));
        }
        // Loaded on use: the PDF pipeline is `server-only` and would refuse to
        // load in any non-server module graph that imports the tool registry.
        const [{ renderPdfToBuffer }, { createSafePdfFilename }] = await Promise.all([
          import('@/lib/pdf/renderer'),
          import('@/lib/pdf/request'),
        ]);
        // Same gates as /api/pdf: a blocked account cannot render, and one
        // render slot per user keeps the MCP from bypassing the web throttle.
        const entitlements = await client.query(api.billing.getMyEntitlements, {});
        if ('blocked' in entitlements && entitlements.blocked) return errorResult('This account cannot export PDFs.');
        const reservation = await client.mutation(api.aiUsageReservations.reservePdfRender, {});
        if (reservation.status === 'denied') {
          return errorResult(
            `PDF export limit reached. Try again after ${new Date(reservation.retryAt).toISOString()}.`,
          );
        }
        try {
          const buffer = await renderPdfToBuffer({
            kind: 'resumeDocument',
            filename: base,
            payload: { result: content, title: doc.title, locale: docLocale, ...settings },
          });
          return fileResult(doc._id, createSafePdfFilename(base, 'resumeDocument'), 'application/pdf', buffer);
        } finally {
          // The short reservation TTL is the recovery path if this release fails.
          await client
            .mutation(api.aiUsageReservations.releasePdfRender, { reservationId: reservation.reservationId })
            .catch(() => undefined);
        }
      }),
  );

  server.registerTool(
    'delete_resume_document',
    {
      title: 'Delete a Mi CV document',
      description:
        'Permanently delete one of your documents, including its contact details. Variants made from it are kept. Audited.',
      inputSchema: { id: z.string().min(1).max(64) },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      runDestructive('delete_resume_document', { id }, async () => {
        const client = userClient();
        const doc = await ownedDocument(client, id);
        if (!doc) return errorResult(NOT_FOUND);
        await client.mutation(api.resumeDocuments.remove, { id: doc._id });
        return jsonResult({ id: doc._id, deleted: true });
      }),
  );
}

/** A tool input may omit sections; the create mutation wants the full body. */
function completeContent(patch: z.infer<typeof resumeContentPatchSchema>): ResumeDocumentContent {
  return {
    header: patch.header ?? {},
    summary: patch.summary ?? '',
    experiences: patch.experiences ?? [],
    education: patch.education ?? [],
    skills: patch.skills ?? [],
    languages: patch.languages ?? [],
    certifications: patch.certifications ?? [],
    customSections: patch.customSections ?? [],
  };
}

function fileResult(id: string, filename: string, mimeType: string, bytes: Buffer): CallToolResult {
  return {
    content: [
      { type: 'text', text: JSON.stringify({ id, filename, mimeType, bytes: bytes.byteLength }) },
      {
        type: 'resource',
        resource: { uri: `toptech://resume-documents/${id}/${filename}`, mimeType, blob: bytes.toString('base64') },
      },
    ],
  };
}
