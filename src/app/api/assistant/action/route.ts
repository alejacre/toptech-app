import { NextRequest, NextResponse } from 'next/server';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { createServerErrorResponse, createValidationErrorResponse } from '@/lib/api/utils';
import { RATE_LIMITS } from '@/lib/constants/api';
import { requireAssistantUser } from '@/lib/assistant/server';
import { ASSISTANT_CONTENT_LIMIT, assistantActionSchema, type AssistantActionResult } from '@/lib/assistant/shared';
import { toolResultText } from '@/lib/mcp/user/tool-registry';
import { getAssistantTools, readToolResult, resultFile, runAssistantTool } from '@/lib/assistant/tools';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Runs one action the user clicked in the assistant panel, through the same
 * user MCP tool code as /api/mcp: the tool re-validates its input, checks
 * ownership and charges its own feature quota. Any tool the assistant knows is
 * accepted (src/lib/assistant/tools.ts: the user MCP tools plus the saved-CV
 * wrappers); the click is the confirmation the model's turn never gives.
 */
async function handler(request: NextRequest, auth: AuthContext): Promise<Response> {
  const gate = await requireAssistantUser(auth);
  if ('response' in gate) return gate.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return createValidationErrorResponse('Invalid JSON');
  }
  const parsed = assistantActionSchema.safeParse(body);
  if (!parsed.success) return createValidationErrorResponse(parsed.error.issues[0]?.message);

  try {
    const { tool, input } = parsed.data;
    if (!getAssistantTools().has(tool)) return createValidationErrorResponse('Unknown tool');
    // The text goes back into the conversation, so it is redacted like any tool result.
    const result = await runAssistantTool(gate.userId, tool, input);
    const text = toolResultText(result);
    const ok = result.isError !== true;
    const read = readToolResult(text);
    const choices = ok ? read.choices : [];
    const file = ok ? resultFile(result) : undefined;
    return NextResponse.json<AssistantActionResult>({
      ok,
      text: text.slice(0, ASSISTANT_CONTENT_LIMIT),
      meta: read.meta,
      ...(choices.length > 0 && { choices }),
      ...(file && { file }),
    });
  } catch (error) {
    return createServerErrorResponse(error, 'Error al ejecutar la acción');
  }
}

export const POST = withRateLimit(withAuth(handler), RATE_LIMITS.assistant);
