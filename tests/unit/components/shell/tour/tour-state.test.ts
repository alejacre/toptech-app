import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  closeTour,
  dismissTour,
  isTourSnoozed,
  planAutomaticTour,
  readSeenVersion,
  recordTourOutcome,
  startAutomaticTour,
  startTour,
  useOpenTour,
} from '@/components/shell/tour/tour-state';
import { APP_TOUR_STEPS, tourVersion, type TourStep } from '@/components/shell/tour/tour-steps';

const step = (id: string, since: number): TourStep => ({ id, since });
const STEPS = [step('welcome', 1), step('roadmap', 1), step('practice', 2)];
const APP_VERSION = tourVersion(APP_TOUR_STEPS);

afterEach(() => {
  act(() => closeTour('skipped'));
  localStorage.clear();
  sessionStorage.clear();
});

describe('planAutomaticTour', () => {
  it('shows every step to a user who never saw the tour', () => {
    expect(planAutomaticTour(0, STEPS)).toEqual({ mode: 'welcome', manual: false, steps: STEPS });
  });

  it('shows only the steps added since the version the user saw', () => {
    expect(planAutomaticTour(1, STEPS)).toEqual({ mode: 'whats-new', manual: false, steps: [STEPS[2]] });
  });

  it('shows nothing to a user who is up to date', () => {
    expect(planAutomaticTour(tourVersion(STEPS), STEPS)).toBeNull();
  });
});

describe('recordTourOutcome', () => {
  it.each(['finished', 'dont-show-again'] as const)('marks the current version seen when %s', (outcome) => {
    recordTourOutcome('user-1', { manual: false }, outcome);

    expect(readSeenVersion('user-1')).toBe(APP_VERSION);
    expect(readSeenVersion('user-2')).toBe(0);
  });

  it('hides a skipped automatic tour for the session only', () => {
    recordTourOutcome('user-1', { manual: false }, 'skipped');

    expect(isTourSnoozed()).toBe(true);
    expect(readSeenVersion('user-1')).toBe(0);
  });

  it('changes nothing when the user skips a replay they asked for', () => {
    recordTourOutcome('user-1', { manual: true }, 'skipped');

    expect(isTourSnoozed()).toBe(false);
    expect(readSeenVersion('user-1')).toBe(0);
  });
});

describe('open tour', () => {
  it('opens the app tour automatically for a new user and records how it closed', () => {
    const { result } = renderHook(() => useOpenTour());

    act(() => startAutomaticTour('user-1'));
    expect(result.current?.plan).toEqual({ mode: 'welcome', manual: false, steps: APP_TOUR_STEPS });

    act(() => closeTour('finished'));
    expect(result.current).toBeNull();
    expect(readSeenVersion('user-1')).toBe(APP_VERSION);
  });

  it('does not open automatically once seen or snoozed, but always replays on demand', () => {
    const { result } = renderHook(() => useOpenTour());
    recordTourOutcome('user-1', { manual: false }, 'finished');

    act(() => startAutomaticTour('user-1'));
    expect(result.current).toBeNull();

    sessionStorage.setItem('toptech-tour-snoozed:app', '1');
    act(() => startAutomaticTour('user-2'));
    expect(result.current).toBeNull();

    act(() => startTour('user-1'));
    expect(result.current?.plan).toEqual({ mode: 'welcome', manual: true, steps: APP_TOUR_STEPS });
  });

  it('does not restart the tour while it is already showing', () => {
    const { result } = renderHook(() => useOpenTour());

    act(() => startAutomaticTour('user-1'));
    const openId = result.current?.id;
    act(() => startAutomaticTour('user-1'));

    expect(result.current?.id).toBe(openId);
  });

  it('dismisses the tour when the user leaves the page, recording nothing', () => {
    const { result } = renderHook(() => useOpenTour());

    act(() => startAutomaticTour('user-1'));
    act(() => dismissTour());

    expect(result.current).toBeNull();
    expect(isTourSnoozed()).toBe(false);
    expect(readSeenVersion('user-1')).toBe(0);
  });

  it('gives every opened tour a new id so the overlay restarts', () => {
    const { result } = renderHook(() => useOpenTour());

    act(() => startTour('user-1'));
    const firstId = result.current?.id;
    act(() => startTour('user-1'));

    expect(result.current?.id).not.toBe(firstId);
  });
});
