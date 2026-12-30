'use client';

import { m } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { getScoreColors } from '@/lib/constants/design-tokens';
import { NumberCounter } from './number-counter';

interface ScoreCircleProps {
  score: number;
  size?: 'sm' | 'lg';
  showRing?: boolean;
  /** Text under the large circle; defaults to the translated "out of 100". Pass "" to hide it. */
  label?: string;
  animate?: boolean;
}

export function ScoreCircle({
  score,
  size = 'lg',
  showRing = false,
  label,
  animate = true,
}: ScoreCircleProps): React.ReactNode {
  const t = useTranslations('common.labels');
  const isLarge = size === 'lg';
  const labelText = label ?? t('outOf100');

  // SVG ring calculations
  const ringSize = isLarge ? 128 : 48;
  const strokeWidth = isLarge ? 6 : 3;
  const radius = (ringSize - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (score / 100) * circumference;
  const colors = getScoreColors(score);

  return (
    <div className={cn('relative flex flex-col items-center', isLarge ? 'w-24 h-auto md:w-32' : 'w-12 h-auto')}>
      {/* SVG Progress Ring */}
      {showRing && (
        <svg
          className={cn('absolute top-0 -rotate-90', isLarge ? 'size-24 md:size-32' : 'size-12')}
          viewBox={`0 0 ${ringSize} ${ringSize}`}
        >
          {/* Background ring */}
          <circle
            cx={ringSize / 2}
            cy={ringSize / 2}
            r={radius}
            fill="none"
            className="stroke-border"
            strokeWidth={strokeWidth}
          />
          {/* Progress ring */}
          <m.circle
            cx={ringSize / 2}
            cy={ringSize / 2}
            r={radius}
            fill="none"
            className={colors.stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            initial={{ strokeDashoffset: circumference }}
            animate={{ strokeDashoffset }}
            transition={{ duration: 1.2, ease: [0.4, 0, 0.2, 1] }}
          />
        </svg>
      )}

      {/* Score circle */}
      <div
        className={cn(
          'rounded-full border flex items-center justify-center flex-col',
          isLarge ? 'size-24 md:size-32' : 'size-12',
          colors.bgSubtle,
          colors.border,
        )}
      >
        <span className={cn('font-bold', isLarge ? 'text-3xl md:text-4xl' : 'text-lg', colors.text)}>
          <NumberCounter value={score} animate={animate} duration={1200} />
        </span>
      </div>

      {/* Label below */}
      {isLarge && labelText && <span className="text-xs text-muted-foreground mt-1">{labelText}</span>}
    </div>
  );
}
