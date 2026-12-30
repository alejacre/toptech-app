import { z } from 'zod';
import { MODELS_BY_TIER } from '@/lib/constants/ai-models';
import { AI_DISABLED_CODE, isAiDisabled } from '@/lib/ai/kill-switch';
import { wrapUserContent } from '@/lib/ai/utils/sanitize';
import {
  isSafeAssistantHref,
  parseToolResultMessage,
  type AssistantMessage,
  type AssistantProposal,
  type AssistantReply,
} from './shared';

/**
 * Multi-turn loop for the in-app assistant on the OpenAI Responses API.
 *
 * Hand-rolled fetch, like convex/lib/providers/openai.ts and
 * src/lib/ai/text-completion.ts. The model sees two kinds of tool (the split
 * is src/lib/assistant/tools.ts):
 *   - `autonomous` tools run immediately (free reads, idempotent handoffs);
 *   - `propose_action` records a button for a `proposable` tool and NEVER runs anything.
 * Every request sets `store: false`: the conversation carries CV
 * text and career data, which must not be kept at OpenAI. So the loop is
 * stateless: each round replays the conversation, every output item of the
 * previous rounds (function calls and reasoning items) and the tool outputs,
 * instead of chaining with `previous_response_id`, which needs stored
 * responses. A replayed reasoning item is only usable with its
 * `encrypted_content` (the server keeps nothing to look the id up), so every
 * request asks for it with `include: ['reasoning.encrypted_content']`, the
 * documented stateless pattern, rather than relying on the API returning it
 * by default. After `maxToolRounds` the model is forced to answer in text.
 */

/** The free-tier model from the shared registry, so a tier move cannot leave the assistant behind. */
export const ASSISTANT_MODEL = MODELS_BY_TIER.haiku;
export const MAX_TOOL_ROUNDS = 4;
const MAX_OUTPUT_TOKENS = 2000;
const CALL_TIMEOUT_MS = 20_000;
/** Whole-turn budget, under the route's 60 s maxDuration. */
const TURN_BUDGET_MS = 50_000;
/** Below this much budget left, ask for the final text instead of another tool round. */
const FINAL_CALL_RESERVE_MS = 12_000;
/** Room for a whole Mi CV document (get_resume_document) so edits target real paths. */
const TOOL_OUTPUT_LIMIT = 16_000;
const PREVIEW_LIMIT = 300;

export interface AssistantToolSpec {
  name: string;
  description: string;
  inputSchema: z.ZodObject;
  /** `autonomous`: the model runs it in its turn. `proposable`: only a button the user clicks. */
  mode: 'autonomous' | 'proposable';
  costsCredit?: boolean;
  destructive?: boolean;
}

export interface RunAssistantOptions {
  instructions: string;
  messages: AssistantMessage[];
  /** Every tool the assistant knows, with its mode (schemas validate proposals). */
  tools: ReadonlyMap<string, AssistantToolSpec>;
  /** Execute an autonomous tool as the signed-in user and return its text. */
  runAutonomousTool: (name: string, input: unknown) => Promise<string>;
  model?: string;
  maxToolRounds?: number;
  /** Called after every OpenAI round with the tokens it billed, so a failed turn still reports what it spent. */
  onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void;
}

interface ResponsesOutputItem {
  [key: string]: unknown;
  type?: string;
  name?: string;
  arguments?: string;
  call_id?: string;
  content?: Array<{ type?: string; text?: string }>;
}

interface ResponsesBody {
  id?: string;
  error?: { message?: string; type?: string };
  output?: ResponsesOutputItem[];
  output_text?: string;
  usage?: { input_tokens?: number; output_tokens?: number };
}

const proposeActionArgs = z.object({
  kind: z.enum(['run_tool', 'open_page']),
  label: z.string().min(1).max(80),
  tool: z.string().optional(),
  input: z.record(z.string(), z.unknown()).optional(),
  href: z.string().optional(),
});

function toolsIn(tools: ReadonlyMap<string, AssistantToolSpec>, mode: AssistantToolSpec['mode']): AssistantToolSpec[] {
  return [...tools.values()].filter((spec) => spec.mode === mode);
}

function describeProposableTools(tools: ReadonlyMap<string, AssistantToolSpec>): string {
  return toolsIn(tools, 'proposable')
    .map(
      (spec) =>
        `- ${spec.name}: ${spec.description}\n  input schema: ${JSON.stringify(z.toJSONSchema(spec.inputSchema))}`,
    )
    .join('\n');
}

function buildOpenAiTools(tools: ReadonlyMap<string, AssistantToolSpec>) {
  const autonomous = toolsIn(tools, 'autonomous').map((spec) => ({
    type: 'function',
    name: spec.name,
    description: spec.description,
    parameters: z.toJSONSchema(spec.inputSchema),
    strict: false,
  }));
  return [
    ...autonomous,
    {
      type: 'function',
      name: 'propose_action',
      description: [
        'Show the user a button. Nothing runs now: a run_tool action only runs if the user clicks it, and it may spend one of their credits.',
        'Use kind "open_page" with an in-app href (e.g. "/mock-interview?jobId=<id>") to send them to a tool page,',
        'or kind "run_tool" with one of these tools and an input matching its schema:',
        describeProposableTools(tools),
      ].join('\n'),
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['run_tool', 'open_page'] },
          label: { type: 'string', description: 'Short button text in the user language, e.g. "Mark as applied".' },
          tool: { type: 'string', enum: toolsIn(tools, 'proposable').map((spec) => spec.name) },
          input: { type: 'object', description: 'Tool input (run_tool only).' },
          href: { type: 'string', description: 'In-app path (open_page only).' },
        },
        required: ['kind', 'label'],
      },
      strict: false,
    },
  ];
}

/** Validate a proposal; returns the proposal or the error the model should fix. */
function parseProposal(
  rawArgs: unknown,
  tools: ReadonlyMap<string, AssistantToolSpec>,
  id: string,
): AssistantProposal | { error: string } {
  const args = proposeActionArgs.safeParse(rawArgs);
  if (!args.success) return { error: `Invalid propose_action arguments: ${z.prettifyError(args.error)}` };
  const { kind, label, tool, input, href } = args.data;

  if (kind === 'open_page') {
    if (!href || !isSafeAssistantHref(href)) return { error: `href must be one of the in-app pages; got ${href}` };
    return { id, kind, label, href };
  }

  const spec = tool ? tools.get(tool) : undefined;
  if (!spec || spec.mode !== 'proposable') {
    return {
      error: `tool must be one of: ${toolsIn(tools, 'proposable')
        .map((s) => s.name)
        .join(', ')}`,
    };
  }
  const parsed = spec.inputSchema.safeParse(input ?? {});
  if (!parsed.success) return { error: `Invalid input for ${spec.name}: ${z.prettifyError(parsed.error)}` };
  const text = (input ?? {}).text;
  return {
    id,
    kind,
    label,
    tool: spec.name,
    input: input ?? {},
    ...(spec.costsCredit && { costsCredit: true }),
    ...(spec.destructive && { destructive: true }),
    ...(typeof text === 'string' && text.trim() && { preview: text.slice(0, PREVIEW_LIMIT) }),
  };
}

async function createResponse(body: Record<string, unknown>, timeoutMs: number): Promise<ResponsesBody> {
  if (isAiDisabled()) throw new Error(AI_DISABLED_CODE);
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is not set');
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const parsed = (await res.json()) as ResponsesBody;
  if (parsed.error) throw new Error(`OpenAI ${res.status}: ${parsed.error.message ?? 'unknown error'}`);
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
  return parsed;
}

function outputText(body: ResponsesBody): string {
  if (body.output_text) return body.output_text;
  return (body.output ?? [])
    .filter((item) => item.type === 'message')
    .flatMap((item) => item.content ?? [])
    .filter((part) => part.type === 'output_text' && part.text)
    .map((part) => part.text)
    .join('\n');
}

function parseArguments(raw: string | undefined): unknown {
  try {
    return JSON.parse(raw ?? '{}');
  } catch {
    return null;
  }
}

export function fenceToolResultMessage(role: string, content: string): string {
  if (role !== 'assistant') return content;
  const message = parseToolResultMessage(content);
  // Always fenced: the history comes from the client and is never stored fenced.
  if (!message) return content;
  return `${message.header}\n${wrapUserContent(message.text, 'TOOL_RESULT')}`;
}

export async function runAssistant(options: RunAssistantOptions): Promise<AssistantReply> {
  const { instructions, messages, tools, runAutonomousTool } = options;
  const model = options.model ?? ASSISTANT_MODEL;
  const maxToolRounds = options.maxToolRounds ?? MAX_TOOL_ROUNDS;
  const openAiTools = buildOpenAiTools(tools);
  const proposals: AssistantProposal[] = [];

  // The whole turn so far, replayed on every round because nothing is stored.
  const input: unknown[] = messages.map((m) => ({ role: m.role, content: fenceToolResultMessage(m.role, m.content) }));
  const deadline = Date.now() + TURN_BUDGET_MS;

  for (let round = 0; ; round += 1) {
    const remaining = deadline - Date.now();
    const forceText = round >= maxToolRounds || remaining < FINAL_CALL_RESERVE_MS;
    const response = await createResponse(
      {
        model,
        instructions,
        input,
        tools: openAiTools,
        tool_choice: forceText ? 'none' : 'auto',
        max_output_tokens: MAX_OUTPUT_TOKENS,
        store: false,
        include: ['reasoning.encrypted_content'],
      },
      Math.max(1_000, Math.min(CALL_TIMEOUT_MS, remaining)),
    );
    options.onUsage?.({
      inputTokens: response.usage?.input_tokens ?? 0,
      outputTokens: response.usage?.output_tokens ?? 0,
    });

    const calls = (response.output ?? []).filter((item) => item.type === 'function_call');
    if (forceText || calls.length === 0) {
      return { reply: outputText(response).trim(), proposals };
    }

    const outputs: unknown[] = [];
    for (const call of calls) {
      const args = parseArguments(call.arguments);
      let output: string;
      if (call.name === 'propose_action') {
        const proposal = parseProposal(args, tools, `p${proposals.length + 1}`);
        if ('error' in proposal) {
          output = proposal.error;
        } else {
          proposals.push(proposal);
          output = 'Shown to the user as a button. It has NOT run: it only runs if they click it.';
        }
      } else if (tools.get(call.name ?? '')?.mode === 'autonomous') {
        // Tool results carry third-party text (job postings, CVs): fence them as
        // data so a pasted posting cannot steer the assistant.
        output = wrapUserContent(
          (await runAutonomousTool(call.name!, args)).slice(0, TOOL_OUTPUT_LIMIT),
          'TOOL_RESULT',
        );
      } else {
        output = `Unknown tool ${call.name}. Use propose_action for anything that costs a credit or changes data.`;
      }
      outputs.push({ type: 'function_call_output', call_id: call.call_id, output });
    }

    input.push(...(response.output ?? []), ...outputs);
  }
}
