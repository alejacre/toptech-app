import * as React from 'react';
import { cn } from '@/lib/utils';
import { fieldVariants, type FieldSize, type FieldVariant } from '@/components/ui/input';

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  variant?: FieldVariant;
  size?: FieldSize;
  ref?: React.Ref<HTMLTextAreaElement>;
}

function Textarea({ className, variant, size, ref, ...props }: TextareaProps) {
  return (
    <textarea
      className={cn(fieldVariants({ variant, size }), 'min-h-[6rem] resize-y leading-relaxed', className)}
      ref={ref}
      {...props}
    />
  );
}

export { Textarea };
