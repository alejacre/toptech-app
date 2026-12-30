import { useState } from 'react';

/**
 * Runs `adjust` during render when any entry of `deps` changed since the previous
 * render; never on the first render. This is React's "adjusting some state when a
 * prop changes" pattern: `adjust` may only call this component's own state
 * setters, and React re-renders once with the adjusted state before committing,
 * so the stale values never reach the DOM (a setState inside useEffect paints
 * them first and then re-renders). Seed the initial state from the same values
 * in the `useState` initializer.
 *
 * https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
 */
export function useAdjustOnChange(adjust: () => void, deps: readonly unknown[]): void {
  const [previous, setPrevious] = useState(deps);
  if (previous.length !== deps.length || deps.some((dep, index) => !Object.is(dep, previous[index]))) {
    setPrevious(deps);
    adjust();
  }
}
