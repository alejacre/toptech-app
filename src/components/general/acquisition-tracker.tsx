'use client';

import { useEffect } from 'react';
import { useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '../../../convex/_generated/api';
import { INVALID_CAPTURED_AT } from '../../../convex/lib/acquisition';
import { getCookieConsent, useConsentVersion } from '@/lib/consent';
import { useCurrentUser } from '@/hooks/use-current-user';
import {
  capturePendingTouch,
  claimForgetForSession,
  clearForgetForSession,
  clearStoredTouch,
  countFailedSend,
  dropAuthReturnParam,
  landingHref,
  persistPendingTouch,
  readStoredTouch,
  readTouchFromLocation,
} from '@/lib/acquisition';

// Per page load, not per mount: the extras remount when navigation crosses route groups,
// and the landing touch is read and sent (or retried) once per page load.
const pageLoad = { landingRead: false, sentFor: null as string | null };

/**
 * First-touch attribution: remembers the campaign of the landing page load
 * and, once the visitor signs in, sends it to Convex a single time. Nothing
 * is stored or sent without analytics consent; revoking consent forgets it,
 * here and (for a signed-in visitor) on the server.
 */
export function AcquisitionTracker() {
  const { user, isAuthenticated } = useCurrentUser();
  const recordFirstTouch = useMutation(api.acquisition.recordFirstTouch);
  const forgetFirstTouch = useMutation(api.acquisition.forgetFirstTouch);
  // Bumped on consent changes, so a visitor already signed in still sends.
  const consentVersion = useConsentVersion({
    onChange: (consent) => {
      if (consent.analytics) {
        persistPendingTouch();
        clearForgetForSession();
      } else {
        clearStoredTouch();
        // An explicit withdrawal always forgets on the server, even if this
        // tab forgot earlier and analytics were granted in another tab since.
        clearForgetForSession();
      }
    },
  });

  useEffect(() => {
    if (pageLoad.landingRead) return;
    pageLoad.landingRead = true;
    const touch = readTouchFromLocation(landingHref(), document.referrer, window.location.hostname);
    if (touch) capturePendingTouch(touch, Date.now());
    dropAuthReturnParam();
    if (getCookieConsent()?.analytics) persistPendingTouch();
  }, []);

  // Without analytics consent the server keeps no touch for this user, even
  // one recorded earlier or from another device: once per browser session.
  useEffect(() => {
    if (!isAuthenticated || !user) return;
    const consent = getCookieConsent();
    if (!consent) return;
    // Granted (maybe in another tab): a later withdrawal must forget again.
    if (consent.analytics) {
      clearForgetForSession();
      return;
    }
    if (!claimForgetForSession(user._id as string)) return;

    forgetFirstTouch({}).catch((error: unknown) => {
      // Not forgotten yet: drop the marker so the next page load tries again.
      clearForgetForSession();
      console.warn('[acquisition] Could not forget the first touch:', error);
    });
  }, [isAuthenticated, user, forgetFirstTouch, consentVersion]);

  useEffect(() => {
    if (!isAuthenticated || !user) return;
    const userId = user._id as string;
    // The user whose touch this page load already sent (or tried to).
    if (pageLoad.sentFor === userId) return;

    const stored = readStoredTouch();
    if (!stored) return;
    pageLoad.sentFor = userId;

    if (!getCookieConsent()?.analytics) {
      clearStoredTouch();
      return;
    }

    // Every answer is final (recorded, already recorded, too late, stale,
    // empty), and so is the mutation refusing this touch (INVALID_CAPTURED_AT).
    // Any other failure (an expired session, an older backend still deployed
    // during a release rejecting the new arguments) keeps the touch for a later
    // page load, up to MAX_TOUCH_SEND_ATTEMPTS; `pageLoad` stops a retry on this one.
    recordFirstTouch({ ...stored.touch, capturedAt: stored.capturedAt, ageMs: Date.now() - stored.capturedAt }).then(
      clearStoredTouch,
      (error: unknown) => {
        if (error instanceof ConvexError && error.data === INVALID_CAPTURED_AT) {
          console.warn('[acquisition] First touch rejected:', error);
          clearStoredTouch();
        } else if (!readStoredTouch() || !getCookieConsent()?.analytics) {
          // Cleared while in flight (consent withdrawn): nothing left to count.
          console.warn('[acquisition] Could not record the first touch:', error);
        } else if (countFailedSend()) {
          console.warn('[acquisition] First touch dropped after repeated failures:', error);
          clearStoredTouch();
        } else {
          console.warn('[acquisition] Could not record the first touch; a later page load retries:', error);
        }
      },
    );
  }, [isAuthenticated, user, recordFirstTouch, consentVersion]);

  return null;
}
