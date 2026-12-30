'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface TextInputCardProps {
  textResponse: string;
  onChange: (text: string) => void;
  onSubmit: () => void;
  isSubmitting: boolean;
  disabled: boolean;
  minChars: number;
  submitLabel: string;
}

export function TextInputCard({
  textResponse,
  onChange,
  onSubmit,
  isSubmitting,
  disabled,
  minChars,
  submitLabel,
}: TextInputCardProps) {
  const t = useTranslations('tools.mockInterview.input');

  const isInputDisabled = disabled || isSubmitting;
  const isSubmitDisabled = textResponse.trim().length < minChars || isSubmitting;
  const buttonLabel = isSubmitting ? t('analyzing') : submitLabel;

  function handleChange(event: React.ChangeEvent<HTMLTextAreaElement>): void {
    onChange(event.target.value);
  }

  return (
    <div className="space-y-3">
      <textarea
        aria-label={t('placeholder')}
        value={textResponse}
        onChange={handleChange}
        placeholder={t('placeholder')}
        disabled={isInputDisabled}
        className={cn(
          'w-full min-h-[200px] p-4 rounded-lg border border-border',
          'bg-background text-foreground placeholder:text-muted-foreground',
          'focus:outline-none focus:ring-2 focus:ring-accent/50',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          'resize-none',
        )}
      />
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">
          {t('charCount', { count: textResponse.length, min: minChars })}
        </span>
        <Button onClick={onSubmit} disabled={isSubmitDisabled}>
          {buttonLabel}
        </Button>
      </div>
    </div>
  );
}
