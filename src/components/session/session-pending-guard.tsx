import type { ReactNode } from 'react';

interface SessionPendingGuardProps {
  /** True while a statically rendered page does not know the session yet. */
  pending: boolean;
  /** Neutral, same-size stand-in shown instead of the guest view to a browser with a session. */
  placeholder: ReactNode;
  /** The guest view. */
  children: ReactNode;
}

/**
 * Guest-only markup on a statically rendered page. While the session is pending it
 * renders both the guest view and the placeholder, and CSS (`html[data-session]`, set
 * before the first paint by `sessionHintScript`) shows exactly one: guests and crawlers
 * get the guest view, a signed-in browser the placeholder. The wrapper is always the
 * first child, so the guest view keeps its state once the session is known.
 */
export function SessionPendingGuard({ pending, placeholder, children }: SessionPendingGuardProps): ReactNode {
  return (
    <>
      <div className="contents" data-session-guest={pending ? '' : undefined}>
        {children}
      </div>
      {pending && (
        <div className="contents" data-session-placeholder="">
          {placeholder}
        </div>
      )}
    </>
  );
}
