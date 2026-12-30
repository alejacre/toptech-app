import { screen, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
// Panels with their own data sources are out of scope here.
vi.mock('@/components/admin/campaigns-panel', () => ({
  // Only the landing pages it is handed matter here.
  CampaignsPanel: ({ linkPaths }: { linkPaths: readonly string[] }) => (
    <p>{`campaign pages: ${linkPaths.join(' ')}`}</p>
  ),
}));
vi.mock('@/components/admin/asr-quality-section', () => ({ AsrQualitySection: () => null }));
vi.mock('@/components/admin/funnel-chart', () => ({ FunnelChart: () => null }));

import AdminDashboardPage from '@/app/[locale]/admin/(protected)/page';
import { TOOL_SERIES_KEYS } from '@/components/admin/charts';

const week = { current: 0, previous: 0, change: 0 };
const cvWeek = { current: 9, previous: 6, change: 50 };

beforeEach(() => {
  mockUseQuery.mockImplementation(((ref: unknown) => {
    switch (getFunctionName(ref as never)) {
      case 'admin:getDetailedStats':
        return { counts: { users: 321, newsletterSubscribers: 12, totalDownloads: 666 } };
      case 'feedback:getStats':
        return { total: 50, byStatus: { new: 45, reviewed: 3, archived: 2 } };
      case 'admin:getAnalytics':
        return {
          dailyData: [],
          toolDistribution: Object.fromEntries(
            TOOL_SERIES_KEYS.map((key) => [
              key,
              key === 'cv' ? { count: 600, percent: 67 } : { count: 150, percent: 17 },
            ]),
          ),
          weekOverWeek: { cv: cvWeek, salary: week, linkedin: week, users: week },
          totals: { users: 321, toolUses: 900, downloads: 107 },
        };
      default:
        return undefined;
    }
  }) as never);
});

describe('AdminDashboardPage numbers', () => {
  it('shows the user count once, linked to its page', () => {
    render(<AdminDashboardPage />);
    expect(screen.getAllByText('321')).toHaveLength(1);
    expect(screen.getByRole('link', { name: /321/ })).toHaveAttribute('href', '/admin/users');
  });

  it('leaves out totals nobody acts on: downloads, all-time uses and the unread feedback the menu already counts', () => {
    render(<AdminDashboardPage />);
    for (const total of ['666', '107', '900', '45']) expect(screen.queryByText(total)).not.toBeInTheDocument();
    expect(mockUseQuery.mock.calls.map(([ref]) => getFunctionName(ref as never))).not.toContain('feedback:getStats');
  });

  it('puts the week per tool and its change in one activity panel', () => {
    render(<AdminDashboardPage />);
    expect(screen.getAllByRole('region')).toHaveLength(1);
    const activity = screen.getByRole('region', { name: 'activity.title' });
    const items = within(within(activity).getByRole('list', { name: 'activity.weekLabel' })).getAllByRole('listitem');
    expect(items).toHaveLength(4);
    expect(items[1]).toHaveTextContent(/9.*tools\.cv.*\+50/);
    // No change, no trend.
    expect(items[2]).not.toHaveTextContent('%');
    expect(within(activity).getByText('activity.empty')).toBeInTheDocument();
  });

  it('charts the days once a tool was used, a single use included', () => {
    const base = mockUseQuery.getMockImplementation()!;
    mockUseQuery.mockImplementation(((ref: unknown, ...rest: unknown[]) => {
      const value = (base as (...args: unknown[]) => unknown)(ref, ...rest) as Record<string, unknown>;
      return getFunctionName(ref as never) === 'admin:getAnalytics'
        ? { ...value, dailyData: [{ date: '1 dic', cv: 0, salary: 1, linkedin: 0 }] }
        : value;
    }) as never);
    render(<AdminDashboardPage />);
    expect(screen.queryByText('activity.empty')).not.toBeInTheDocument();
    expect(screen.getAllByText('1 dic').length).toBeGreaterThan(0);
  });
});

describe('AdminDashboardPage campaign link pages', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('offers the link maker only the landing pages whose launch flag is on', () => {
    vi.stubEnv('CAREER_DIAGNOSTIC_ENABLED', 'false');
    render(<AdminDashboardPage />);
    expect(screen.getByText('campaign pages: / /pricing')).toBeInTheDocument();
  });

  it('adds the diagnostic once it is live; the retired offer page never shows', () => {
    vi.stubEnv('NEXT_PUBLIC_OFFER_ENABLED', 'true');
    vi.stubEnv('CAREER_DIAGNOSTIC_ENABLED', 'true');
    render(<AdminDashboardPage />);
    expect(screen.getByText('campaign pages: / /diagnostico /pricing')).toBeInTheDocument();
  });
});
