import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  queries: {} as Record<string, unknown>,
  ack: vi.fn(),
}));
vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => mocks.track }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import { DailyOffersPageContent, WeeklyPlanPageContent } from '@/components/job-search/job-search-subpages';

const plan = {
  weekStart: 1,
  week: 3,
  planProfile: 'mid' as const,
  isCustom: false,
  goals: [{ type: 'applications' as const, target: 3, done: 1, met: false, manual: false }],
  streak: 0,
  currentMet: false,
  recent: [{ weekStart: 1, met: false }],
};

const offer = (id: string, status = 'proposed') => ({
  _id: id,
  company: `Company ${id}`,
  title: `Role ${id}`,
  location: 'Madrid',
  applyUrl: `https://jobs.example/${id}`,
  score: 80,
  matchedRole: 'FE',
  matchedKeywords: [],
  status,
});

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv('NEXT_PUBLIC_DAILY_OFFERS_ENABLED', 'true');
  mocks.queries = {};
  mocks.ack.mockReset().mockResolvedValue({ newlyCompleted: [], streakKept: false });
  mockUseQuery.mockImplementation(((ref: unknown, args: unknown) =>
    args === 'skip' ? undefined : mocks.queries[getFunctionName(ref as never)]) as never);
  mockUseMutation.mockImplementation(((ref: unknown) =>
    getFunctionName(ref as never) === 'jobSearch:ackPlanProgress' ? mocks.ack : vi.fn()) as never);
});

describe('/job-search/offers', () => {
  it('lists every offer of the day with its actions and a way back home', () => {
    mocks.queries['dailyOffers:listToday'] = {
      enabled: true,
      day: '2026-10-26',
      hasTargetRoles: true,
      offers: [offer('a', 'approved'), offer('b'), offer('c')],
    };
    render(<DailyOffersPageContent />);
    expect(screen.getByRole('link', { name: 'back' })).toHaveAttribute('href', '/job-search');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: 'approve' })).toHaveLength(2);
    expect(screen.getByRole('heading', { level: 1, name: 'title' })).toBeInTheDocument();
    // Says that nothing is sent without the user.
    expect(screen.getByText('subtitle')).toBeInTheDocument();
  });

  it('shows one placeholder while loading and a notice when offers are off', () => {
    const { container, rerender } = render(<DailyOffersPageContent />);
    expect(container.querySelector('[aria-hidden="true"].animate-pulse')).not.toBeNull();
    mocks.queries['dailyOffers:listToday'] = { enabled: false };
    rerender(<DailyOffersPageContent />);
    expect(screen.getByText('unavailable')).toBeInTheDocument();
    vi.stubEnv('NEXT_PUBLIC_DAILY_OFFERS_ENABLED', 'false');
    rerender(<DailyOffersPageContent />);
    expect(screen.getByText('unavailable')).toBeInTheDocument();
  });
});

describe('/job-search/plan', () => {
  it('shows the full plan with its editor and the reminder emails switch, and acks the progress', async () => {
    mocks.queries['jobSearch:getHome'] = { plan };
    mocks.queries['jobSearch:getReminderSettings'] = { remindersOn: true };
    render(<WeeklyPlanPageContent />);
    expect(screen.getByRole('link', { name: 'back' })).toHaveAttribute('href', '/job-search');
    expect(screen.getByText('goals.applications')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'turnOff' })).toBeInTheDocument();
    await act(async () => {});
    expect(mocks.ack).toHaveBeenCalledTimes(1);
  });

  it('keeps a placeholder until the plan is in', () => {
    const { container } = render(<WeeklyPlanPageContent />);
    expect(container.querySelector('.animate-pulse')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'edit' })).not.toBeInTheDocument();
  });
});
