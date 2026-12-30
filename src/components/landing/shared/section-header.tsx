import { cn } from '@/lib/utils';
import { RevealWrapper } from './reveal-wrapper';

interface SectionHeaderProps {
  /** id for the h2, so the section can be `aria-labelledby` it. */
  id?: string;
  title: string;
  subtitle?: string;
  align?: 'left' | 'center' | 'right';
  className?: string;
  titleClassName?: string;
}

const ALIGNMENT_CLASSES = {
  left: 'text-left',
  center: 'text-center mx-auto',
  right: 'text-right ml-auto',
};

export function SectionHeader({
  id,
  title,
  subtitle,
  align = 'left',
  className,
  titleClassName,
}: SectionHeaderProps): React.ReactNode {
  return (
    <div className={cn('max-w-3xl mb-8', ALIGNMENT_CLASSES[align], className)}>
      <RevealWrapper delay={0.1}>
        <h2
          id={id}
          className={cn(
            'font-display text-2xl md:text-3xl lg:text-4xl font-bold tracking-tight text-foreground',
            titleClassName,
          )}
        >
          {title}
        </h2>
      </RevealWrapper>

      {subtitle && (
        <RevealWrapper delay={0.2}>
          <p className="mt-2 text-base md:text-lg text-muted-foreground">{subtitle}</p>
        </RevealWrapper>
      )}
    </div>
  );
}
