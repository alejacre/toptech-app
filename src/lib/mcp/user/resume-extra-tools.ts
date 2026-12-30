import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { ConvexHttpClient } from 'convex/browser';
import { jsonResult, errorResult, runTool, runDestructive } from '../tool-helpers';
import { billedJobFinalizer } from './job-finalizers';
import { buildResumeAssistJobParams, buildResumeQuestionsJobParams, type AiJobParams } from '@/lib/ai/client';
import { loadResumeAssistContext, loadResumeQuestionsContext } from '@/lib/api/resume-assist-context';
import { assistTargetSchema } from '@/lib/resume/assist-target';
import { RESUME_DOCUMENT_LOCALES } from '@/lib/validations/resume-document';
import { api } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';
import { RESUME_DOCUMENT_LIMITS, RESUME_MATERIAL_LIMITS } from '../../../../convex/lib/resumeDocumentValidators';

/**
 * Mi CV extras and the mock interview detail over the user MCP. Every call
 * runs as the token's own user through the impersonating client, so the
 * Convex functions' auth, ownership and caps apply unchanged:
 *
 * - `ask_resume_questions` / `answer_resume_questions` are the page's
 *   "questions, then rewrite": the same `resumeQuestions` job and the same
 *   prepaid `resumeAssist` rewrite as `/api/resume/questions` and
 *   `/api/resume/assist`, built by the same loaders
 *   (`lib/api/resume-assist-context.ts`). `aiJobs.create` checks the
 *   `resumeBuilder` quota for the questions and verifies the prepaid link for
 *   the rewrite, so the pair counts one Mi CV assist, as in the app.
 * - "Mi material" (`resumeMaterials.*`) and document settings
 *   (`resumeDocuments.updateSettings`) are free, as in the app.
 * - `get_mock_interview` is the web's detail view, read-only.
 */

/** What the job result handoff needs to report a questions job (stored as `mcpContext`). */
export const resumeExtraMcpContextSchema = z.discriminatedUnion('feature', [
  z.object({
    version: z.literal(1),
    feature: z.literal('resumeQuestions'),
    documentId: z.string(),
    target: z.string(),
  }),
]);
type ResumeExtraMcpContext = z.infer<typeof resumeExtraMcpContextSchema>;

export const resumeExtraFinalizers = [
  billedJobFinalizer<ResumeExtraMcpContext>({
    jobType: 'resumeQuestions',
    startedBy: ['ask_resume_questions'],
    contextSchema: resumeExtraMcpContextSchema,
    // The questions are only shown; the rewrite that uses the answers is prepaid by this job.
    complete: async (job, context, result, { jobId }) => {
      const { questions } = result as { questions?: unknown[] };
      return {
        resultId: job.mcpResultId ?? context.documentId,
        response: {
          questionsJobId: jobId,
          documentId: context.documentId,
          target: context.target,
          questions: questions ?? [],
          nextTool: 'answer_resume_questions',
        },
      };
    },
  }),
];

/** The rewrite reuses the Mi CV assist handoff (see resume-document-tools.ts). */
interface ResumeAssistMcpContext {
  version: 1;
  feature: 'resumeAssist';
  documentId: string;
  target: string;
  kind: 'improve' | 'tailor';
}

export interface ResumeExtraToolDeps {
  userClient: () => ConvexHttpClient;
  /** Enqueue a job through `aiJobs.create` and return the poll handle. */
  enqueue: (
    client: ConvexHttpClient,
    jobType: 'resumeQuestions' | 'resumeAssist',
    params: AiJobParams,
    context: ResumeExtraMcpContext | ResumeAssistMcpContext,
  ) => Promise<CallToolResult>;
}

const locale = z.enum(RESUME_DOCUMENT_LOCALES).default('es');
const id = z.string().min(1).max(64);
const target = assistTargetSchema.describe('Field path, e.g. experiences.0.bullets.2 (see get_resume_document).');

const CONTEXT_ERRORS = {
  document_not_found: 'Resume document not found. Use list_my_resume_documents to see yours.',
  field_not_found: 'Field not found or empty in this document. Check the path with get_resume_document.',
  questions_not_found: 'Questions job not found. Use the questionsJobId returned by get_ai_job_result.',
} as const;

/** Internal fields of a mock interview row the detail never needs. */
const HIDDEN_INTERVIEW_FIELDS = [
  '_creationTime',
  'userId',
  'email',
  'audioStorageId',
  'aiJobId',
  'voiceSessionId',
] as const;

export function registerResumeExtraTools(server: McpServer, deps: ResumeExtraToolDeps): void {
  registerResumeQuestionTools(server, deps);
  registerResumeMaterialTools(server, deps);
  registerResumeSettingsTool(server, deps);
  registerMockInterviewDetail(server, deps);
}

function registerResumeQuestionTools(server: McpServer, { userClient, enqueue }: ResumeExtraToolDeps): void {
  server.registerTool(
    'ask_resume_questions',
    {
      title: 'Ask questions before rewriting a Mi CV field',
      description:
        'Up to 3 short questions about one field of a Mi CV document (figures, scope, tools, result) whose answers would make it much stronger, with suggested answers from your "Mi material" when it has them. Counts one Mi CV assist of your plan; the rewrite that uses the answers (answer_resume_questions) is then free. Returns a jobId; poll get_ai_job_result for the questions.',
      inputSchema: { documentId: id, target, locale },
    },
    (input) =>
      runTool(async () => {
        const client = userClient();
        const context = await loadResumeQuestionsContext({ convex: client }, input);
        if (!context.ok) return errorResult(CONTEXT_ERRORS[context.code]);
        return enqueue(
          client,
          'resumeQuestions',
          buildResumeQuestionsJobParams(context.input, context.documentId, input.locale),
          { version: 1, feature: 'resumeQuestions', documentId: context.documentId, target: input.target },
        );
      }),
  );

  server.registerTool(
    'answer_resume_questions',
    {
      title: 'Rewrite a Mi CV field with your answers',
      description:
        'Rewrite the field asked about by ask_resume_questions, grounded on your answers. Free: the questions job already paid this assist (one rewrite at a time, a few attempts). Only answers to questions that job asked are used. Nothing is written to the document: poll get_ai_job_result for the proposals, then apply one with set_resume_document_field (source "ai").',
      inputSchema: {
        documentId: id,
        target,
        questionsJobId: id.describe('The questionsJobId returned by get_ai_job_result.'),
        answers: z
          .array(
            z.object({
              question: z.string().trim().min(1).max(200).describe('The question exactly as it was asked.'),
              answer: z.string().trim().min(1).max(300),
            }),
          )
          .max(3)
          .default([]),
        kind: z.enum(['improve', 'tailor']).default('improve').describe('"tailor" steers toward a job application.'),
        jobApplicationId: id.optional().describe('For "tailor": the job to target (defaults to the document\'s).'),
        locale,
      },
    },
    (input) =>
      runTool(async () => {
        const client = userClient();
        const context = await loadResumeAssistContext({ convex: client }, input);
        if (!context.ok) return errorResult(CONTEXT_ERRORS[context.code]);
        return enqueue(
          client,
          'resumeAssist',
          buildResumeAssistJobParams(context.input, context.documentId, input.locale, context.prepaidByJobId),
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
}

function registerResumeMaterialTools(server: McpServer, { userClient }: ResumeExtraToolDeps): void {
  server.registerTool(
    'list_my_resume_materials',
    {
      title: 'List my "Mi material"',
      description:
        'Your own documents kept as text (old CVs, project write-ups, notes) that the Mi CV assists draw real facts from: title, format, size and a short preview. Read-only, free.',
      annotations: { readOnlyHint: true },
    },
    () => runTool(async () => jsonResult(await userClient().query(api.resumeMaterials.listMine, {}))),
  );

  server.registerTool(
    'add_resume_material',
    {
      title: 'Add a "Mi material" document',
      description: `Save one of your own documents as text (an old CV, a project write-up, a README, notes) so the Mi CV assists can use its facts. Free. At most ${RESUME_MATERIAL_LIMITS.items} documents and ${RESUME_MATERIAL_LIMITS.chars} characters each; the same document twice is kept once. Returns its id.`,
      inputSchema: {
        title: z.string().max(RESUME_MATERIAL_LIMITS.title),
        format: z.enum(['pdf', 'docx', 'md', 'txt', 'note']).default('note').describe('Where the text came from.'),
        text: z.string().trim().min(1).max(RESUME_MATERIAL_LIMITS.chars),
      },
    },
    (input) =>
      runTool(async () => {
        const materialId = await userClient().mutation(api.resumeMaterials.add, input);
        return jsonResult({ id: materialId });
      }),
  );

  server.registerTool(
    'delete_resume_material',
    {
      title: 'Delete a "Mi material" document',
      description: 'Delete one of your "Mi material" documents (list_my_resume_materials). Free.',
      inputSchema: { id },
      annotations: { destructiveHint: true },
    },
    (input) =>
      runDestructive('delete_resume_material', { id: input.id }, async () => {
        await userClient().mutation(api.resumeMaterials.remove, { id: input.id as Id<'resumeMaterials'> });
        return jsonResult({ id: input.id, deleted: true });
      }),
  );
}

function registerResumeSettingsTool(server: McpServer, { userClient }: ResumeExtraToolDeps): void {
  server.registerTool(
    'update_resume_document_settings',
    {
      title: 'Change Mi CV document settings',
      description:
        'Settings of a Mi CV document outside the CV body: the target role, the career level (student, experienced, switcher: orders the sections) and the export template (classic, modern). Send only what changes. Free.',
      inputSchema: {
        id,
        targetRole: z.string().max(RESUME_DOCUMENT_LIMITS.targetRole).optional(),
        careerLevel: z.enum(['student', 'experienced', 'switcher']).optional(),
        template: z.enum(['classic', 'modern']).optional(),
      },
    },
    (input) =>
      runTool(async () => {
        const { id: documentId, ...settings } = input;
        const changes = Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined));
        if (Object.keys(changes).length === 0) {
          return errorResult('Nothing to change: send targetRole, careerLevel or template.');
        }
        await userClient().mutation(api.resumeDocuments.updateSettings, {
          id: documentId as Id<'resumeDocuments'>,
          ...changes,
        });
        return jsonResult({ id: documentId, updated: Object.keys(changes) });
      }),
  );
}

function registerMockInterviewDetail(server: McpServer, { userClient }: ResumeExtraToolDeps): void {
  server.registerTool(
    'get_mock_interview',
    {
      title: 'Get one of my mock interviews',
      description:
        'One of your mock interviews (list_my_mock_interviews) with its full feedback: scores, what to improve, the improved answer, action items and, for voice interviews, the transcript and coach tips. Read-only, free.',
      inputSchema: { id },
      annotations: { readOnlyHint: true },
    },
    (input) =>
      runTool(async () => {
        // getById is owner-scoped: another user's interview reads as not found.
        const interview = await userClient().query(api.mockInterviews.getById, {
          id: input.id as Id<'mockInterviews'>,
        });
        if (!interview) return errorResult('Mock interview not found. Use list_my_mock_interviews to see yours.');
        const { _id, ...rest } = interview as Record<string, unknown> & { _id: string };
        for (const field of HIDDEN_INTERVIEW_FIELDS) delete rest[field];
        return jsonResult({ id: _id, ...rest });
      }),
  );
}
