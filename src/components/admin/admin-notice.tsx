'use client';

import { m } from 'framer-motion';
import { AlertCircle, CheckCircle } from 'lucide-react';
import { fadeInDown } from '@/lib/constants/animations';
import { STATUS_COLORS } from '@/lib/constants/design-tokens';
import { cn } from '@/lib/utils';

const SIZE_CLASSES = {
  xs: { box: 'p-2 text-xs', icon: 'size-3 flex-shrink-0' },
  sm: { box: 'p-3 text-sm', icon: 'size-4' },
} as const;

interface AdminNoticeProps {
  type: 'success' | 'error';
  role: 'status' | 'alert';
  size?: keyof typeof SIZE_CLASSES;
  className?: string;
  children: React.ReactNode;
}

/** Animated success/error banner for admin forms; render it inside AnimatePresence. */
export function AdminNotice({ type, role, size = 'sm', className, children }: AdminNoticeProps): React.ReactNode {
  const colors = STATUS_COLORS[type === 'success' ? 'success' : 'danger'];
  const sizes = SIZE_CLASSES[size];
  const Icon = type === 'success' ? CheckCircle : AlertCircle;

  return (
    <m.div
      {...fadeInDown}
      exit={{ opacity: 0 }}
      role={role}
      className={cn(
        'rounded-lg border flex items-center gap-2',
        sizes.box,
        colors.bgSubtle,
        colors.border,
        colors.text,
        className,
      )}
    >
      <Icon className={sizes.icon} />
      {children}
    </m.div>
  );
}
