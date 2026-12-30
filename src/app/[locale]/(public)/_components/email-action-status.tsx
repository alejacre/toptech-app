'use client';

import { m } from 'framer-motion';
import { CheckCircle, XCircle, Loader2 } from 'lucide-react';
import { staggerItem } from '@/lib/constants/animations';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { IconCircle } from '@/components/shared/icon-circle';

export type EmailActionState = 'confirm' | 'loading' | 'success' | 'error';

interface EmailActionCopy {
  processingTitle: string;
  processingBody: string;
  successTitle: string;
  errorTitle: string;
  errorHint: string;
  emailLabel: string;
  goHome: string;
  backHome: string;
  /** Extra line above the home button on success (e.g. how to resubscribe). */
  successHint?: string;
  /** Copy for the `confirm` state: actions that must not run on a bare link open. */
  confirmTitle?: string;
  confirmBody?: string;
  confirmButton?: string;
}

interface EmailActionStatusProps {
  status: EmailActionState;
  message: string;
  email: string;
  copy: EmailActionCopy;
  /** Called by the `confirm` state's button. */
  onConfirm?: () => void;
}

/** Result card for the one-click email links (newsletter confirmation, unsubscribe). */
export function EmailActionStatus({ status, message, email, copy, onConfirm }: EmailActionStatusProps) {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <m.div {...staggerItem} className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="inline-block">
            <span className="font-display text-2xl font-bold text-foreground">TŌPTĒCH</span>
          </Link>
        </div>

        <div className="bg-card border border-border rounded-lg p-8 text-center">
          {status === 'confirm' && (
            <>
              <h1 className="font-display text-xl font-extrabold text-foreground mb-2">{copy.confirmTitle}</h1>
              <p className="text-muted-foreground mb-6">{copy.confirmBody}</p>
              <Button size="xl" onClick={onConfirm}>
                {copy.confirmButton}
              </Button>
            </>
          )}

          {status === 'loading' && (
            <>
              <IconCircle tone="neutral" className="mx-auto mb-6">
                <Loader2 className="text-accent-link animate-spin" />
              </IconCircle>
              <h1 className="font-display text-xl font-extrabold text-foreground mb-2">{copy.processingTitle}</h1>
              <p className="text-muted-foreground">{copy.processingBody}</p>
            </>
          )}

          {status === 'success' && (
            <>
              <IconCircle icon={CheckCircle} tone="success" className="mx-auto mb-6" />
              <h1 className="font-display text-xl font-extrabold text-foreground mb-2">{copy.successTitle}</h1>
              <p className="text-muted-foreground mb-4">{message}</p>
              {email && (
                <p className="text-sm text-muted-foreground mb-6">
                  {copy.emailLabel} <span className="font-normal text-foreground">{email}</span>
                </p>
              )}
              <div className="space-y-3">
                {copy.successHint && <p className="text-sm text-muted-foreground">{copy.successHint}</p>}
                <Button asChild size="xl">
                  <Link href="/">{copy.goHome}</Link>
                </Button>
              </div>
            </>
          )}

          {status === 'error' && (
            <>
              <IconCircle icon={XCircle} tone="danger" className="mx-auto mb-6" />
              <h1 className="font-display text-xl font-extrabold text-foreground mb-2">{copy.errorTitle}</h1>
              <p className="text-muted-foreground mb-6">{message}</p>
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">{copy.errorHint}</p>
                <Button asChild variant="secondary" size="xl">
                  <Link href="/">{copy.backHome}</Link>
                </Button>
              </div>
            </>
          )}
        </div>
      </m.div>
    </div>
  );
}
