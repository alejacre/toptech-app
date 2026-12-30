// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every OpenAI request carries CVs, LinkedIn text, salaries or interview audio,
 * so nothing may be stored on OpenAI's side: each product file that sends a
 * request body to OpenAI sets `store: false`, and no code chains turns with
 * `previous_response_id` (that needs stored responses). Each one also obeys the
 * AI kill switch (`AI_DISABLED`, `src/lib/ai/kill-switch.ts`) so one env var
 * stops every paid call.
 */

const ROOT = resolve(__dirname, '../../../..');
const ROOTS = ['src', 'convex'];
/** Endpoints without a `store` parameter. Add one only with the reason. */
const NO_STORE_PARAM: Record<string, string> = {
  'convex/voiceInterviews.ts': 'POST /v1/realtime/calls/{id}/hangup has no body',
  'convex/lib/whisper.ts': '/v1/audio/transcriptions has no store parameter',
};

function sources(dir: string): string[] {
  return readdirSync(dir)
    .filter((entry) => entry !== 'node_modules' && entry !== '_generated')
    .flatMap((entry) => {
      const path = join(dir, entry);
      return statSync(path).isDirectory() ? sources(path) : [path];
    })
    .filter((path) => /\.(ts|tsx)$/.test(path) && !/\.(test|spec)\./.test(path));
}

/** Callers that make no paid call, so the kill switch does not gate them. Add one only with the reason. */
const NO_KILL_SWITCH: Record<string, string> = {
  'convex/voiceInterviews.ts': 'the hangup ends a running call: it costs nothing and must work with AI off',
};

const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const FILES = ROOTS.flatMap((root) => sources(join(ROOT, root))).map((path) => ({
  rel: relative(ROOT, path),
  code: stripComments(readFileSync(path, 'utf8')),
}));

describe('OpenAI data retention', () => {
  it('every file that calls OpenAI sets store: false', () => {
    const callers = FILES.filter((f) => f.code.includes('api.openai.com'));
    expect(callers.length).toBeGreaterThan(0);
    const missing = callers
      .filter((f) => !(f.rel in NO_STORE_PARAM))
      .filter((f) => !/store:\s*false/.test(f.code))
      .map((f) => f.rel);
    expect(missing).toEqual([]);
  });

  it('no code chains turns with previous_response_id', () => {
    expect(FILES.filter((f) => f.code.includes('previous_response_id')).map((f) => f.rel)).toEqual([]);
  });

  it('every file that calls OpenAI checks the AI kill switch', () => {
    const callers = FILES.filter((f) => f.code.includes('api.openai.com') && !(f.rel in NO_KILL_SWITCH));
    expect(callers.length).toBeGreaterThan(0);
    const missing = callers
      .filter(
        (f) =>
          !/import\s*\{[^}]*\b(assertAiEnabled|isAiDisabled)\b[^}]*\}\s*from\s*'[./@a-z/]*lib\/ai\/kill-switch'/.test(
            f.code,
          ) || !/\b(assertAiEnabled|isAiDisabled)\(\)/.test(f.code),
      )
      .map((f) => f.rel);
    expect(missing, 'call assertAiEnabled() or isAiDisabled() from the kill switch before the request').toEqual([]);
  });
});
