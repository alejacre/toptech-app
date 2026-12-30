'use client';

import { useId, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { InfoTip } from '@/components/ui/info-tip';

interface FormFieldProps {
  label: ReactNode;
  htmlFor?: string;
  required?: boolean;
  /** Secondary explanation, shown in a tooltip next to the label. */
  hint?: string;
  children: ReactNode | ((id: string) => ReactNode);
  className?: string;
}

/** A field with its one label. Optional fields say so; required is the default and only screen readers hear it. */
export function FormField({ label, htmlFor, required = false, hint, children, className }: FormFieldProps): ReactNode {
  const tLabels = useTranslations('common.labels');
  const autoId = useId();
  const fieldId = htmlFor ?? autoId;

  return (
    <div className={className}>
      <div className="mb-1.5 flex items-center gap-2 md:mb-2">
        <label htmlFor={fieldId} className="text-sm font-normal text-foreground">
          {label}
        </label>
        {required ? (
          <span className="sr-only">{tLabels('required')}</span>
        ) : (
          <span className="text-xs text-muted-foreground">{tLabels('optional')}</span>
        )}
        {hint && <InfoTip text={hint} />}
      </div>
      {typeof children === 'function' ? children(fieldId) : children}
    </div>
  );
}
