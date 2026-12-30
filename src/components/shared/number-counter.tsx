'use client';

import { useEffect, useState, useRef } from 'react';
import { useInView, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface NumberCounterProps {
  value: number;
  suffix?: string;
  duration?: number;
  className?: string;
  animate?: boolean;
}

export function NumberCounter({
  value,
  suffix = '',
  duration = 2000,
  className,
  animate = true,
}: NumberCounterProps): React.ReactNode {
  const reduceMotion = useReducedMotion();
  const [count, setCount] = useState(animate ? 0 : value);
  const ref = useRef<HTMLSpanElement>(null);
  const isInView = useInView(ref, { once: true });
  const hasAnimated = useRef(false);

  // The server cannot know about reduced motion, so the first render never depends on it.
  const displayed = animate ? count : value;

  useEffect(() => {
    if (!animate) return;
    if (reduceMotion) {
      const frame = requestAnimationFrame(() => setCount(value));
      return () => cancelAnimationFrame(frame);
    }
    if (!isInView || hasAnimated.current) return;
    hasAnimated.current = true;

    const startTime = performance.now();

    function runAnimation(currentTime: number): void {
      const elapsed = currentTime - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const easeOut = 1 - Math.pow(1 - progress, 3);

      setCount(Math.round(value * easeOut));

      if (progress < 1) requestAnimationFrame(runAnimation);
    }

    requestAnimationFrame(runAnimation);
  }, [isInView, value, duration, animate, reduceMotion]);

  return (
    <span ref={ref} className={cn(className)}>
      {displayed}
      {suffix}
    </span>
  );
}
