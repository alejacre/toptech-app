'use client';

import { useEffect, useRef } from 'react';
import { useMutation } from 'convex/react';
import { useLocale } from 'next-intl';
import { api } from '../../../convex/_generated/api';
import { useCurrentUser } from '@/hooks/use-current-user';
import { takeMarketingOptIn } from '@/lib/newsletter/marketing-opt-in';

/** Applies the signup checkbox once the new account has a session (see marketing-opt-in.ts). */
export function MarketingOptInSync() {
  const { user, isAuthenticated } = useCurrentUser();
  const subscribeSelf = useMutation(api.newsletter.subscribeSelf);
  const locale = useLocale();
  const doneFor = useRef<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated || !user || doneFor.current === user._id) return;
    doneFor.current = user._id;
    if (!takeMarketingOptIn(user.createdAt ?? user._creationTime)) return;
    subscribeSelf({ locale }).catch((error: unknown) => console.warn('marketing opt-in failed:', error));
  }, [isAuthenticated, user, subscribeSelf, locale]);

  return null;
}
