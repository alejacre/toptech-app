import { NextRequest, NextResponse } from 'next/server';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { createServerErrorResponse, createValidationErrorResponse } from '@/lib/api/utils';
import { RATE_LIMITS } from '@/lib/constants/api';
import { runAssistant } from '@/lib/assistant/agent';
import { buildAssistantInstructions } from '@/lib/assistant/instructions';
import { requireAssistantUser } from '@/lib/assistant/server';
import { assistantRequestSchema, type AssistantReply } from '@/lib/assistant/shared';
import { getAssistantTools, runAssistantTool } from '@/lib/assistant/tools';
import { toolResultText } from '@/lib/mcp/user/tool-registry';
import { AI_DISABLED_CODE, isAiDisabled } from '@/lib/ai/kill-switch';
import { aiRefusalMessage } from '@/lib/ai/refusal-copy';
import { api } from '../../../../convex/_generated/api';

export const runtime = 'nodejs';
export const maxDuration = 60;

async function handler(request: NextRequest, auth: AuthContext): Promise<Response> {
  const gate = await requireAssistantUser(auth);
  if ('response' in gate) return gate.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return createValidationErrorResponse('Invalid JSON');
  }
  if (isAiDisabled()) {
    // Before validation, so even a malformed turn gets the pause message, in its locale when it sent one.
    const locale = (body as { locale?: unknown } | null)?.locale;
    return NextResponse.json(
      {
        success: false,
        code: AI_DISABLED_CODE,
        error: aiRefusalMessage(AI_DISABLED_CODE, typeof locale === 'string' ? locale : undefined),
      },
      { status: 503 },
    );
  }
  const parsed = assistantRequestSchema.safeParse(body);
  if (!parsed.success) return createValidationErrorResponse(parsed.error.issues[0]?.message);
  const { messages, locale, page } = parsed.data;

  // Every round's tokens, recorded in the AI spend ledger whatever the outcome.
  const usage = { inputTokens: 0, outputTokens: 0 };
  try {
    const state = await auth.convex.query(api.assistant.getMyState, {});
    if (!state) return NextResponse.json({ success: false, error: 'No autorizado' }, { status: 401 });

    const result = await runAssistant({
      instructions: buildAssistantInstructions({ locale, page, state, now: Date.now() }),
      messages,
      tools: getAssistantTools(),
      // Autonomous tools are registry reads; runAssistant never runs a proposable one.
      runAutonomousTool: async (name, input) => toolResultText(await runAssistantTool(gate.userId, name, input)),
      onUsage: (round) => {
        usage.inputTokens += round.inputTokens;
        usage.outputTokens += round.outputTokens;
      },
    });
    return NextResponse.json<AssistantReply>(result);
  } catch (error) {
    return createServerErrorResponse(error, 'Error del asistente', locale);
  } finally {
    await recordAssistantSpend(auth, usage);
  }
}

/** Best effort: a ledger write failure must not fail the user's turn, but it is logged. */
async function recordAssistantSpend(auth: AuthContext, usage: { inputTokens: number; outputTokens: number }) {
  if (usage.inputTokens === 0 && usage.outputTokens === 0) return;
  try {
    await auth.convex.mutation(api.aiSpend.recordServerUsage, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      source: 'assistant',
      ...usage,
    });
  } catch (error) {
    console.error('[assistant] AI spend not recorded', error instanceof Error ? error.message : error);
  }
}

export const POST = withRateLimit(withAuth(handler), RATE_LIMITS.assistant);
