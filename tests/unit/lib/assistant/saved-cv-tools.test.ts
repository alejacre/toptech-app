// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/mcp/user/convex-client', () => ({ getConvexUserClient: vi.fn(() => client) }));
const executeUserTool = vi.hoisted(() => vi.fn(async () => ({ content: [{ type: 'text' as const, text: '{}' }] })));
vi.mock('@/lib/mcp/user/tool-registry', () => ({ executeUserTool }));

import { executeSavedCvTool } from '@/lib/assistant/saved-cv-tools';

describe('run_cv_roast_from_saved', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reuses a previous roast CV text without the model ever seeing it', async () => {
    client.query.mockResolvedValue({ cvContent: 'Full CV text' });
    await executeSavedCvTool('user_1', 'run_cv_roast_from_saved', {
      source: { type: 'cvRoast', id: 'roast1' },
      targetRole: 'SDE',
    });
    expect(executeUserTool).toHaveBeenCalledWith('user_1', 'run_cv_roast', {
      cvContent: 'Full CV text',
      targetRole: 'SDE',
      brutalityLevel: 'brutal',
      locale: 'es',
    });
  });

  it('refuses a CV the user does not own (the query returns null) without running anything', async () => {
    client.query.mockResolvedValue(null);
    const result = await executeSavedCvTool('user_1', 'run_cv_roast_from_saved', {
      source: { type: 'resumeDocument', id: 'doc_of_someone_else' },
    });
    expect(result.isError).toBe(true);
    expect(executeUserTool).not.toHaveBeenCalled();
  });
});
