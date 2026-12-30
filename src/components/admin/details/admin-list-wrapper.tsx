'use client';

import type { ReactNode } from 'react';
import { AdminListSkeleton } from '@/components/admin/admin-list-skeleton';

interface AdminListWrapperProps<T> {
  data: T[] | undefined;
  emptyMessage: string;
  children: (items: T[]) => ReactNode;
}

/**
 * Shared wrapper for admin detail lists.
 * Handles loading and empty states consistently.
 */
export function AdminListWrapper<T>({ data, emptyMessage, children }: AdminListWrapperProps<T>) {
  if (!data) return <AdminListSkeleton />;

  if (data.length === 0) {
    return <div className="text-center py-8 text-sm text-muted-foreground">{emptyMessage}</div>;
  }

  return <>{children(data)}</>;
}
