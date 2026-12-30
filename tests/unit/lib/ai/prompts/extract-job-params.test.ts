// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildExtractJobParams } from '@/lib/ai/client';

describe('extract job params', () => {
  const params = buildExtractJobParams({ content: 'Nuestro cliente busca Data Analyst. 2.000 €/mes.' });
  const tool = JSON.parse(params.toolDefinition) as {
    input_schema: { properties: Record<string, { type: unknown; enum?: unknown[] }> };
  };

  it('lets company be null instead of forcing an invented name', () => {
    expect(tool.input_schema.properties.company.type).toEqual(['string', 'null']);
    expect(params.systemPrompt).toMatch(/Never invent, describe or guess a company/);
  });

  it('asks for currency and pay period without converting amounts', () => {
    expect(tool.input_schema.properties.salaryCurrency).toBeDefined();
    expect(tool.input_schema.properties.salaryPeriod.enum).toEqual(['annual', 'monthly', 'daily', 'hourly', null]);
    expect(params.systemPrompt).toMatch(/Never convert between periods or currencies/);
  });

  it('fences the posting text', () => {
    expect(JSON.parse(params.userMessage)[0].text).toMatch(
      /<JOB_POSTING>\n[\s\S]*Nuestro cliente[\s\S]*\n<\/JOB_POSTING>/,
    );
  });
});
