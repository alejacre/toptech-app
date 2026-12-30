import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MobileJourneyStrip } from '@/components/shell/mobile-journey-strip';
import { PHASES, type History } from '@/lib/tool-catalogue';
import { useJourneyProgress, type JourneyProgressContextValue } from '@/lib/contexts/journey-progress';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, string | number>) =>
    values ? `${key}:${Object.values(values).join(',')}` : key,
  useLocale: () => 'es',
}));

const { serverAction } = vi.hoisted(() => ({
  serverAction: {
    current: { key: 'cvRoast', kind: 'cvRoast', href: '/cv-roast?source=saved', params: {}, minutes: 2 } as unknown,
  },
}));
vi.mock('convex/react', () => ({ useQuery: () => serverAction.current }));

vi.mock('@/lib/contexts/journey-progress', () => ({
  useJourneyProgress: vi.fn(),
}));

const useJourneyProgressMock = vi.mocked(useJourneyProgress);
const cvTool = PHASES.flatMap((phase) => phase.tools).find((tool) => tool.id === 'cvRoast')!;
const emptyHistory = {
  cvRoasts: [],
  salaryAnalyses: [],
  linkedinReviews: [],
  mockInterviews: [],
  coverLetters: [],
  generatedResumes: [],
  resumeDocuments: [],
  jobApplications: [],
  selfMaps: [],
} as History;

function journeyProgress(overrides: Partial<JourneyProgressContextValue> = {}): JourneyProgressContextValue {
  return {
    completedTools: ['selfMapping'],
    progressPercent: 13,
    nextRecommendedTool: cvTool,
    history: emptyHistory,
    hasProfile: true,
    milestones: undefined,
    isLoading: false,
    ...overrides,
  };
}

describe('MobileJourneyStrip', () => {
  it('shows the progress and the same server next step as the home card', () => {
    serverAction.current = { key: 'cvRoast', kind: 'cvRoast', href: '/cv-roast?source=saved', params: {}, minutes: 2 };
    useJourneyProgressMock.mockReturnValue(journeyProgress());
    render(<MobileJourneyStrip />);

    // All 9 completable tools count (Mi CV no longer waits for a roast).
    expect(screen.getByText('progress:1,9')).toBeInTheDocument();

    const link = screen.getByRole('link', { name: /next: cvRoast\.cta/ });
    expect(link).toHaveAttribute('href', '/cv-roast?source=saved');
    expect(link).toHaveAttribute('aria-current', 'step');
  });

  it("links the server's next step, not the client's journey order", () => {
    serverAction.current = { key: 'salary', kind: 'salary', href: '/salary?jobId=j1', params: {}, minutes: 2 };
    useJourneyProgressMock.mockReturnValue(journeyProgress({ nextRecommendedTool: cvTool }));
    render(<MobileJourneyStrip />);

    expect(screen.getByRole('link', { name: /next: salary\.cta/ })).toHaveAttribute('href', '/salary?jobId=j1');
  });

  it('stays mobile-only so it never duplicates the desktop timeline', () => {
    useJourneyProgressMock.mockReturnValue(journeyProgress());
    render(<MobileJourneyStrip />);

    expect(screen.getByRole('navigation', { name: 'title' })).toHaveClass('lg:hidden');
  });

  it('renders nothing while journey data is loading or missing', () => {
    useJourneyProgressMock.mockReturnValue(journeyProgress({ isLoading: true, history: undefined }));
    const { container, rerender } = render(<MobileJourneyStrip />);
    expect(container).toBeEmptyDOMElement();

    useJourneyProgressMock.mockReturnValue(journeyProgress({ isLoading: false, history: undefined }));
    rerender(<MobileJourneyStrip />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows no link once every tool is done and no next step is loaded', () => {
    useJourneyProgressMock.mockReturnValue(journeyProgress({ nextRecommendedTool: null }));
    serverAction.current = null;
    render(<MobileJourneyStrip />);

    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('progress:1,9')).toBeInTheDocument();
  });
});

describe('MobileJourneyStrip while the next step loads', () => {
  it('shows progress but no next step until the server answers', () => {
    serverAction.current = undefined;
    useJourneyProgressMock.mockReturnValue(journeyProgress());
    const { rerender } = render(<MobileJourneyStrip />);

    expect(screen.getByText('progress:1,9')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();

    serverAction.current = { key: 'cvRoast', kind: 'cvRoast', href: '/cv-roast', params: {}, minutes: 2 };
    rerender(<MobileJourneyStrip />);
    expect(screen.getByRole('link', { name: /next: cvRoast\.cta/ })).toBeInTheDocument();
  });
});
