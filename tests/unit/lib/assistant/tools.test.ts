// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { McpServer } from '@modelcontextprotocol/server';

vi.mock('@/lib/mcp/user/convex-client', () => ({ getConvexUserClient: vi.fn() }));

import { registerUserFeatureTools } from '@/lib/mcp/user/tools';
import { classifyUserTool, followUpChoices, getAssistantTools, resultFile } from '@/lib/assistant/tools';
import { SAVED_CV_TOOLS } from '@/lib/assistant/saved-cv-tools';

function mcpToolNames(): string[] {
  const names: string[] = [];
  registerUserFeatureTools({ registerTool: (name: string) => names.push(name) } as unknown as McpServer);
  return names;
}

describe('assistant tools', () => {
  it('can use every user MCP tool, plus the saved-CV wrappers', () => {
    const tools = getAssistantTools();
    for (const name of [...mcpToolNames(), ...Object.keys(SAVED_CV_TOOLS)]) expect(tools.has(name)).toBe(true);
  });

  it('never lets the model run a tool that spends quota or writes', () => {
    const tools = [...getAssistantTools().values()];
    const autonomous = tools.filter((tool) => tool.mode === 'autonomous').map((tool) => tool.name);

    for (const name of autonomous) {
      expect(name === 'get_ai_job_result' || /^(list|get)_/.test(name)).toBe(true);
    }
    for (const tool of tools.filter((t) => /^run_/.test(t.name) && t.name !== 'run_mock_interview')) {
      expect(tool).toMatchObject({ mode: 'proposable', costsCredit: true });
    }
    // The mock interview is a voice call in the app: the tool only hands over the link.
    expect(getAssistantTools().get('run_mock_interview')).toMatchObject({ mode: 'proposable', costsCredit: false });
    // Mi CV: AI assists are billed, extracting the CV and edits are free, the export is a file for the person,
    // delete asks twice.
    const get = (name: string) => getAssistantTools().get(name);
    expect(get('extract_resume_document')).toMatchObject({ mode: 'proposable', costsCredit: false });
    expect(get('assist_resume_field')).toMatchObject({ mode: 'proposable', costsCredit: true });
    expect(get('set_resume_document_field')).toMatchObject({ mode: 'proposable', costsCredit: false });
    expect(get('export_resume_document')).toMatchObject({ mode: 'proposable', costsCredit: false });
    expect(get('delete_resume_document')).toMatchObject({ mode: 'proposable', destructive: true });
    expect(get('get_resume_document')).toMatchObject({ mode: 'autonomous' });
    // Modo candidatura: the assistant reads the plan freely; running a step stays a proposal.
    expect(get('get_application_workspace')).toMatchObject({ mode: 'autonomous', costsCredit: false });
    expect(get('update_job_application_status')).toMatchObject({ mode: 'proposable' });
    // Coaching ended (24/11/2026): no tool books a session with Laura.
    expect(getAssistantTools().has('request_coaching_session')).toBe(false);
  });

  it('asks twice before any delete, progress-sharing change or joining an organization', () => {
    const tools = [...getAssistantTools().values()];
    const confirmFirst = tools.filter((t) =>
      /^delete_|_organization_progress_sharing$|^accept_organization_invitation$/.test(t.name),
    );
    expect(confirmFirst.map((t) => t.name).sort()).toEqual([
      'accept_organization_invitation',
      'delete_job_application',
      'delete_resume_document',
      'delete_resume_material',
      'grant_organization_progress_sharing',
      'revoke_organization_progress_sharing',
    ]);
    for (const tool of confirmFirst) expect(tool).toMatchObject({ mode: 'proposable', destructive: true });
  });

  it('classifies a tool added later by its annotations, with no list to update', () => {
    // The shapes of the Mi CV tools.
    expect(
      classifyUserTool({
        name: 'get_job_fit_gaps',
        readOnly: true,
        destructive: false,
        description: 'Gaps of an application. Free, read-only.',
      }),
    ).toEqual({ mode: 'autonomous', costsCredit: false, destructive: false });
    expect(
      classifyUserTool({
        name: 'add_resume_item',
        readOnly: false,
        destructive: false,
        description: 'Append one new item. Free.',
      }),
    ).toEqual({ mode: 'proposable', costsCredit: false, destructive: false });
    // Unannotated and not declared free: a button with the cost warning.
    expect(
      classifyUserTool({
        name: 'run_something_new',
        readOnly: false,
        destructive: false,
        description: 'Counts one use.',
      }),
    ).toEqual({ mode: 'proposable', costsCredit: true, destructive: false });
  });
});

describe('followUpChoices', () => {
  it('turns delivered Mi CV rewrites into apply buttons', () => {
    const text = JSON.stringify({
      jobId: 'j1',
      status: 'completed',
      documentId: 'doc1',
      target: 'experiences.0.bullets.1',
      proposals: [
        { text: 'Cut p95 latency 40%', rationale: 'r' },
        { text: 'Led the migration', rationale: 'r' },
      ],
      nextTool: 'set_resume_document_field',
    });

    expect(followUpChoices(text)).toEqual([
      {
        tool: 'set_resume_document_field',
        input: { id: 'doc1', target: 'experiences.0.bullets.1', text: 'Cut p95 latency 40%', source: 'ai' },
        preview: 'Cut p95 latency 40%',
      },
      {
        tool: 'set_resume_document_field',
        input: { id: 'doc1', target: 'experiences.0.bullets.1', text: 'Led the migration', source: 'ai' },
        preview: 'Led the migration',
      },
    ]);
  });

  it('offers nothing for other results', () => {
    expect(followUpChoices('{"id":"r1","analysis":{}}')).toEqual([]);
    expect(followUpChoices('not json')).toEqual([]);
  });
});

describe('resultFile', () => {
  it('reads the exported file resource', () => {
    expect(
      resultFile({
        content: [
          { type: 'text', text: 'ok' },
          {
            type: 'resource',
            resource: {
              uri: 'toptech://resume-documents/doc1/CV%20Laura.pdf',
              mimeType: 'application/pdf',
              blob: 'JVBE',
            },
          },
        ],
      }),
    ).toEqual({ filename: 'CV Laura.pdf', mimeType: 'application/pdf', base64: 'JVBE' });
    expect(resultFile({ content: [{ type: 'text', text: '{}' }] })).toBeUndefined();
  });
});
