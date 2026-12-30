import { createElement, useEffect } from 'react';
import { act, fireEvent, renderHook, screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserWithCredits } from '@/components/admin/details/users/types';
import { renderWithIntl } from '../landing/intl-harness';

// Each Convex function gets its own stable spy, keyed by name; the paginated
// users query returns whatever list a test puts in `users`, in the load state
// it puts in `loadStatus` (every batch loaded unless a test says otherwise).
// The server search answers each search text from `searchResults` (unanswered
// when a text has no entry) and records the args it was called with.
const convex = vi.hoisted(() => ({
  users: undefined as UserWithCredits[] | undefined,
  searchResults: {} as Record<string, { users: UserWithCredits[]; hasMore: boolean }>,
  searchCalls: [] as unknown[],
  loadStatus: 'Exhausted' as 'CanLoadMore' | 'LoadingMore' | 'Exhausted',
  loadMore: vi.fn(),
  paginatedCalls: [] as Array<{ name: string; args: unknown; options: unknown }>,
  mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
  action: vi.fn(),
}));

vi.mock('convex/react', () => ({
  usePaginatedQuery: (ref: unknown, args: unknown, options: unknown) => {
    const name = getFunctionName(ref as never);
    convex.paginatedCalls.push({ name, args, options });
    if (name !== 'admin:getUsersWithCredits') throw new Error(`unexpected paginated query ${name}`);
    return convex.users === undefined
      ? { results: [], status: 'LoadingFirstPage', isLoading: true, loadMore: convex.loadMore }
      : { results: convex.users, status: convex.loadStatus, isLoading: false, loadMore: convex.loadMore };
  },
  useQuery: (ref: unknown, args: unknown) => {
    if (getFunctionName(ref as never) !== 'admin:searchUsersWithCredits') return undefined;
    convex.searchCalls.push(args);
    return args === 'skip' ? undefined : convex.searchResults[(args as { search: string }).search];
  },
  useMutation: (ref: unknown) => (convex.mutations[getFunctionName(ref as never)] ??= vi.fn()),
  useConvex: () => ({ action: convex.action }),
}));
vi.mock('@/lib/admin/student-progress-csv', () => ({ downloadStudentProgressCsv: vi.fn() }));
// The page tests read the shipped copy: the count, the checkbox labels, the cap hint.
vi.mock('next-intl', async (importOriginal) => importOriginal());

import { downloadStudentProgressCsv } from '@/lib/admin/student-progress-csv';
import { useUsersAdmin } from '@/components/admin/details/users/use-users-admin';
import { UsersDetail } from '@/components/admin/details/users-detail';

type Hook = ReturnType<typeof useUsersAdmin>;

function user(n: number, overrides: Partial<UserWithCredits> = {}): UserWithCredits {
  const free = { used: 0, limit: null };
  return {
    id: `u${n}` as UserWithCredits['id'],
    email: `user${n}@example.com`,
    createdAt: n,
    newsletterStatus: 'active',
    isBlocked: false,
    isWhitelisted: false,
    credits: {
      cvRoast: free,
      salary: free,
      linkedin: free,
      mockInterview: free,
      coverLetter: free,
      resumeBuilder: free,
      jobFit: free,
      selfMapping: free,
    },
    ...overrides,
  };
}

// u1..u<count>. The list shows the newest first, 15 per page, so 20 accounts
// put u20..u6 on page 1 and u5..u1 on page 2.
function accounts(count: number, overrides: (n: number) => Partial<UserWithCredits> = () => ({})) {
  return Array.from({ length: count }, (_, i) => user(i + 1, overrides(i + 1)));
}

// u3 and u4 are the only blocked accounts.
const USERS = [user(1), user(2, { isTester: true }), user(3, { isBlocked: true }), user(4, { isBlocked: true })];

function mutation(name: string) {
  return (convex.mutations[name] ??= vi.fn());
}

const bulkCalls = () => mutation('newsletter:bulkSubscribe').mock.calls.map(([args]) => args);
const exportCalls = () => convex.action.mock.calls.map(([, args]) => args);

function setup(users: UserWithCredits[] = USERS) {
  convex.users = users;
  return renderHook(() => useUsersAdmin());
}

// Like setup, plus every committed render in order: what the admin had on screen.
function setupRecordingCommits(users: UserWithCredits[] = USERS) {
  const commits: Hook[] = [];
  convex.users = users;
  const hook = renderHook(() => {
    const h = useUsersAdmin();
    useEffect(() => {
      commits.push(h);
    });
    return h;
  });
  return { ...hook, commits };
}

beforeEach(() => {
  for (const name of Object.keys(convex.mutations)) delete convex.mutations[name];
  convex.action.mockReset();
  convex.loadMore.mockReset();
  convex.loadStatus = 'Exhausted';
  convex.paginatedCalls.length = 0;
  convex.searchResults = {};
  convex.searchCalls.length = 0;
});

describe('useUsersAdmin selection', () => {
  // u20 is the only account not blocked and u19 the only email without "user",
  // so the blocked filter plus the search "user" match u18..u1: u18..u4 on
  // page 1, u3..u1 on page 2.
  const NARROWED = accounts(20, (n) => ({
    isBlocked: n !== 20,
    ...(n === 19 && { email: 'staff19@example.com' }),
  }));

  // Ticks u20 and u19, narrows the list so neither matches, then ticks u18 on
  // page 1 and u2 on page 2.
  function selectOnBothPagesOfANarrowedList() {
    const { result } = setup(NARROWED);
    act(() => {
      result.current.handleSelect('u20');
      result.current.handleSelect('u19');
    });
    act(() => {
      result.current.setStatusFilter('blocked');
      result.current.setSearchQuery('user');
    });
    act(() => result.current.handleSelect('u18'));
    act(() => result.current.setCurrentPage(2));
    act(() => result.current.handleSelect('u2'));
    expect(result.current.paginatedUsers.map((u) => u.id)).toEqual(['u3', 'u2', 'u1']);
    return result;
  }

  it.each([
    {
      action: 'bulk subscribe',
      run: (h: Hook) => h.handleBulkSubscribe(),
      sent: bulkCalls,
      expected: [{ emails: ['user18@example.com', 'user2@example.com'], action: 'subscribe' }],
    },
    {
      action: 'bulk unsubscribe',
      run: (h: Hook) => h.handleBulkUnsubscribe(),
      sent: bulkCalls,
      expected: [{ emails: ['user18@example.com', 'user2@example.com'], action: 'unsubscribe' }],
    },
    {
      action: 'progress export',
      run: (h: Hook) => h.handleExportProgress(),
      sent: exportCalls,
      expected: [{ userIds: ['u18', 'u2'] }],
    },
  ])(
    'a $action sends the selected users matching the search and status from every page, in list order',
    async ({ run, sent, expected }) => {
      convex.action.mockResolvedValueOnce({ rows: [] });
      const result = selectOnBothPagesOfANarrowedList();
      expect(result.current.selectedCount).toBe(2);

      await act(() => run(result.current));

      expect(sent()).toEqual(expected);
    },
  );

  it.each([
    { change: 'search', apply: (h: Hook) => h.setSearchQuery('user3'), undo: (h: Hook) => h.setSearchQuery('') },
    {
      change: 'status filter',
      apply: (h: Hook) => h.setStatusFilter('subscribed'),
      undo: (h: Hook) => h.setStatusFilter('all'),
    },
  ])('a new $change starts the selection over, so no hidden tick comes back', async ({ apply, undo }) => {
    convex.action.mockResolvedValue({ rows: [] });
    const { result } = setup(accounts(20));
    act(() => result.current.handleSelect('u20'));
    act(() => result.current.setCurrentPage(2));
    act(() => {
      result.current.handleSelect('u5');
      result.current.handleSelect('u3');
    });

    act(() => apply(result.current));
    expect(result.current.selectedCount).toBe(0);
    act(() => result.current.handleSelect('u3'));

    act(() => undo(result.current));
    expect(result.current.selectedCount).toBe(0);
    act(() => result.current.handleSelect('u5'));
    await act(() => result.current.handleExportProgress());

    expect(exportCalls()).toEqual([{ userIds: ['u5'] }]);
  });

  it('leaves out a selected account that a live update moves out of the filter', async () => {
    const { result, rerender } = setup();
    act(() => result.current.setStatusFilter('blocked'));
    act(() => {
      result.current.handleSelect('u3');
      result.current.handleSelect('u4');
    });

    // Unblocked from its detail: it leaves the "blocked" view.
    convex.users = USERS.map((u) => (u.id === 'u3' ? { ...u, isBlocked: false } : u));
    rerender();

    expect(result.current.filteredUsers.map((u) => u.id)).toEqual(['u4']);
    expect(result.current.selectedCount).toBe(1);
    expect(result.current.allSelected).toBe(true);
    await act(() => result.current.handleBulkUnsubscribe());
    expect(bulkCalls()).toEqual([{ emails: ['user4@example.com'], action: 'unsubscribe' }]);
  });

  it('clears the selection only after a bulk subscribe succeeds', async () => {
    const { result } = setup();
    act(() => result.current.handleSelect('u1'));
    mutation('newsletter:bulkSubscribe').mockRejectedValueOnce(new Error('rate limited'));

    await act(() => result.current.handleBulkSubscribe());
    expect(result.current.selectedIds).toEqual(new Set(['u1']));
    expect(result.current.isBulkProcessing).toBe(false);
    expect(result.current.actionError).toBe('bulk');

    await act(() => result.current.handleBulkSubscribe());
    expect(mutation('newsletter:bulkSubscribe')).toHaveBeenLastCalledWith({
      emails: ['user1@example.com'],
      action: 'subscribe',
    });
    expect(result.current.selectedIds).toEqual(new Set());
    expect(result.current.actionError).toBeNull();
  });

  it.each([
    ['search', (h: Hook) => h.setSearchQuery('user1')],
    ['status filter', (h: Hook) => h.setStatusFilter('blocked')],
    ['sort', (h: Hook) => h.setSortOption('oldest')],
  ])('goes back to the first page when the %s changes', (_case, change) => {
    const { result } = setup(accounts(50));
    act(() => result.current.setCurrentPage(3));
    expect(result.current.currentPage).toBe(3);

    act(() => change(result.current));

    expect(result.current.currentPage).toBe(1);
  });

  // Filtering and sorting every admin user is the costly step; a tick must not redo it.
  it('does not refilter or resort the users when only the selection changes', () => {
    const { result } = setup(accounts(20));
    const before = result.current;

    act(() => result.current.handleSelect('u20'));

    expect(result.current.selectedCount).toBe(1);
    expect(result.current.filteredUsers).toBe(before.filteredUsers);
    expect(result.current.paginatedUsers).toBe(before.paginatedUsers);
  });
});

describe('useUsersAdmin selection while a narrower search renders', () => {
  // The search is deferred: typing first commits the new query over the old,
  // broader list, and only then the narrowed list. A select-all clicked in that
  // window ticks every row of the broader list.
  function selectAllBeforeTheNarrowedListLands() {
    const { result, commits } = setupRecordingCommits();
    act(() => result.current.setSearchQuery('user3'));

    const stale = commits.find((h) => h.searchQuery === 'user3' && h.filteredUsers.length === USERS.length);
    expect(stale, 'the broader list is still on screen right after typing').toBeDefined();
    act(() => stale!.handleSelectAll());

    expect(result.current.filteredUsers.map((u) => u.id)).toEqual(['u3']);
    return result;
  }

  it.each([
    {
      action: 'bulk unsubscribe',
      run: (h: Hook) => h.handleBulkUnsubscribe(),
      sent: bulkCalls,
      expected: [{ emails: ['user3@example.com'], action: 'unsubscribe' }],
    },
    {
      action: 'bulk subscribe',
      run: (h: Hook) => h.handleBulkSubscribe(),
      sent: bulkCalls,
      expected: [{ emails: ['user3@example.com'], action: 'subscribe' }],
    },
    {
      action: 'progress export',
      run: (h: Hook) => h.handleExportProgress(),
      sent: exportCalls,
      expected: [{ userIds: ['u3'] }],
    },
  ])('a $action reaches only the accounts the list shows', async ({ run, sent, expected }) => {
    convex.action.mockResolvedValueOnce({ rows: [] });
    const result = selectAllBeforeTheNarrowedListLands();

    await act(() => run(result.current));

    expect(sent()).toEqual(expected);
  });

  it('counts the shown rows only and checks the header to match', () => {
    const result = selectAllBeforeTheNarrowedListLands();

    expect(result.current.selectedCount).toBe(1);
    expect(result.current.allSelected).toBe(true);
  });
});

describe('useUsersAdmin single-user actions', () => {
  it('saves each limit under its own field for the open user', async () => {
    const { result } = setup();
    act(() => result.current.handleOpenDetail(USERS[1]));

    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.handleSaveLimits({
        cvRoast: 5,
        salary: null,
        linkedin: 1,
        mockInterview: 2,
        coverLetter: 3,
        resumeBuilder: 4,
      });
    });
    expect(saved).toBe(true);

    expect(mutation('admin:updateUserLimits')).toHaveBeenCalledWith({
      userId: 'u2',
      cvRoastLimit: 5,
      salaryLimit: null,
      linkedinLimit: 1,
      mockInterviewLimit: 2,
      coverLetterLimit: 3,
      resumeBuilderLimit: 4,
    });
    expect(result.current.isSavingLimits).toBe(false);
    expect(result.current.actionError).toBeNull();
  });

  it('reports a failed limits save and clears the notice on the next attempt', async () => {
    const { result } = setup();
    act(() => result.current.handleOpenDetail(USERS[1]));
    mutation('admin:updateUserLimits').mockRejectedValueOnce(new Error('forbidden'));
    const limits = { cvRoast: 5, salary: null, linkedin: 1, mockInterview: 2, coverLetter: 3, resumeBuilder: 4 };

    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.handleSaveLimits(limits);
    });
    expect(saved).toBe(false);
    expect(result.current.actionError).toBe('limits');
    expect(result.current.isSavingLimits).toBe(false);

    await act(async () => {
      saved = await result.current.handleSaveLimits(limits);
    });
    expect(saved).toBe(true);
    expect(result.current.actionError).toBeNull();
  });

  it.each([
    {
      toggle: 'block',
      target: USERS[2],
      name: 'admin:setUserBlocked',
      run: (h: Hook, u: UserWithCredits) => h.handleToggleBlock(u),
      busy: (h: Hook) => h.blockingId,
      args: { userId: 'u3', isBlocked: false },
    },
    {
      toggle: 'admin',
      target: USERS[0],
      name: 'users:setAdmin',
      run: (h: Hook, u: UserWithCredits) => h.handleToggleAdmin(u),
      busy: (h: Hook) => h.adminToggleId,
      args: { email: 'user1@example.com', isAdmin: true },
    },
    {
      toggle: 'tester',
      target: USERS[1],
      name: 'users:setTester',
      run: (h: Hook, u: UserWithCredits) => h.handleToggleTester(u),
      busy: (h: Hook) => h.testerToggleId,
      args: { email: 'user2@example.com', isTester: false },
    },
  ])(
    'sends the flipped $toggle flag, reports the failure and frees the row',
    async ({ target, name, run, busy, args }) => {
      const { result } = setup();
      let fail!: (error: Error) => void;
      mutation(name).mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));

      let pending!: Promise<void>;
      act(() => {
        pending = run(result.current, target);
      });
      expect(busy(result.current)).toBe(target.id);

      await act(async () => {
        fail(new Error('forbidden'));
        await pending;
      });
      expect(mutation(name)).toHaveBeenCalledWith(args);
      expect(busy(result.current)).toBeNull();
      expect(result.current.actionError).toBe('toggle');
    },
  );

  it('falls back to the last page that still exists when a live update shrinks the list', () => {
    const { result, rerender } = setup(accounts(20));
    act(() => result.current.setCurrentPage(2));
    expect(result.current.paginatedUsers.map((u) => u.id)).toEqual(['u5', 'u4', 'u3', 'u2', 'u1']);

    // u1..u5 are deleted elsewhere: page 2 no longer exists.
    convex.users = accounts(20).slice(5);
    rerender();

    expect(result.current.totalPages).toBe(1);
    expect(result.current.currentPage).toBe(1);
    expect(result.current.paginatedUsers).toHaveLength(15);
  });

  it('opens a user detail without the previous action error', async () => {
    const { result } = setup();
    mutation('users:setAdmin').mockRejectedValueOnce(new Error('forbidden'));
    await act(() => result.current.handleToggleAdmin(USERS[0]));
    expect(result.current.actionError).toBe('toggle');

    act(() => result.current.handleOpenDetail(USERS[1]));

    expect(result.current.actionError).toBeNull();
  });

  it('shows the open user with the latest data from the live query', () => {
    const { result, rerender } = setup();
    act(() => result.current.handleOpenDetail(USERS[0]));

    convex.users = USERS.map((u) => (u.id === 'u1' ? { ...u, isBlocked: true } : u));
    rerender();

    expect(result.current.liveDetailUser).toMatchObject({ id: 'u1', isBlocked: true });
  });
});

describe('useUsersAdmin progress export', () => {
  it.each([
    { selection: 'no user', count: 4, select: () => {} },
    { selection: 'a select-all of 26 users over two pages', count: 26, select: (h: Hook) => h.handleSelectAll() },
  ])('refuses $selection without calling the server', async ({ count, select }) => {
    const { result } = setup(accounts(count));
    act(() => select(result.current));

    await act(() => result.current.handleExportProgress());

    expect(result.current.progressExportError).toBe('selectionRange');
    expect(convex.action).not.toHaveBeenCalled();
  });

  it('downloads the report for all 20 users a select-all picks over two pages', async () => {
    const rows = [{ email: 'user1@example.com' }];
    convex.action.mockResolvedValueOnce({ rows });
    const { result } = setup(accounts(20));
    act(() => result.current.handleSelectAll());

    await act(() => result.current.handleExportProgress());

    const [ref, args] = convex.action.mock.calls[0];
    expect(getFunctionName(ref)).toBe('admin:getStudentProgressReport');
    // Newest first, as the list shows them.
    expect(args).toEqual({ userIds: Array.from({ length: 20 }, (_, i) => `u${20 - i}`) });
    expect(downloadStudentProgressCsv).toHaveBeenCalledWith(rows);
    expect(result.current.progressExportError).toBeNull();
  });

  it('reports a failed export and stops the spinner', async () => {
    convex.action.mockRejectedValueOnce(new Error('timeout'));
    const { result } = setup();
    act(() => result.current.handleSelect('u1'));

    await act(() => result.current.handleExportProgress());

    expect(result.current.progressExportError).toBe('failed');
    expect(result.current.isExportingProgress).toBe(false);
  });
});

describe('UsersDetail selection', () => {
  it.each([
    { matching: 20, overCap: false },
    { matching: 26, overCap: true },
  ])('a select-all of $matching users ticks the header on both pages and counts them all', ({ matching, overCap }) => {
    convex.users = accounts(matching);
    renderWithIntl(createElement(UsersDetail), 'en');

    const header = screen.getByRole('checkbox', { name: 'Select all matching users' });
    fireEvent.click(header);

    expect(header).toBeChecked();
    expect(screen.getByText(`${matching} selected`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export progress' })).toHaveProperty('disabled', overCap);
    expect(Boolean(screen.queryByText('Select at most 25 users to generate the report.'))).toBe(overCap);

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(header).toBeChecked();
    // Named by the email cell it points to, so no attribute holds the address
    // (session replays record attributes; they mask text).
    const row = screen.getByRole('checkbox', { name: 'user1@example.com' });
    expect(row).toBeChecked();
    expect([...row.attributes].map((a) => a.value).join(' ')).not.toContain('@');
  });
});

describe('UsersDetail action errors', () => {
  it('shows a notice when a bulk action fails instead of failing silently', async () => {
    convex.users = USERS;
    mutation('newsletter:bulkSubscribe').mockRejectedValueOnce(new Error('rate limited'));
    renderWithIntl(createElement(UsersDetail), 'en');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all matching users' }));
    fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The action could not be applied to the selected users. Try again.',
    );
  });
});

describe('UsersDetail voice minutes', () => {
  it('shows a lower-bound total as a minimum in the table', () => {
    const minutes = { used: 4, limit: null };
    convex.users = [
      user(1, { mockInterviewUsedIsLowerBound: true, credits: { ...user(1).credits, mockInterview: minutes } }),
    ];
    renderWithIntl(createElement(UsersDetail), 'en');

    expect(screen.getByText('≥4')).toBeInTheDocument();
  });
});

describe('UsersDetail loading users in batches', () => {
  const SCOPE_NOTE = /Filters only cover the 20 most recent users/;

  it('asks the server for one batch of users first', () => {
    setup(accounts(3));

    expect(convex.paginatedCalls.at(-1)).toEqual({
      name: 'admin:getUsersWithCredits',
      args: {},
      options: { initialNumItems: 50 },
    });
  });

  it('shows a skeleton, not the empty state, while the first batch loads', () => {
    convex.users = undefined;
    renderWithIntl(createElement(UsersDetail), 'en');

    expect(screen.queryByText('No registered users')).not.toBeInTheDocument();
  });

  it('says the filters cover the loaded users and loads the next batch on demand', () => {
    convex.users = accounts(20);
    convex.loadStatus = 'CanLoadMore';
    renderWithIntl(createElement(UsersDetail), 'en');

    expect(screen.getByText(SCOPE_NOTE)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more users' }));

    expect(convex.loadMore).toHaveBeenCalledWith(50);
  });

  it('keeps the note and disables the button while the next batch loads', () => {
    convex.users = accounts(20);
    convex.loadStatus = 'LoadingMore';
    renderWithIntl(createElement(UsersDetail), 'en');

    expect(screen.getByText(SCOPE_NOTE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Loading users/ })).toBeDisabled();
  });

  it('drops the note and the button once every user is loaded', () => {
    convex.users = accounts(20);
    renderWithIntl(createElement(UsersDetail), 'en');

    expect(screen.queryByText(SCOPE_NOTE)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more users' })).not.toBeInTheDocument();
  });

  it('adds a newly loaded batch to the search, chips and select-all', () => {
    convex.loadStatus = 'CanLoadMore';
    const { result, rerender } = setup(accounts(20).slice(10));
    act(() => result.current.setStatusFilter('all'));
    expect(result.current.filteredUsers.length).toBe(10);

    convex.users = accounts(20);
    convex.loadStatus = 'Exhausted';
    rerender();
    act(() => result.current.handleSelectAll());

    expect(result.current.filteredUsers.length).toBe(20);
    expect(result.current.allUsersLoaded).toBe(true);
    expect(result.current.selectedCount).toBe(20);
  });
});

describe('UsersDetail search across every user', () => {
  // u1..u20 are loaded; "older" is an account the list has not loaded yet.
  const older = user(0, { id: 'u0' as UserWithCredits['id'], email: 'older.user@example.com' });

  async function typeSearch(text: string) {
    fireEvent.change(screen.getByRole('textbox', { name: 'Search by email...' }), { target: { value: text } });
    // The server search goes out once typing pauses.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    return () => vi.useRealTimers();
  });

  it('asks the server only after typing pauses, and never without text', async () => {
    convex.users = accounts(20);
    convex.loadStatus = 'CanLoadMore';
    renderWithIntl(createElement(UsersDetail), 'en');
    expect(convex.searchCalls.every((args) => args === 'skip')).toBe(true);

    fireEvent.change(screen.getByRole('textbox', { name: 'Search by email...' }), { target: { value: 'older' } });
    expect(convex.searchCalls.at(-1)).toBe('skip');
    expect(screen.getByText('Searching every user...')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    expect(convex.searchCalls.at(-1)).toEqual({ search: 'older' });
  });

  it('shows a server match the list has not loaded, then the loaded list again once the search is cleared', async () => {
    convex.users = accounts(20);
    convex.loadStatus = 'CanLoadMore';
    convex.searchResults = { older: { users: [older], hasMore: false } };
    renderWithIntl(createElement(UsersDetail), 'en');
    expect(screen.queryByText('older.user@example.com')).not.toBeInTheDocument();

    await typeSearch('older');

    expect(screen.getByText('older.user@example.com')).toBeInTheDocument();
    expect(screen.getByText('1 user matches')).toBeInTheDocument();
    expect(screen.queryByText('user20@example.com')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    expect(screen.queryByText('older.user@example.com')).not.toBeInTheDocument();
    expect(screen.getByText('user20@example.com')).toBeInTheDocument();
    expect(convex.searchCalls.at(-1)).toBe('skip');
  });

  it('keeps matching any part of the email among the loaded users and says when the server capped its matches', async () => {
    convex.users = accounts(20);
    convex.searchResults = { 'user1@': { users: [], hasMore: true } };
    renderWithIntl(createElement(UsersDetail), 'en');

    await typeSearch('user1@');

    expect(screen.getByText('user1@example.com')).toBeInTheDocument();
    expect(screen.getByText(/Showing the first 50 users whose email starts with this/)).toBeInTheDocument();
  });

  it('keeps the last server matches on screen while the next search loads', async () => {
    convex.users = accounts(3);
    convex.searchResults = { older: { users: [older], hasMore: false } };
    renderWithIntl(createElement(UsersDetail), 'en');
    await typeSearch('older');
    expect(screen.getByText('older.user@example.com')).toBeInTheDocument();

    // "older.u" has no answer yet: neither while typing pauses nor once it is sent.
    fireEvent.change(screen.getByRole('textbox', { name: 'Search by email...' }), { target: { value: 'older.u' } });
    expect(screen.getByText('older.user@example.com')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    expect(convex.searchCalls.at(-1)).toEqual({ search: 'older.u' });
    expect(screen.getByText('older.user@example.com')).toBeInTheDocument();
    expect(screen.getByText('Searching every user...')).toBeInTheDocument();
  });

  it('keeps a detail opened from a server match open when the search changes', () => {
    convex.users = accounts(3);
    convex.searchResults = { older: { users: [older], hasMore: false } };
    const { result } = renderHook(() => useUsersAdmin());
    act(() => result.current.setSearchQuery('older'));
    act(() => {
      vi.advanceTimersByTime(250);
    });
    act(() => result.current.handleOpenDetail(older));
    expect(result.current.liveDetailUser).toMatchObject({ id: 'u0' });

    act(() => result.current.setSearchQuery(''));
    act(() => {
      vi.advanceTimersByTime(250);
    });

    expect(result.current.liveDetailUser).toMatchObject({ id: 'u0', email: 'older.user@example.com' });
  });

  it('selects a server match with the loaded ones, so bulk actions reach it', async () => {
    convex.users = accounts(3);
    convex.searchResults = {
      user: { users: [user(0, { id: 'u0' as UserWithCredits['id'], email: 'user0@example.com' })], hasMore: false },
    };
    renderWithIntl(createElement(UsersDetail), 'en');

    await typeSearch('user');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all matching users' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }));
    });

    expect(bulkCalls()).toEqual([
      {
        emails: ['user3@example.com', 'user2@example.com', 'user1@example.com', 'user0@example.com'],
        action: 'subscribe',
      },
    ]);
  });
});
