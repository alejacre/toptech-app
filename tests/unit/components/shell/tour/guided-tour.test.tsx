import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: { _id: 'user-1', name: 'Test User', email: 'test@example.com' } as {
    _id: string;
    name: string;
    email: string;
  } | null,
}));

vi.mock('@/hooks/use-current-user', () => ({
  useCurrentUser: () => ({ isLoading: false, isAuthenticated: true, user: mocks.user }),
}));

import { AutomaticTour, GuidedTour, TourButton, placeCard, spotlightRect } from '@/components/shell/tour/guided-tour';
import { closeTour, isTourSnoozed, readSeenVersion, startTour } from '@/components/shell/tour/tour-state';
import { APP_TOUR_STEPS, tourVersion } from '@/components/shell/tour/tour-steps';

const APP_VERSION = tourVersion(APP_TOUR_STEPS);

// The cookie banner is answered first; tours open by themselves only after that.
beforeEach(() => {
  localStorage.setItem(
    'toptech-cookie-consent',
    JSON.stringify({ essential: true, analytics: false, preferences: false, timestamp: 1 }),
  );
});

afterEach(() => {
  act(() => closeTour('skipped'));
  localStorage.clear();
  sessionStorage.clear();
  mocks.user = { _id: 'user-1', name: 'Test User', email: 'test@example.com' };
});

describe('GuidedTour', () => {
  it('waits for the cookie decision before opening by itself, so the two never stack', () => {
    localStorage.clear();
    render(
      <>
        <AutomaticTour />
        <GuidedTour />
      </>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    act(() => {
      localStorage.setItem(
        'toptech-cookie-consent',
        JSON.stringify({ essential: true, analytics: false, preferences: false, timestamp: 1 }),
      );
      window.dispatchEvent(new CustomEvent('cookie-consent-changed'));
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('stays closed until a tour is opened', () => {
    render(<GuidedTour />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens by itself for a new user and walks through every step to the end', async () => {
    const user = userEvent.setup();
    render(
      <>
        <GuidedTour />
        <AutomaticTour />
      </>,
    );

    const dialog = screen.getByRole('dialog', { name: 'steps.app.welcome.title' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'start' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'dontShowAgain' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'start' }));
    expect(screen.getByRole('dialog', { name: 'steps.app.roadmap.title' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'back' }));
    expect(screen.getByRole('dialog', { name: 'steps.app.welcome.title' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'start' }));
    for (let i = 1; i < APP_TOUR_STEPS.length - 1; i++) await user.click(screen.getByRole('button', { name: 'next' }));

    expect(screen.getByRole('dialog', { name: 'steps.app.account.title' })).toBeInTheDocument();
    expect(screen.getByText('replayHint')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'skip' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'finish' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(readSeenVersion('user-1')).toBe(APP_VERSION);
  });

  it('snoozes the automatic tour for the session when skipped with Escape', async () => {
    const user = userEvent.setup();
    render(
      <>
        <GuidedTour />
        <AutomaticTour />
      </>,
    );

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(isTourSnoozed()).toBe(true);
    expect(readSeenVersion('user-1')).toBe(0);
  });

  it('marks the tour seen with Don’t show again', async () => {
    const user = userEvent.setup();
    render(
      <>
        <GuidedTour />
        <AutomaticTour />
      </>,
    );

    await user.click(screen.getByRole('button', { name: 'dontShowAgain' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(readSeenVersion('user-1')).toBe(APP_VERSION);
  });

  it('does not open by itself for a user who already saw it', () => {
    localStorage.setItem('toptech-tour:app:user-1', String(APP_VERSION));
    render(
      <>
        <GuidedTour />
        <AutomaticTour />
      </>,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('highlights the first matching area that is on screen', async () => {
    const user = userEvent.setup();
    render(
      <>
        <div data-tour="roadmap" />
        <div data-tour="menu" data-testid="menu" />
        <GuidedTour />
      </>,
    );
    vi.spyOn(screen.getByTestId('menu'), 'getBoundingClientRect').mockReturnValue(
      DOMRect.fromRect({ x: 10, y: 20, width: 44, height: 44 }),
    );

    act(() => startTour('user-1'));
    expect(screen.queryByTestId('tour-spotlight')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'start' }));
    const spotlight = await screen.findByTestId('tour-spotlight');
    expect(spotlight).toHaveStyle({ top: '14px', left: '4px', width: '56px', height: '56px' });
  });
});

describe('GuidedTour late targets', () => {
  it('highlights a step target that renders after the step opens', async () => {
    const user = userEvent.setup();
    render(
      <>
        <div data-testid="sidebar" />
        <GuidedTour />
      </>,
    );

    act(() => startTour('user-1'));
    await user.click(screen.getByRole('button', { name: 'start' }));
    // Nothing to highlight yet: the card is centred.
    expect(screen.queryByTestId('tour-spotlight')).not.toBeInTheDocument();

    // The sidebar entry arrives a moment later (data still loading).
    const entry = document.createElement('div');
    entry.dataset.tour = 'roadmap';
    vi.spyOn(entry, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ x: 10, y: 20, width: 44, height: 44 }));
    act(() => {
      screen.getByTestId('sidebar').append(entry);
    });

    const spotlight = await screen.findByTestId('tour-spotlight');
    expect(spotlight).toHaveStyle({ top: '14px', left: '4px', width: '56px', height: '56px' });
  });
});

describe('AutomaticTour', () => {
  it('closes when the user leaves the start screen, recording nothing', () => {
    const { rerender } = render(
      <>
        <GuidedTour />
        <AutomaticTour />
      </>,
    );
    expect(screen.getByRole('dialog', { name: 'steps.app.welcome.title' })).toBeInTheDocument();

    rerender(<GuidedTour />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(isTourSnoozed()).toBe(false);
    expect(readSeenVersion('user-1')).toBe(0);
  });
});

describe('TourButton', () => {
  it('replays the whole tour without the Don’t show again option', async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    render(
      <>
        <TourButton onStart={onStart} />
        <GuidedTour />
      </>,
    );

    await user.click(screen.getByRole('button', { name: 'replay' }));

    expect(onStart).toHaveBeenCalledOnce();
    expect(screen.getByRole('dialog', { name: 'steps.app.welcome.title' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'dontShowAgain' })).not.toBeInTheDocument();
  });

  it('is disabled until the user is known', () => {
    mocks.user = null;
    render(<TourButton collapsed />);

    expect(screen.getByRole('button', { name: 'replay' })).toBeDisabled();
  });
});

describe('placeCard', () => {
  const card = { width: 400, height: 200 };
  const viewport = { width: 1280, height: 800 };

  it('centres the card when nothing is highlighted', () => {
    expect(placeCard(null, card, viewport)).toEqual({ top: 300, left: 440 });
  });

  it('puts the card beside a sidebar item', () => {
    expect(placeCard({ top: 100, left: 12, width: 216, height: 40 }, card, viewport)).toEqual({ top: 100, left: 240 });
  });

  it('keeps the card inside the window next to an item at the bottom', () => {
    expect(placeCard({ top: 700, left: 12, width: 216, height: 90 }, card, viewport)).toEqual({ top: 588, left: 240 });
  });

  it('puts the card below an item with no room beside it', () => {
    expect(placeCard({ top: 8, left: 8, width: 44, height: 44 }, card, { width: 375, height: 700 })).toEqual({
      top: 64,
      left: 12,
    });
  });
});

describe('spotlightRect', () => {
  const viewport = { width: 390, height: 844 };

  it('pads a target in the middle of the screen', () => {
    expect(spotlightRect({ top: 100, left: 100, width: 50, height: 40 }, viewport)).toEqual({
      top: 94,
      left: 94,
      width: 62,
      height: 52,
    });
  });

  it('keeps the ring on screen for a target in the corner', () => {
    expect(spotlightRect({ top: 2, left: 2, width: 44, height: 44 }, viewport)).toEqual({
      top: 4,
      left: 4,
      width: 48,
      height: 48,
    });
  });

  it('outlines only the visible part of a target taller than the screen', () => {
    expect(spotlightRect({ top: 100, left: 16, width: 358, height: 2000 }, viewport)).toEqual({
      top: 94,
      left: 10,
      width: 370,
      height: 746,
    });
  });

  it('draws nothing for a target scrolled out of view', () => {
    expect(spotlightRect({ top: -500, left: 16, width: 358, height: 200 }, viewport)).toBeNull();
  });
});
