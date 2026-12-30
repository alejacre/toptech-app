// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { RESUME_BUILDER_TOOL } from '@/lib/ai/prompts/resume-builder-tool';

describe('RESUME_BUILDER_TOOL', () => {
  it('uses strict structured output with closed object schemas', () => {
    const schema = RESUME_BUILDER_TOOL.input_schema as unknown as {
      additionalProperties?: boolean;
      properties?: Record<string, unknown>;
    };

    expect(RESUME_BUILDER_TOOL.strict).toBe(true);
    expect(schema.additionalProperties).toBe(false);

    const sections = schema.properties?.sections;
    expect(sections).toMatchObject({
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
      },
    });
  });

  it('requires copy-ready sections and forward-looking tips', () => {
    const schema = RESUME_BUILDER_TOOL.input_schema as unknown as {
      properties: {
        sections: {
          items: {
            properties: {
              improvedText: { description: string };
              tips: { description: string };
            };
          };
        };
      };
    };
    const properties = schema.properties.sections.items.properties;

    expect(properties.improvedText.description).toMatch(/copy-ready/iu);
    expect(properties.improvedText.description).toMatch(/impossible dates/iu);
    expect(properties.tips.description).toMatch(/forward-looking/iu);
  });
});
