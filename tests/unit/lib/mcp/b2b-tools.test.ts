// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../convex/_generated/api', () => ({
  api: {
    b2bMcp: {
      listVisibleCohorts: 'b2bMcp:listVisibleCohorts',
      listStudentsForCohort: 'b2bMcp:listStudentsForCohort',
      getStudentProgress: 'b2bMcp:getStudentProgress',
    },
  },
}));

const fakeClient = {
  query: vi.fn(),
  mutation: vi.fn(),
};

const coordinator = {
  userId: () => 'coordinator_123',
  userClient: () => fakeClient as never,
  overRouteBudget: async () => false,
};

import { registerB2bTools } from '@/lib/mcp/b2b/tools';

type Handler = (input: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;

function collectTools() {
  const tools = new Map<string, { config: { annotations?: { readOnlyHint?: boolean } }; handler: Handler }>();
  const server = {
    registerTool: (name: string, config: { annotations?: { readOnlyHint?: boolean } }, handler: Handler) =>
      tools.set(name, { config, handler }),
  } as never;
  registerB2bTools(server, coordinator);
  return tools;
}

beforeEach(() => {
  fakeClient.query.mockReset();
  fakeClient.mutation.mockReset();
});

describe('B2B MCP tools', () => {
  it('registers only the three read-only coordinator tools', () => {
    const tools = collectTools();
    expect([...tools.keys()]).toEqual(['list_visible_cohorts', 'list_cohort_students', 'get_student_progress']);
    expect([...tools.values()].every(({ config }) => config.annotations?.readOnlyHint === true)).toBe(true);
  });

  it('passes only bounded resource ids and limits to Convex', async () => {
    fakeClient.query.mockResolvedValue([]);
    fakeClient.mutation.mockResolvedValue({ students: [] });
    const tools = collectTools();

    await tools.get('list_visible_cohorts')!.handler({ limit: 25, cursor: 'cohort-cursor' });
    await tools.get('list_cohort_students')!.handler({ cohortId: 'cohort_1', limit: 25, cursor: 'student-cursor' });
    await tools.get('get_student_progress')!.handler({ enrollmentId: 'enrollment_1' });

    expect(fakeClient.query).toHaveBeenCalledWith('b2bMcp:listVisibleCohorts', {
      limit: 25,
      cursor: 'cohort-cursor',
    });
    expect(fakeClient.mutation).toHaveBeenCalledWith('b2bMcp:listStudentsForCohort', {
      cohortId: 'cohort_1',
      limit: 25,
      cursor: 'student-cursor',
    });
    expect(fakeClient.mutation).toHaveBeenCalledWith('b2bMcp:getStudentProgress', {
      enrollmentId: 'enrollment_1',
    });
  });
});
