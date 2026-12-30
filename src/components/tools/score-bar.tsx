import { cn } from '@/lib/utils';
import { getScoreColors } from '@/lib/constants/design-tokens';

interface ScoreBarProps {
  label: string;
  score: number;
  max?: number;
}

/** Labelled progress bar for a sub-score, coloured with the shared score rule. */
export function ScoreBar({ label, score, max = 100 }: ScoreBarProps): React.ReactNode {
  const percentage = (score / max) * 100;
  const colors = getScoreColors(percentage);

  return (
    <div>
      <div className="flex justify-between text-sm mb-1">
        <span className="text-muted-foreground">{label}</span>
        <span className={cn('font-normal', colors.text)}>
          {score}/{max}
        </span>
      </div>
      <div className="h-2 bg-secondary rounded-full overflow-hidden">
        <div
          className={cn('h-full rounded-full transition-all duration-500', colors.bg)}
          style={{ width: `${percentage}%` }}
        />
      </div>
    </div>
  );
}
