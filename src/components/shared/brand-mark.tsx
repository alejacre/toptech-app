import Image from 'next/image';
import { cn } from '@/lib/utils';

interface BrandMarkProps {
  /** Size utility for the square mark, e.g. `size-8`. */
  className?: string;
  /** `sizes` hint for next/image (the rendered width). */
  sizes: string;
  priority?: boolean;
}

/**
 * TŌPTĒCH round logo, swapping to the dark artwork under the `.dark` theme.
 * Decorative: it always sits next to the visible wordmark or page title.
 */
export function BrandMark({ className, sizes, priority = false }: BrandMarkProps): React.ReactElement {
  return (
    <div className={cn('relative shrink-0', className)}>
      <Image
        src="/images/toptechlogo.webp"
        alt=""
        fill
        sizes={sizes}
        className="object-contain rounded-full dark:hidden"
        priority={priority}
      />
      <Image
        src="/images/toptechlogo-dark.webp"
        alt=""
        fill
        sizes={sizes}
        className="object-contain rounded-full hidden dark:block"
      />
    </div>
  );
}
