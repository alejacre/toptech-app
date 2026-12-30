import type { CallToolResult } from '@modelcontextprotocol/server';
import { getConvexUserClient } from '@/lib/mcp/user/convex-client';
import { executeUserTool, getUserToolRegistry, type UserToolDefinition } from '@/lib/mcp/user/tool-registry';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { needsContactRestore, redactContactData, restoreContactData } from './contact-privacy';
import { SAVED_CV_TOOLS, executeSavedCvTool, type SavedCvToolName } from './saved-cv-tools';
import type { AssistantToolSpec } from './agent';
import type { AssistantActionResult, AssistantChoice, AssistantFile } from './shared';

/**
 * Every user MCP tool, as the assistant may use it. The split is derived from
 * the registry's own annotations, never from a list of names, so a tool added
 * to `registerUserFeatureTools` reaches the assistant with the safe default:
 *
 * - `autonomous` (the model calls it during its turn): `readOnlyHint` tools,
 *   i.e. free reads of the user's own data;
 * - `proposable` (a button; runs only when the user clicks it): everything
 *   else, so every run_* that spends quota and every write or delete waits for
 *   the user, and the tool itself still checks ownership and charges quota.
 *
 * Two named exceptions, each narrowing or stating a reason the annotation
 * cannot express.
 */
const AUTONOMOUS_WRITES = new Set([
  // Idempotent handoff of a job the user already started; free, and the panel
  // and the model both need it to read a finished result.
  'get_ai_job_result',
  // The same handoff for the onboarding and job posting extraction jobs.
  'get_job_search_ai_result',
]);
const CLICK_ONLY_READS = new Set([
  // Read-only, but it returns a file for the person (and is audited), not text
  // the model can use.
  'export_resume_document',
]);

/** Tools say "Free" when they are; anything else may spend one use of the plan. */
const FREE = /\bFree\b/;

export function classifyUserTool(tool: Pick<UserToolDefinition, 'name' | 'readOnly' | 'destructive' | 'description'>) {
  const autonomous = AUTONOMOUS_WRITES.has(tool.name) || (tool.readOnly && !CLICK_ONLY_READS.has(tool.name));
  return {
    mode: autonomous ? ('autonomous' as const) : ('proposable' as const),
    costsCredit: !autonomous && !FREE.test(tool.description),
    destructive: tool.destructive,
  };
}

let cache: ReadonlyMap<string, AssistantToolSpec> | null = null;

/** The user MCP registry plus the assistant-only saved-CV wrappers, classified. */
export function getAssistantTools(): ReadonlyMap<string, AssistantToolSpec> {
  if (cache) return cache;
  const tools = new Map<string, AssistantToolSpec>();
  for (const tool of getUserToolRegistry().values()) {
    tools.set(tool.name, {
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      ...classifyUserTool(tool),
    });
  }
  for (const tool of Object.values(SAVED_CV_TOOLS)) {
    tools.set(tool.name, { ...tool, mode: 'proposable', costsCredit: true, destructive: false });
  }
  cache = tools;
  return tools;
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const MAX_CHOICES = 3;

/**
 * What the user can do next with a result, without another model turn: the
 * rewrites of an `assist_resume_field` job become "apply" buttons that write
 * through `set_resume_document_field` (source "ai"), as accepting one does in
 * the editor.
 */
function choicesFrom(body: Record<string, unknown>): AssistantChoice[] {
  if (body.nextTool !== 'set_resume_document_field') return [];
  const { documentId, target, proposals } = body;
  if (typeof documentId !== 'string' || typeof target !== 'string' || !Array.isArray(proposals)) return [];
  return proposals
    .flatMap((p) => (p && typeof (p as { text?: unknown }).text === 'string' ? [(p as { text: string }).text] : []))
    .slice(0, MAX_CHOICES)
    .map((text) => ({
      tool: 'set_resume_document_field',
      input: { id: documentId, target, text, source: 'ai' },
      preview: text,
    }));
}

/** The ids the panel needs (saved result, background job). */
function metaFrom(body: Record<string, unknown>): NonNullable<AssistantActionResult['meta']> {
  const pick = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : undefined);
  return {
    id: pick('id'),
    documentId: pick('documentId'),
    jobId: pick('jobId'),
    status: pick('status'),
    nextTool: pick('nextTool'),
  };
}

/**
 * A tool's full result text, parsed once (before any truncation): the handles
 * the panel needs and the follow-up choices it offers. Text that is not a JSON
 * object (an error message) has neither.
 */
export function readToolResult(text: string): { meta?: AssistantActionResult['meta']; choices: AssistantChoice[] } {
  const body = parseJson(text);
  return body ? { meta: metaFrom(body), choices: choicesFrom(body) } : { choices: [] };
}

/** The follow-up choices of a result (see `readToolResult`). */
export function followUpChoices(resultText: string): AssistantChoice[] {
  return readToolResult(resultText).choices;
}

/** The first file resource a tool returned (export_resume_document), if any. */
export function resultFile(result: CallToolResult): AssistantFile | undefined {
  for (const part of result.content) {
    if (part.type !== 'resource' || !('blob' in part.resource)) continue;
    const { uri, mimeType, blob } = part.resource;
    const filename = decodeURIComponent(uri.split('/').pop() ?? '') || 'document';
    return { filename, mimeType: mimeType ?? 'application/octet-stream', base64: blob };
  }
  return undefined;
}

/** The Mi CV document a tool call writes to, read as the user; null when it is not one of theirs. */
async function loadTargetDocument(userId: string, input: Record<string, unknown>) {
  const id = typeof input.id === 'string' ? input.id : typeof input.documentId === 'string' ? input.documentId : null;
  if (!id) return null;
  try {
    const doc = await getConvexUserClient(userId).query(api.resumeDocuments.getById, {
      id: id as Id<'resumeDocuments'>,
    });
    return (doc as Record<string, unknown> | null) ?? null;
  } catch {
    // Not a Mi CV document id (e.g. a job application): nothing to restore from.
    return null;
  }
}

/**
 * The one door between the assistant model and the user's tools, used by the
 * chat turn and by clicked actions alike: contact placeholders the model wrote
 * are restored from the target document (or the call is refused), and every
 * text the tool returns is redacted before it can reach the model.
 */
export async function runAssistantTool(userId: string, name: string, input: unknown): Promise<CallToolResult> {
  let prepared = input;
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const record = input as Record<string, unknown>;
    if (needsContactRestore(record)) {
      const restored = restoreContactData(record, await loadTargetDocument(userId, record));
      if ('error' in restored) return { content: [{ type: 'text', text: restored.error }], isError: true };
      prepared = restored.input;
    }
  }
  const result =
    name in SAVED_CV_TOOLS
      ? await executeSavedCvTool(userId, name as SavedCvToolName, prepared)
      : await executeUserTool(userId, name, prepared);
  return {
    ...result,
    content: result.content.map((part) =>
      part.type === 'text' ? { ...part, text: redactContactData(part.text) } : part,
    ),
  };
}
