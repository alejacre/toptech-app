import { z } from 'zod';
import { LOCALES } from '@/i18n/locales';
import { TOOLS } from '@/lib/tool-catalogue';

/**
 * Contract shared by the assistant panel and its two routes. Kept free of
 * server imports so the client bundle can use it.
 */

/**
 * Which tools the assistant may run on its own and which it may only propose is
 * derived server-side from the user MCP registry (src/lib/assistant/tools.ts),
 * so a tool added to the user MCP reaches the assistant without editing a list.
 */

/** In-app pages a proposal may link to: every tool and journey step, plus the app's own pages. */
const ASSISTANT_PAGES: ReadonlySet<string> = new Set([
  '/job-search',
  '/roadmap',
  '/applications',
  '/profile',
  '/organizations',
  ...TOOLS.map((tool) => tool.href),
]);

/** "Modo candidatura" of one application. */
const WORKSPACE_PAGE = new RegExp(`^/(?:(?:${LOCALES.join('|')})/)?applications/([a-z0-9]{1,64})$`, 'i');

/** The application id of a "Modo candidatura" path, if it is one. */
export function applicationIdFromPath(pathname: string): string | null {
  return WORKSPACE_PAGE.exec(pathname)?.[1] ?? null;
}

const RESULT_TOOLS = TOOLS.filter((tool) => tool.resultHref);

/** A saved result: /cv-roast/<id>, /salary/<id>, … */
const RESULT_PAGE = new RegExp(`^(?:${RESULT_TOOLS.map((tool) => tool.href).join('|')})/[a-z0-9]{1,64}$`, 'i');

/** Where a finished tool's saved result opens, keyed by assistant tool (the catalogue's `resultTools`). */
export const RESULT_PAGES: Readonly<Record<string, string>> = Object.fromEntries(
  RESULT_TOOLS.flatMap((tool) => (tool.resultTools ?? []).map((name) => [name, tool.href])),
);

/**
 * Accept only a known page, an optional `jobId` query and the candidaturas
 * anchor, so a model-written link can never leave the app or carry other state.
 */
export function isSafeAssistantHref(href: string): boolean {
  if (!href.startsWith('/') || href.startsWith('//')) return false;
  let url: URL;
  try {
    url = new URL(href, 'https://toptech.invalid');
  } catch {
    return false;
  }
  if (url.origin !== 'https://toptech.invalid') return false;
  if (!ASSISTANT_PAGES.has(url.pathname) && !RESULT_PAGE.test(url.pathname) && !WORKSPACE_PAGE.test(url.pathname)) {
    return false;
  }
  for (const [key, value] of url.searchParams) {
    if (key !== 'jobId' || !/^[a-z0-9]{1,64}$/i.test(value)) return false;
  }
  return url.hash === '' || url.hash === '#candidaturas';
}

export interface AssistantRunProposal {
  id: string;
  kind: 'run_tool';
  label: string;
  tool: string;
  input: Record<string, unknown>;
  /** The tool does not say it is free: it may spend one use of the plan. */
  costsCredit?: boolean;
  /** Irreversible (e.g. deleting a Mi CV document): the panel asks twice. */
  destructive?: boolean;
  /** The text it would write, when it writes one (a CV field or item). */
  preview?: string;
}

export type AssistantProposal = AssistantRunProposal | { id: string; kind: 'open_page'; label: string; href: string };

const ASSISTANT_LOCALES = LOCALES;

/** Longest message the routes accept; the panel cuts what it sends and stores to it. */
export const ASSISTANT_CONTENT_LIMIT = 4000;
/** Most messages one turn may carry. */
const ASSISTANT_MAX_MESSAGES = 30;
/** Messages the panel keeps and sends: the recent conversation, under the route's maximum. */
export const ASSISTANT_HISTORY_LIMIT = 20;

const assistantMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(ASSISTANT_CONTENT_LIMIT),
});
export type AssistantMessage = z.infer<typeof assistantMessageSchema>;

export const assistantRequestSchema = z.object({
  messages: z
    .array(assistantMessageSchema)
    .min(1)
    .max(ASSISTANT_MAX_MESSAGES)
    .refine((messages) => messages.at(-1)?.role === 'user', 'The last message must be from the user'),
  locale: z.enum(ASSISTANT_LOCALES).default('es'),
  page: z.object({
    pathname: z.string().max(200),
    jobId: z.string().max(64).optional(),
  }),
});
export type AssistantRequest = z.infer<typeof assistantRequestSchema>;

export interface AssistantReply {
  reply: string;
  proposals: AssistantProposal[];
}

export const assistantActionSchema = z.object({
  // Checked against the server-side assistant tools; the panel also polls get_ai_job_result.
  tool: z.string().min(1).max(64),
  input: z.record(z.string(), z.unknown()),
});

/** A follow-up the panel offers after a result, e.g. applying one Mi CV rewrite. */
export interface AssistantChoice {
  tool: string;
  input: Record<string, unknown>;
  preview: string;
}

/** A file a tool returned (a Mi CV export), for the panel to download. */
export interface AssistantFile {
  filename: string;
  mimeType: string;
  base64: string;
}

export interface AssistantActionResult {
  ok: boolean;
  /** The tool's JSON/text result, truncated, for the conversation. */
  text: string;
  /** Handles read from the full result before truncation. */
  meta?: { id?: string; documentId?: string; jobId?: string; status?: string; nextTool?: string };
  choices?: AssistantChoice[];
  file?: AssistantFile;
}

/** How a clicked action or a background job ended, as the conversation records it. */
export type ToolResultOutcome =
  'Action started' | 'Action completed' | 'Action failed' | 'Job completed' | 'Job failed';

/**
 * The assistant message that records a clicked action or a finished job, so the
 * model can follow up: `[<outcome>: <label> (<tool>)] <result text>`. The text
 * can carry third-party content (a job posting, a CV), so the agent fences it
 * as data on replay through `parseToolResultMessage`; both sides read this one format.
 */
export function formatToolResultMessage(outcome: ToolResultOutcome, label: string, tool: string, text: string): string {
  return `[${outcome}: ${label} (${tool})] ${text}`.slice(0, ASSISTANT_CONTENT_LIMIT);
}

const TOOL_RESULT_MESSAGE = /^(\[(?:Action|Job) (?:started|completed|failed): [\s\S]*?\([a-z_]+\)\])\s?([\s\S]*)$/u;

/** The header and result text of a `formatToolResultMessage` message; null for any other text. */
export function parseToolResultMessage(content: string): { header: string; text: string } | null {
  const match = content.match(TOOL_RESULT_MESSAGE);
  return match ? { header: match[1], text: match[2] } : null;
}
