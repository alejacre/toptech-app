'use client';

import type { ReactNode } from 'react';
import type { Id } from '../../../convex/_generated/dataModel';
import { DetailPageLoading, DetailPageNotFound, DetailPageUnauthorized } from '@/components/shared/detail-page-states';
import { useCurrentUser } from '@/hooks/use-current-user';

/** Query args for a saved result, or `'skip'` until the visitor is signed in. */
export function useSavedResultArgs<TId>(id: TId): { id: TId } | 'skip' {
  const { isAuthenticated } = useCurrentUser();
  return isAuthenticated ? { id } : 'skip';
}

interface SavedResultPageProps<T extends { userId: Id<'users'> }> {
  /** The row from its `getById` query (queried with `useSavedResultArgs`): undefined while loading. */
  record: T | null | undefined;
  children: (record: T) => ReactNode;
}

/**
 * The page of one saved tool result (`/cv-roast/<id>`...): sign-in, loading
 * and not-found states, then the owner's result in the page container.
 */
export function SavedResultPage<T extends { userId: Id<'users'> }>({ record, children }: SavedResultPageProps<T>) {
  const { isLoading, isAuthenticated, user } = useCurrentUser();

  if (isLoading) return <DetailPageLoading />;
  if (!isAuthenticated) return <DetailPageUnauthorized isAuthenticated={false} />;
  if (record === undefined) return <DetailPageLoading />;
  // Missing and non-owned records are deliberately indistinguishable.
  if (record === null || user?._id !== record.userId) return <DetailPageNotFound />;

  return <div className="container mx-auto px-4 py-4 md:py-8 max-w-5xl">{children(record)}</div>;
}
