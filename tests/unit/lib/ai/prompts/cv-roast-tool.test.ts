// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CV_ROAST_TOOL } from '@/lib/ai/prompts/cv-roast-tool';

interface JsonSchema {
  type?: string;
  description?: string;
  additionalProperties?: boolean;
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  required?: string[];
}

function expectClosedObjects(schema: JsonSchema): void {
  if (schema.type === 'object') {
    expect(schema.additionalProperties).toBe(false);
    for (const requiredKey of schema.required ?? []) {
      expect(schema.properties).toHaveProperty(requiredKey);
    }
  }

  for (const child of Object.values(schema.properties ?? {})) {
    expectClosedObjects(child);
  }
  if (schema.items) expectClosedObjects(schema.items);
}

describe('CV_ROAST_TOOL', () => {
  it('uses strict structured output with recursively closed object schemas', () => {
    expect(CV_ROAST_TOOL.strict).toBe(true);
    expectClosedObjects(CV_ROAST_TOOL.input_schema as JsonSchema);
  });

  it('keeps source excerpts and quick-win labels optional', () => {
    const schema = CV_ROAST_TOOL.input_schema as JsonSchema;
    const sectionItem = schema.properties?.sections?.items;
    const quickWinItem = schema.properties?.quickWins?.items;

    expect(sectionItem?.required).toEqual(['name', 'score', 'verdict']);
    expect(sectionItem?.properties).toHaveProperty('current');
    expect(sectionItem?.properties).toHaveProperty('rewrite');
    expect(quickWinItem?.required).toEqual(['action', 'after', 'impact']);
    expect(quickWinItem?.properties).toHaveProperty('title');
    expect(quickWinItem?.properties).toHaveProperty('before');
  });

  it('does not teach the model to introduce placeholders in copy-ready examples', () => {
    expect(CV_ROAST_TOOL.description).not.toMatch(/\[[XY](?:%|€)?[^\]]*\]/u);
    const schema = CV_ROAST_TOOL.input_schema as JsonSchema;
    expect(schema.properties?.sections?.items?.properties?.rewrite?.description).toContain(
      'never include placeholders',
    );
    expect(schema.properties?.quickWins?.items?.properties?.after?.description).toContain('never include placeholders');
  });
});
