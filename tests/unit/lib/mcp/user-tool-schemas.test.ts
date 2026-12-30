// @vitest-environment node
/**
 * The input contract of every `user`-scope MCP tool, as the JSON Schema a
 * client receives. Tool names and input schemas are a public contract (MCP
 * clients and the in-app assistant call them by name): a refactor must leave
 * this snapshot unchanged, and a deliberate change updates it in review.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { getUserToolRegistry } from '@/lib/mcp/user/tool-registry';

describe('user MCP tool input schemas', () => {
  it('match the published contract', () => {
    const contract = Object.fromEntries(
      [...getUserToolRegistry().values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((tool) => [
          tool.name,
          {
            readOnly: tool.readOnly,
            destructive: tool.destructive,
            input: z.toJSONSchema(tool.inputSchema, { io: 'input' }),
          },
        ]),
    );
    expect(contract).toMatchSnapshot();
  });
});
