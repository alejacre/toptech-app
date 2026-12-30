'use client';

import { useEffect } from 'react';
import { useCurrentUser } from '@/hooks/use-current-user';
import { takePendingSignup } from '@/lib/auth/signup-pending';
import { useConsentVersion } from '@/lib/consent';
import { capture, identify, isCapturing, POSTHOG_READY_EVENT, resetIdentity } from '@/lib/posthog';

// Per page load, not per mount: the extras remount when navigation crosses route groups,
// and a remount must neither identify again nor reset the person while the session loads.
const sent = { identified: null as string | null, signupCaptured: null as string | null };

export function PostHogIdentity() {
  const { user, isAuthenticated, isLoading } = useCurrentUser();
  // Re-runs on consent changes and when PostHog starts (it may start after this
  // mounts), so a person who signs up before accepting analytics is identified on accept.
  const consentVersion = useConsentVersion({ alsoOn: POSTHOG_READY_EVENT });

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated || !user) {
      if (sent.identified) {
        resetIdentity();
        sent.identified = null;
        sent.signupCaptured = null;
      }
      return;
    }

    // Nothing is sent (or marked as sent) until PostHog runs with consent; an
    // opt-out resets PostHog, so the person is identified again on the next opt-in.
    if (!isCapturing()) {
      sent.identified = null;
      return;
    }

    const userId = user._id as string;
    if (sent.identified !== userId) {
      // Another account without a signed-out state between (a sign-in over a session):
      // drop the previous person first, so its events and properties do not merge.
      if (sent.identified) {
        resetIdentity();
        sent.signupCaptured = null;
      }
      // Account id only: no email or other contact data goes to PostHog.
      identify(userId, {
        is_admin: user.isAdmin === true,
        is_tester: user.isTester === true,
      });
      sent.identified = userId;
    }

    const created = user.createdAt ?? user._creationTime;
    if (sent.signupCaptured !== userId && typeof created === 'number') {
      const method = takePendingSignup(created);
      if (method) capture('signup_completed', { method, user_id: userId });
      sent.signupCaptured = userId;
    }
  }, [isAuthenticated, isLoading, user, consentVersion]);

  return null;
}
