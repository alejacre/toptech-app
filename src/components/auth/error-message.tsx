import { m } from 'framer-motion';
import { fadeInDown } from '@/lib/constants/animations';
import { AlertCircle } from 'lucide-react';

interface ErrorMessageProps {
  error: string | null;
  /** A next step shown after the message, such as a link to recover the password. */
  action?: React.ReactNode;
}

export function ErrorMessage({ error, action }: ErrorMessageProps) {
  if (!error) return null;

  return (
    <m.div
      {...fadeInDown}
      role="alert"
      className="mb-4 p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-destructive text-sm flex items-center gap-2"
    >
      <AlertCircle className="size-4 flex-shrink-0" />
      <span>
        {error}
        {action && <> {action}</>}
      </span>
    </m.div>
  );
}
