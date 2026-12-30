import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { createGitHubIssue, GITHUB_ISSUES_REPOSITORY } from '../github-client';
import { getRequestContext } from '../request-context';
import { jsonResult, runDestructive } from '../tool-helpers';

function requireAdminMcpRequest(): void {
  if (getRequestContext()?.role !== 'admin') {
    throw new Error('Administrator access is required to create GitHub issues.');
  }
}

export function registerGitHubTools(server: McpServer): void {
  server.registerTool(
    'github_create_issue',
    {
      title: 'Create TOPTECH GitHub issue',
      description:
        'Create an issue in the fixed your-org/toptech repository. Available only to TOPTECH administrators.',
      inputSchema: {
        title: z.string().trim().min(1).max(256).describe('Concise issue title.'),
        body: z.string().max(65_536).optional().describe('Optional Markdown issue description.'),
        labels: z
          .array(z.string().trim().min(1).max(50))
          .max(10)
          .optional()
          .describe('Optional existing GitHub label names (maximum 10).'),
      },
      annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    ({ title, body, labels }) => {
      const normalizedLabels = labels ? [...new Set(labels.map((label) => label.trim()))] : undefined;
      const auditSummary = {
        repository: GITHUB_ISSUES_REPOSITORY,
        titleLength: title.trim().length,
        bodyLength: body?.length ?? 0,
        labelCount: normalizedLabels?.length ?? 0,
      };

      return runDestructive('github_create_issue', auditSummary, async () => {
        requireAdminMcpRequest();
        return jsonResult(
          await createGitHubIssue({
            title: title.trim(),
            ...(body === undefined ? {} : { body }),
            ...(normalizedLabels === undefined ? {} : { labels: normalizedLabels }),
          }),
        );
      });
    },
  );
}
