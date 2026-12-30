import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { getConvexUserClient } from '@/lib/mcp/user/convex-client';
import { executeUserTool } from '@/lib/mcp/user/tool-registry';
import { loadCvText, type CvSource } from '@/lib/resume/cv-source';
import { BRUTALITY_LEVELS } from '@/lib/constants/form-options';
import { LOCALES } from '@/i18n/locales';
import type { Id } from '../../../convex/_generated/dataModel';

/**
 * Assistant-only wrappers that let the user run a tool on a CV already saved in
 * TOPTECH instead of pasting it. The CV text is read on the server, as the user,
 * and never passes through the model; the wrapped user MCP tool then validates,
 * charges and persists exactly as over /api/mcp.
 */

const cvSource = z.object({
  type: z.enum(['resumeDocument', 'cvRoast']),
  id: z.string().min(1).max(64),
});

const runCvRoastFromSavedSchema = z.object({
  source: cvSource.describe('A "Mi CV" document id, or a previous CV roast id whose CV text is reused.'),
  brutalityLevel: z.enum(BRUTALITY_LEVELS).default('brutal'),
  targetRole: z.string().max(200).optional(),
  company: z.string().max(200).optional(),
  jobDescription: z.string().max(10000).optional(),
  locale: z.enum(LOCALES).default('es'),
});

export const SAVED_CV_TOOLS = {
  run_cv_roast_from_saved: {
    name: 'run_cv_roast_from_saved',
    description:
      'CV Roast (ATS score, section rewrites, quick wins) on a CV the user already has in TOPTECH: a Mi CV document or the CV of a previous roast. Counts one `cvRoast` use. Prefer this over asking the user to upload or paste their CV.',
    inputSchema: runCvRoastFromSavedSchema,
  },
} as const;

export type SavedCvToolName = keyof typeof SAVED_CV_TOOLS;

function errorResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

function savedCvSource(source: z.infer<typeof cvSource>): CvSource {
  return source.type === 'resumeDocument'
    ? { kind: 'resume', id: source.id as Id<'resumeDocuments'> }
    : { kind: 'roast', id: source.id as Id<'cvRoasts'> };
}

export async function executeSavedCvTool(
  userId: string,
  name: SavedCvToolName,
  input: unknown,
): Promise<CallToolResult> {
  if (name !== 'run_cv_roast_from_saved') return errorResult(`Unknown tool: ${name}`);
  const parsed = runCvRoastFromSavedSchema.safeParse(input ?? {});
  if (!parsed.success) return errorResult(`Invalid input: ${z.prettifyError(parsed.error)}`);
  const { source, ...rest } = parsed.data;
  let cvContent: string | null;
  try {
    cvContent = await loadCvText(getConvexUserClient(userId), savedCvSource(source));
  } catch {
    cvContent = null;
  }
  if (!cvContent?.trim()) return errorResult('That CV was not found or is empty.');
  return executeUserTool(userId, 'run_cv_roast', { cvContent, ...rest });
}
