'use client';

import { useRef } from 'react';
import { m, useInView } from 'framer-motion';
import { cn } from '@/lib/utils';
import { ANIMATION } from '@/lib/constants/design-tokens';

interface RevealWrapperProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  direction?: 'up' | 'down' | 'left' | 'right' | 'none';
  duration?: number;
  once?: boolean;
}

const DIRECTION_OFFSETS = {
  up: { y: ANIMATION.reveal.offset, x: 0 },
  down: { y: -ANIMATION.reveal.offset, x: 0 },
  left: { y: 0, x: ANIMATION.reveal.offset },
  right: { y: 0, x: -ANIMATION.reveal.offset },
  none: { y: 0, x: 0 },
};

const VISIBLE = { opacity: 1, y: 0, x: 0 };

export function RevealWrapper({
  children,
  className,
  delay = 0,
  direction = 'up',
  duration = ANIMATION.duration.slow,
  once = true,
}: RevealWrapperProps): React.ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const isInView = useInView(ref, { once, margin: '-100px' });
  const { x, y } = DIRECTION_OFFSETS[direction];

  const hidden = { opacity: 0, y, x };

  return (
    <m.div
      ref={ref}
      className={cn(className)}
      initial={hidden}
      animate={isInView ? VISIBLE : hidden}
      transition={{ duration, delay, ease: ANIMATION.ease.default }}
    >
      {children}
    </m.div>
  );
}
