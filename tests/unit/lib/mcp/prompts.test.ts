import { describe, expect, it } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';
import { registerPrompts } from '@/lib/mcp/prompts';

type PromptResult = { messages: { content: { text: string } }[] };

function weeklyReportText(): string {
  const prompts = new Map<string, (args: Record<string, string>) => PromptResult>();
  registerPrompts({
    registerPrompt: (name: string, _config: unknown, handler: (args: Record<string, string>) => PromptResult) =>
      prompts.set(name, handler),
  } as unknown as McpServer);
  return prompts.get('weekly-report')!({}).messages[0].content.text;
}

describe('weekly-report prompt', () => {
  it('asks for a 7-day campaign window, since stats_acquisition defaults to 30 days', () => {
    const line = weeklyReportText()
      .split('\n')
      .find((text) => text.includes('stats_acquisition'));
    expect(line).toMatch(/stats_acquisition with days: 7/);
    expect(line).toMatch(/last 7 days/);
  });
});
