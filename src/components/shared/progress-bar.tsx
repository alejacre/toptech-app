import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

interface StepProgressBarProps {
  steps: ReadonlyArray<{ id: string; title: string }>;
  currentStep: number;
  className?: string;
}

/** Where the person is in a wizard or a guided interview. */
export function StepProgressBar({ steps, currentStep, className }: StepProgressBarProps): React.ReactNode {
  const t = useTranslations('common');

  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">
          {t('progress.stepOf', { current: currentStep + 1, total: steps.length })}
        </span>
        <span className="text-foreground">{steps[currentStep]?.title}</span>
      </div>

      <div className="flex gap-1.5 md:gap-2">
        {steps.map((step, i) => (
          <div
            key={step.id}
            className={cn('h-1.5 flex-1 rounded-full transition-colors', i <= currentStep ? 'bg-accent' : 'bg-border')}
          />
        ))}
      </div>
    </div>
  );
}
