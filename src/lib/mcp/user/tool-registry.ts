import { z } from 'zod';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { contextForPrincipal, runWithContext } from '../request-context';
import { USER_SCOPE } from '../roles';
import { registerUserFeatureTools } from './tools';

/**
 * The `user`-scope MCP tools as plain data, so the in-app assistant runs exactly
 * the code `/api/mcp` runs. The registry is built by handing
 * `registerUserFeatureTools` a collector instead of a real McpServer: there is
 * one definition per tool, and the MCP route is untouched.
 */
export interface UserToolDefinition {
  name: string;
  title?: string;
  description: string;
  inputSchema: z.ZodObject;
  readOnly: boolean;
  /** `destructiveHint`: the web app asks for confirmation before this one. */
  destructive: boolean;
  handler: (input: Record<string, unknown>) => Promise<CallToolResult>;
}

interface ToolConfig {
  title?: string;
  description?: string;
  inputSchema?: z.ZodRawShape | z.ZodObject;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

let registry: ReadonlyMap<string, UserToolDefinition> | null = null;

export function getUserToolRegistry(): ReadonlyMap<string, UserToolDefinition> {
  if (registry) return registry;
  const tools = new Map<string, UserToolDefinition>();
  const collector = {
    registerTool(name: string, config: ToolConfig, handler: UserToolDefinition['handler']) {
      const schema = config.inputSchema;
      tools.set(name, {
        name,
        title: config.title,
        description: config.description ?? config.title ?? name,
        inputSchema: schema instanceof z.ZodObject ? schema : z.object(schema ?? {}),
        readOnly: config.annotations?.readOnlyHint === true,
        destructive: config.annotations?.destructiveHint === true,
        handler,
      });
    },
  };
  registerUserFeatureTools(collector as unknown as McpServer);
  registry = tools;
  return tools;
}

/**
 * Run one registered tool as `userId`, with the same input validation (and
 * defaults) the MCP transport applies and the same per-request user context the
 * handlers read their impersonating client from. Quota is charged by the tool
 * itself, exactly as over MCP.
 */
export async function executeUserTool(userId: string, name: string, input: unknown): Promise<CallToolResult> {
  const tool = getUserToolRegistry().get(name);
  if (!tool) return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
  const parsed = tool.inputSchema.safeParse(input ?? {});
  if (!parsed.success) {
    return { content: [{ type: 'text', text: `Invalid input: ${z.prettifyError(parsed.error)}` }], isError: true };
  }
  return runWithContext(contextForPrincipal({ userId, scopes: new Set([USER_SCOPE]) }), () =>
    tool.handler(parsed.data as Record<string, unknown>),
  );
}

/** The text a tool returned, joined. */
export function toolResultText(result: CallToolResult): string {
  return result.content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}
