import React from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import es from '../../../../messages/es.json';
import en from '../../../../messages/en.json';
import fr from '../../../../messages/fr.json';
import it_ from '../../../../messages/it.json';

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
  queries: {} as Record<string, unknown>,
}));
vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => mocks.track }));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'es',
  useFormatter: () => ({ dateTime: () => 'date' }),
}));

vi.mock('@/components/dashboard/milestone-progress-panel', () => ({ MilestoneProgressPanel: () => null }));
vi.mock('@/components/b2b/student-organization-invitations', () => ({ StudentOrganizationInvitations: () => null }));

import { WeeklyPlanCard, WeeklyPlanSummary, planPercent } from '@/components/job-search/weekly-plan-card';
import { FollowUpAlerts, HomeApplicationsSummary, SearchNumbers } from '@/components/job-search/home-applications-card';
import { JobSearchHome } from '@/components/job-search/job-search-home';

function mutation(name: string) {
  mocks.mutations[name] ??= vi.fn(() => Promise.resolve({ newlyCompleted: [], streakKept: false }));
  return mocks.mutations[name];
}

beforeEach(() => {
  mocks.track.mockClear();
  mocks.mutations = {};
  mocks.queries = {};
  mockUseMutation.mockImplementation(((ref: unknown) => mutation(getFunctionName(ref as never))) as never);
  mockUseQuery.mockImplementation(((ref: unknown) => mocks.queries[getFunctionName(ref as never)]) as never);
});

const plan = {
  weekStart: 1,
  week: 3,
  planProfile: 'senior' as const,
  isCustom: false,
  goals: [
    { type: 'targetedApplications' as const, target: 2, done: 1, met: false, manual: false },
    { type: 'networking' as const, target: 1, done: 0, met: false, manual: true },
  ],
  streak: 2,
  currentMet: false,
  recent: [
    { weekStart: -2, met: true },
    { weekStart: -1, met: true },
    { weekStart: 1, met: false },
  ],
};

const noPrep = { cvRoast: true, coverLetter: false, salary: false, mockInterview: false, resume: false };
const home = {
  firstName: 'Lucía',
  plan,
  nextAction: null,
  numbers: { saved: 2, applied: 1, interviews: 0, offers: 0 },
  openCount: 7,
  applications: [
    {
      id: 'j1',
      company: 'Glovo',
      role: 'FE',
      status: 'saved' as const,
      appliedAt: null,
      interviewAt: null,
      createdAt: 1,
      prep: noPrep,
      prepCount: 1,
      followUpDue: false,
    },
    {
      id: 'j2',
      company: 'Cabify',
      role: 'FE',
      status: 'applied' as const,
      appliedAt: 1,
      interviewAt: null,
      createdAt: 1,
      prep: noPrep,
      prepCount: 1,
      followUpDue: true,
    },
  ],
  followUps: [{ id: 'j2', company: 'Cabify', days: 8 }],
};

describe('WeeklyPlanCard', () => {
  it('shows each goal with its progress, the streak and the profile note, and acks once', async () => {
    render(<WeeklyPlanCard plan={plan} />);
    expect(screen.getAllByRole('listitem').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('goals.targetedApplications')).toBeInTheDocument();
    expect(screen.getByText('1/2')).toBeInTheDocument();
    expect(screen.getByText('streak')).toBeInTheDocument();
    expect(screen.getByText('defaultNote')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
    await act(async () => {});
    expect(mocks.mutations['jobSearch:ackPlanProgress']).toHaveBeenCalledTimes(1);
  });

  it('logs a networking contact by hand', async () => {
    const user = userEvent.setup();
    render(<WeeklyPlanCard plan={plan} />);
    await user.click(screen.getByRole('button', { name: 'logOne' }));
    expect(mocks.mutations['jobSearch:logManualGoal']).toHaveBeenCalledWith({ type: 'networking', delta: 1 });
  });

  it('logs one contact for a double tap and says so when it fails', async () => {
    let fail: (error: Error) => void = () => undefined;
    mutation('jobSearch:logManualGoal').mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    const user = userEvent.setup();
    render(<WeeklyPlanCard plan={plan} />);
    const plusOne = screen.getByRole('button', { name: 'logOne' });
    await user.click(plusOne);
    await user.click(plusOne);

    expect(mocks.mutations['jobSearch:logManualGoal']).toHaveBeenCalledTimes(1);
    expect(plusOne).toBeDisabled();
    await act(async () => fail(new Error('offline')));
    expect(screen.getByRole('alert')).toHaveTextContent('logError');
    expect(plusOne).toBeEnabled();
  });

  it('edits the goals and saves the chosen targets', async () => {
    const user = userEvent.setup();
    render(<WeeklyPlanCard plan={plan} />);
    await user.click(screen.getByRole('button', { name: 'edit' }));
    // Add one more targeted application and drop networking.
    await user.click(screen.getAllByRole('button', { name: 'more' })[0]);
    await user.click(screen.getByRole('checkbox', { name: 'goalNames.networking' }));
    await user.click(screen.getByRole('button', { name: 'save' }));
    expect(mocks.mutations['jobSearch:setWeeklyGoals']).toHaveBeenCalledWith({
      goals: [{ type: 'targetedApplications', target: 3 }],
    });
  });

  it('computes the plan percentage capped per goal', () => {
    expect(planPercent([{ ...plan.goals[0], done: 5 }, plan.goals[1]])).toBe(50);
    expect(planPercent([])).toBe(0);
  });
});

describe('WeeklyPlanSummary', () => {
  it('is one row with the progress that opens the full plan, and acks once like the full card', async () => {
    render(<WeeklyPlanSummary plan={plan} />);
    const row = screen.getByRole('link');
    expect(row).toHaveAttribute('href', '/job-search/plan');
    expect(within(row).getByRole('heading', { name: 'summaryTitle' })).toBeInTheDocument();
    expect(within(row).getByText('summary')).toBeInTheDocument();
    expect(within(row).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
    // The goals and their editor live on the plan page, not on the home.
    expect(screen.queryByText('goals.targetedApplications')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'edit' })).not.toBeInTheDocument();
    await act(async () => {});
    expect(mocks.mutations['jobSearch:ackPlanProgress']).toHaveBeenCalledTimes(1);
  });

  it('reports newly completed goals and a kept streak to analytics', async () => {
    mocks.mutations['jobSearch:ackPlanProgress'] = vi.fn(() =>
      Promise.resolve({ newlyCompleted: ['networking'], streakKept: true }),
    );
    render(<WeeklyPlanSummary plan={plan} />);
    await act(async () => {});
    expect(mocks.track).toHaveBeenCalledWith('weekly_plan_goal_completed', { goal: 'networking' }, { persist: false });
    expect(mocks.track).toHaveBeenCalledWith('streak_week_kept', { weeks: 2 }, { persist: false });
  });
});

describe('home applications summary and follow-ups', () => {
  it('sums up the open applications in one row that opens Candidaturas', () => {
    render(<HomeApplicationsSummary home={home as never} />);
    const row = screen.getByRole('link', { name: /summaryTitle/ });
    expect(row).toHaveAttribute('href', '/applications');
    expect(within(row).getByText('7')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /add/ })).toHaveAttribute('href', '/applications?new=1');
    // No per-application rows on the home any more.
    expect(screen.queryByRole('link', { name: /Glovo/ })).not.toBeInTheDocument();
  });

  it('keeps each follow-up alert on the home with its link to write', () => {
    render(<HomeApplicationsSummary home={home as never} />);
    expect(screen.getByRole('link', { name: 'cta' })).toHaveAttribute('href', '/applications?job=j2');
  });

  it('does not claim an exact count when the home list is full', () => {
    const followUp = home.followUps[0];
    const full = [followUp, { ...followUp, id: 'f2' }, { ...followUp, id: 'f3' }];
    render(<HomeApplicationsSummary home={{ ...home, followUps: full } as never} />);
    expect(screen.getByText('followUpsPendingAtLeast')).toBeInTheDocument();
  });

  it('stays silent with nothing to follow up, and invites the first application', () => {
    const { rerender } = render(<HomeApplicationsSummary home={{ ...home, followUps: [] } as never} />);
    expect(screen.queryByRole('link', { name: 'cta' })).not.toBeInTheDocument();
    expect(screen.queryByText('followUpsPendingAtLeast')).not.toBeInTheDocument();
    rerender(<HomeApplicationsSummary home={{ ...home, followUps: [], openCount: 0, applications: [] } as never} />);
    expect(screen.getByText('emptyShort')).toBeInTheDocument();
  });

  it('renders follow-up alerts with a link to write', () => {
    render(<FollowUpAlerts followUps={home.followUps as never} />);
    expect(screen.getByRole('link', { name: 'cta' })).toHaveAttribute('href', '/applications?job=j2');
  });
});

describe('SearchNumbers', () => {
  // Their labels must not reuse the /applications filter names, which count the current status only.
  it('labels each number by what it counts', () => {
    render(<SearchNumbers numbers={{ saved: 2, applied: 5, interviews: 1, offers: 0 }} />);
    const terms = screen.getAllByRole('term').map((term) => term.textContent);
    expect(terms).toEqual(['saved', 'applied', 'interviews', 'offers']);
    expect(screen.getByText('5')).toBeInTheDocument();
    for (const [locale, messages] of Object.entries({ es, en, fr, it: it_ })) {
      const numbers = messages.jobSearch.numbers;
      const tabs = messages.tools.jobTracker.tabs;
      expect(numbers.saved, locale).not.toBe(tabs.saved);
      expect(numbers.applied, locale).not.toBe(tabs.applied);
      expect(numbers.interviews, locale).not.toBe(tabs.interviewing);
      expect((numbers as { hint?: string }).hint, locale).toEqual(expect.any(String));
    }
  });
});

describe('JobSearchHome', () => {
  beforeEach(() => {
    mocks.queries['users:currentUser'] = { _id: 'u1' };
    mocks.queries['jobSearch:getReminderSettings'] = { remindersOn: true, firstPlanPending: false };
    localStorage.clear();
  });

  it('waits for the reminder settings too, then says under the greeting that the Monday plan is coming', () => {
    mocks.queries['jobSearch:getHome'] = home;
    mocks.queries['jobSearch:getNextAction'] = null;
    mocks.queries['organizationMemberships:listPendingInvitations'] = [];
    delete mocks.queries['jobSearch:getReminderSettings'];
    const { rerender } = render(<JobSearchHome />);
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();

    mocks.queries['jobSearch:getReminderSettings'] = { remindersOn: true, firstPlanPending: true };
    rerender(<JobSearchHome />);
    const header = screen.getByRole('heading', { level: 1 }).closest('header');
    expect(within(header!).getByRole('link', { name: 'noticeLink' })).toHaveAttribute('href', '/job-search/plan');
  });

  it('keeps one skeleton until every card above the fold has its data, so none pushes another down', () => {
    mocks.queries['jobSearch:getHome'] = home;
    mocks.queries['organizationMemberships:listPendingInvitations'] = [];
    mocks.queries['dailyOffers:listToday'] = { enabled: false };
    // The next step is still loading.
    const { rerender } = render(<JobSearchHome />);
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();

    mocks.queries['jobSearch:getNextAction'] = null;
    rerender(<JobSearchHome />);
    expect(screen.getByRole('heading', { level: 1, name: 'greeting' })).toBeInTheDocument();
  });

  it('waits for the signed-in user too, so the assistant announcement does not push the cards down', () => {
    mocks.queries['jobSearch:getHome'] = home;
    mocks.queries['jobSearch:getNextAction'] = null;
    mocks.queries['organizationMemberships:listPendingInvitations'] = [];
    delete mocks.queries['users:currentUser'];
    const { rerender } = render(<JobSearchHome />);
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();

    mocks.queries['users:currentUser'] = { _id: 'u1' };
    rerender(<JobSearchHome />);
    expect(screen.getByRole('region', { name: 'title' })).toBeInTheDocument();
  });

  it('with the daily offers flag off, does not wait for that query', () => {
    mocks.queries['jobSearch:getHome'] = home;
    mocks.queries['jobSearch:getNextAction'] = null;
    mocks.queries['organizationMemberships:listPendingInvitations'] = [];
    render(<JobSearchHome />);
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });

  it('replaces the skeleton instead of reusing its blocks as cards', () => {
    // A reused placeholder node "moves" into place when the data lands, which
    // the browser counts as a layout shift.
    mocks.queries['jobSearch:getNextAction'] = null;
    mocks.queries['organizationMemberships:listPendingInvitations'] = [];
    mocks.queries['dailyOffers:listToday'] = { enabled: false };
    const { container, rerender } = render(<JobSearchHome />);
    const placeholders = [...container.querySelectorAll('[aria-hidden="true"] *')];
    expect(placeholders.length).toBeGreaterThan(0);

    mocks.queries['jobSearch:getHome'] = home;
    rerender(<JobSearchHome />);
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    for (const node of placeholders) expect(node.isConnected).toBe(false);
  });

  it('greets and shows only the essentials, each with its own page one tap away', () => {
    mocks.queries['jobSearch:getHome'] = home;
    mocks.queries['jobSearch:getNextAction'] = null;
    mocks.queries['organizationMemberships:listPendingInvitations'] = [];
    mocks.queries['dailyOffers:listToday'] = { enabled: false };
    mocks.queries['achievements:getUserBadges'] = [];
    mocks.queries['jobSearch:getReminderSettings'] = { remindersOn: true };
    render(<JobSearchHome />);
    expect(screen.getByRole('heading', { level: 1, name: 'greeting' })).toBeInTheDocument();
    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(hrefs).toEqual(expect.arrayContaining(['/job-search/plan', '/applications', '/profile/progress']));
    expect(screen.getByRole('link', { name: /progressLink/ })).toHaveAttribute('href', '/profile/progress');
    // Moved off the home: the numbers and the badges (to the profile), the
    // full plan and the reminders note (to the plan page).
    const headings = screen.getAllByRole('heading').map((heading) => heading.textContent);
    // The assistant announcement leads the grid, above the next step.
    expect(headings).toEqual(['greeting', 'title', 'summaryTitle', 'summaryTitle']);
    expect(screen.queryByRole('button', { name: 'edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'turnOff' })).not.toBeInTheDocument();
  });

  it("shows only today's next undecided offer, with a link to all of them", () => {
    mocks.queries['jobSearch:getHome'] = home;
    mocks.queries['jobSearch:getNextAction'] = null;
    mocks.queries['organizationMemberships:listPendingInvitations'] = [];
    const offer = (id: string, status: string) => ({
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
    mocks.queries['dailyOffers:listToday'] = {
      enabled: true,
      day: '2026-10-26',
      hasTargetRoles: true,
      offers: [offer('a', 'discarded'), offer('b', 'proposed'), offer('c', 'proposed')],
    };
    // No signed-in user resolved: no assistant announcement, one "title" region.
    mocks.queries['users:currentUser'] = null;
    vi.stubEnv('NEXT_PUBLIC_DAILY_OFFERS_ENABLED', 'true');
    try {
      render(<JobSearchHome />);
      const offers = screen.getByRole('region', { name: 'title' });
      expect(within(offers).getAllByRole('listitem')).toHaveLength(1);
      expect(within(offers).getByText('Role b')).toBeInTheDocument();
      expect(within(offers).getByRole('link', { name: /viewAll/ })).toHaveAttribute('href', '/job-search/offers');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('RemindersToggle', () => {
  it('turns reminder emails off and on', async () => {
    const { RemindersToggle } = await import('@/components/job-search/reminders-toggle');
    mocks.queries['jobSearch:getReminderSettings'] = { remindersOn: true };
    const user = userEvent.setup();
    render(<RemindersToggle />);
    await user.click(screen.getByRole('button', { name: 'turnOff' }));
    expect(mocks.mutations['jobSearch:setRemindersOn']).toHaveBeenCalledWith({ on: false });
  });

  it('says so when the change fails', async () => {
    const { RemindersToggle } = await import('@/components/job-search/reminders-toggle');
    mocks.queries['jobSearch:getReminderSettings'] = { remindersOn: true };
    mutation('jobSearch:setRemindersOn').mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    render(<RemindersToggle />);
    await user.click(screen.getByRole('button', { name: 'turnOff' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('saveError');
  });
});

describe('RemindersNotice', () => {
  it('says the Monday plan is coming, linking to the switch, until the first one went out', async () => {
    const { RemindersNotice } = await import('@/components/job-search/reminders-toggle');
    mocks.queries['jobSearch:getReminderSettings'] = { remindersOn: true, firstPlanPending: true };
    const { rerender } = render(<RemindersNotice />);
    expect(screen.getByText('notice')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'noticeLink' })).toHaveAttribute('href', '/job-search/plan');

    mocks.queries['jobSearch:getReminderSettings'] = { remindersOn: true, firstPlanPending: false };
    rerender(<RemindersNotice />);
    expect(screen.queryByText('notice')).not.toBeInTheDocument();

    mocks.queries['jobSearch:getReminderSettings'] = { remindersOn: false, firstPlanPending: false };
    rerender(<RemindersNotice />);
    expect(screen.queryByText('notice')).not.toBeInTheDocument();
  });

  it('the switch says why when the address is suppressed, and only offers turning them off', async () => {
    const { RemindersToggle } = await import('@/components/job-search/reminders-toggle');
    mocks.queries['jobSearch:getReminderSettings'] = { remindersOn: true, addressSuppressed: true };
    const { rerender } = render(<RemindersToggle />);
    expect(screen.getByText('suppressed')).toBeInTheDocument();
    expect(screen.queryByText('on')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'turnOff' })).toBeInTheDocument();

    mocks.queries['jobSearch:getReminderSettings'] = { remindersOn: false, addressSuppressed: true };
    rerender(<RemindersToggle />);
    expect(screen.getByText('suppressed')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('has its copy in every locale', () => {
    for (const messages of [es, en, fr, it_]) {
      expect(messages.jobSearch.reminders.notice).toMatch(/\S/);
      expect(messages.jobSearch.reminders.noticeLink).toMatch(/\S/);
      expect(messages.jobSearch.reminders.suppressed).toContain('admin@toptech.es');
    }
  });
});
