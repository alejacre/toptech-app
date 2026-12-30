import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { SelfMappingHome } from '@/components/self-mapping/self-mapping-home';

type Job = { isLoading: boolean; status: string | null; type?: string; createdAt?: number };

const mocks = vi.hoisted(() => ({
  state: {} as {
    map: unknown;
    resumes: unknown[] | undefined;
    roasts: unknown[] | undefined;
    activeRefine: { jobId: string } | null;
    activeMap?: { jobId: string } | null;
    targets?: { _id: string; title: string }[];
  },
  jobIds: [] as unknown[],
  removeTarget: vi.fn(),
  job: { isLoading: false, status: null } as Job,
  callbacks: null as null | { onComplete?: () => void; onFail?: () => void },
}));

// Interpolating mock so the tests can see which roles a line names.
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${Object.values(params).join('|')}` : key,
  useLocale: () => 'en',
}));
vi.mock('@/hooks/use-ai-job', () => ({
  useAiJob: (jobId: unknown, callbacks: typeof mocks.callbacks) => {
    mocks.jobIds.push(jobId);
    mocks.callbacks = callbacks;
    return mocks.job;
  },
}));
vi.mock('@/hooks/use-entitlements', () => ({ useEntitlements: () => ({ remainingByFeature: { selfMapping: 3 } }) }));
vi.mock('@/hooks/use-tool-prefill', () => ({ useToolPrefill: () => null }));
vi.mock('@/components/loading', () => ({ default: () => <div data-testid="full-loader" /> }));

const role = (title: string, fit: number) => ({
  title,
  fit,
  why: 'why',
  transferableSkills: [],
  atsKeywords: [],
  companies: [{ name: 'Factorial', why: 'w' }],
  contactTitles: ['Recruiter'],
});

const baseMap = (roles = [role('CSM', 86), role('L&D', 80), role('Ops', 70)], updatedAt = 1) => ({
  _id: 'map_1',
  preferences: { wants: 'people', avoid: '', workMode: 'any', currencyCode: 'EUR' },
  locale: 'en',
  roles,
  discarded: [],
  refinementsLeft: 4,
  createdAt: 1,
  updatedAt,
});

const PENDING_KEY = 'toptech:self-mapping:pending:map_1';
const fetchMock = vi.fn();

beforeEach(() => {
  sessionStorage.clear();
  mocks.state = { map: baseMap(), resumes: [{ id: 'doc_1' }], roasts: [], activeRefine: null };
  mocks.job = { isLoading: false, status: null };
  mocks.callbacks = null;
  mocks.jobIds = [];
  mocks.removeTarget = vi.fn().mockResolvedValue(null);
  mockUseMutation.mockImplementation(((ref: unknown) =>
    getFunctionName(ref as never) === 'selfMaps:removeTargetRole' ? mocks.removeTarget : vi.fn()) as never);
  mockUseQuery.mockImplementation((ref, args) => {
    const name = getFunctionName(ref as Parameters<typeof getFunctionName>[0]);
    if (name === 'selfMaps:getLatest') return mocks.state.map;
    if (name === 'selfMaps:listTargetRoles') return mocks.state.targets ?? [];
    if (name === 'resumeDocuments:getMyRecent') return mocks.state.resumes;
    if (name === 'cvRoasts:getMyRecent') return mocks.state.roasts;
    if (name === 'aiJobs:getLatestActive') {
      return (args as { type: string }).type === 'selfMappingRefine'
        ? mocks.state.activeRefine
        : (mocks.state.activeMap ?? null);
    }
    return undefined;
  });
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ jobId: 'job_1' }) });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function discard(title: string) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${title}`) }));
  const article = screen.getByRole('article');
  fireEvent.click(within(article).getByRole('button', { name: 'discard' }));
  fireEvent.click(within(article).getByRole('button', { name: 'reasons.pay' }));
  fireEvent.click(within(article).getByRole('button', { name: 'confirm' }));
}

async function startRecompute(view: ReturnType<typeof render>) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'cta' }));
  });
  mocks.job = { isLoading: true, status: 'processing', type: 'selfMappingRefine' };
  view.rerender(<SelfMappingHome />);
}

describe('SelfMappingHome recompute', () => {
  it('keeps the list on screen, dimmed, and names the discarded roles while it recomputes', async () => {
    const view = render(<SelfMappingHome />);
    discard('CSM');
    discard('L&D');
    await startRecompute(view);

    expect(fetchMock).toHaveBeenCalledWith('/api/self-mapping/refine', expect.anything());
    expect(screen.queryByTestId('full-loader')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('running:CSM and L&D');
    const results = screen.getByTestId('self-map-results');
    expect(results).toHaveAttribute('inert');
    expect(results).toHaveAttribute('aria-busy', 'true');
    expect(within(results).getByRole('button', { name: /^Ops/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'cta' })).toBeNull();
  });

  it('says which roles the recompute added, with their fit, until dismissed', async () => {
    const view = render(<SelfMappingHome />);
    discard('CSM');
    await startRecompute(view);

    mocks.state.map = baseMap([role('Data', 77), role('L&D', 80), role('Ops', 70)], 2);
    mocks.job = { isLoading: false, status: 'completed', type: 'selfMappingRefine' };
    view.rerender(<SelfMappingHome />);
    act(() => mocks.callbacks?.onComplete?.());

    expect(screen.getByRole('status')).toHaveTextContent('summary:1|summaryItem:Data|77');
    fireEvent.click(screen.getByRole('button', { name: 'dismiss' }));
    expect(screen.queryByText(/summary:/)).toBeNull();
  });
});

describe('SelfMappingHome pending discards', () => {
  it('restores the discards of this map after a reload and hides those roles', () => {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify([{ title: 'CSM', reason: 'pay' }]));
    sessionStorage.setItem('toptech:self-mapping:pending:map_2', JSON.stringify([{ title: 'Ops', reason: 'x' }]));
    render(<SelfMappingHome />);

    expect(screen.queryByRole('button', { name: /^CSM/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Ops/ })).toBeInTheDocument();
    expect(screen.getByText('pending:1')).toBeInTheDocument();
  });

  it('saves a discard as it is chosen and clears it after a successful recompute', async () => {
    const view = render(<SelfMappingHome />);
    discard('CSM');
    expect(JSON.parse(sessionStorage.getItem(PENDING_KEY)!)).toEqual([{ title: 'CSM', reason: 'reasons.pay' }]);

    await startRecompute(view);
    mocks.state.map = baseMap([role('Data', 77), role('L&D', 80), role('Ops', 70)], 2);
    mocks.job = { isLoading: false, status: 'completed' };
    view.rerender(<SelfMappingHome />);
    act(() => mocks.callbacks?.onComplete?.());

    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('keeps the discards when the recompute fails, so the user can retry', async () => {
    const view = render(<SelfMappingHome />);
    discard('CSM');
    await startRecompute(view);
    mocks.job = { isLoading: false, status: 'failed' };
    view.rerender(<SelfMappingHome />);
    act(() => mocks.callbacks?.onFail?.());

    expect(sessionStorage.getItem(PENDING_KEY)).not.toBeNull();
    expect(screen.getByRole('button', { name: 'cta' })).toBeInTheDocument();
  });

  it('shows the mobile bottom bar with the count only while discards are pending', () => {
    render(<SelfMappingHome />);
    expect(screen.queryByRole('button', { name: /^ctaCount/ })).toBeNull();
    discard('CSM');
    const mobile = screen.getByRole('button', { name: 'ctaCount:1' });
    expect(mobile.closest('.fixed')).toHaveClass('bottom-0', 'md:hidden');
  });
});

describe('SelfMappingHome without a CV', () => {
  it('asks for the CV before showing the preferences form', () => {
    mocks.state = { map: null, resumes: [], roasts: [], activeRefine: null };
    render(<SelfMappingHome />);
    expect(screen.getByRole('alert')).toHaveTextContent('noCv.title');
    expect(screen.queryByRole('button', { name: 'submit' })).toBeNull();
  });

  it('shows the form when a CV Roast is the only CV', () => {
    mocks.state = { map: null, resumes: [], roasts: [{ id: 'roast_1' }], activeRefine: null };
    render(<SelfMappingHome />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'submit' })).toBeInTheDocument();
  });
});

describe('SelfMappingHome jobs and targets', () => {
  it('keeps the submitted preferences in the form after the map job fails', async () => {
    mocks.state = { map: null, resumes: [{ id: 'doc_1' }], roasts: [], activeRefine: null };
    const view = render(<SelfMappingHome />);
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Teaching adults' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'submit' }));
    });
    mocks.job = { isLoading: true, status: 'processing' };
    view.rerender(<SelfMappingHome />);
    expect(screen.queryByRole('button', { name: 'submit' })).toBeNull();

    mocks.job = { isLoading: false, status: 'failed' };
    view.rerender(<SelfMappingHome />);
    act(() => mocks.callbacks?.onFail?.());

    expect(screen.getByRole('alert')).toHaveTextContent('failed.title');
    expect(screen.getAllByRole('textbox')[0]).toHaveValue('Teaching adults');
  });

  it('keeps following a job found running after it leaves the active query', () => {
    mocks.state.activeMap = { jobId: 'job_9' };
    mocks.job = { isLoading: true, status: 'processing' };
    const view = render(<SelfMappingHome />);
    mocks.state.activeMap = null;
    mocks.job = { isLoading: false, status: 'completed' };
    view.rerender(<SelfMappingHome />);

    expect(mocks.jobIds.at(-1)).toBe('job_9');
  });

  it('says so when removing a target role fails', async () => {
    mocks.state.targets = [{ _id: 't1', title: 'CSM' }];
    mocks.removeTarget.mockRejectedValueOnce(new Error('offline'));
    render(<SelfMappingHome />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'remove:CSM' }));
    });

    expect(mocks.removeTarget).toHaveBeenCalledWith({ id: 't1' });
    expect(screen.getByRole('alert')).toHaveTextContent('removeFailed.title');
  });
});
