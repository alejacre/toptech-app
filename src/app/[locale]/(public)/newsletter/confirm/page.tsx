'use client';

import { useEffect, useState, Suspense, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation } from 'convex/react';
import { useTranslations } from 'next-intl';
import { api } from '../../../../../../convex/_generated/api';
import { FullPageSpinner } from '@/components/shared/spinner';
import { EmailActionStatus, type EmailActionState } from '../../_components/email-action-status';

function ConfirmContent() {
  const t = useTranslations('pages.newsletterConfirm');
  const searchParams = useSearchParams();
  const token = searchParams.get('token');

  const [status, setStatus] = useState<EmailActionState>('loading');
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const hasRun = useRef(false);

  const confirmSubscription = useMutation(api.newsletter.confirmSubscription);

  useEffect(() => {
    // Prevent double execution in StrictMode
    if (hasRun.current) return;
    hasRun.current = true;

    async function confirm() {
      if (!token) {
        setStatus('error');
        setMessage(t('invalidLink'));
        return;
      }

      try {
        const result = await confirmSubscription({ token });

        if (result.success) {
          setStatus('success');
          setEmail(result.email || '');
          setMessage(t('successBody'));
        } else {
          setStatus('error');
          setMessage(t(result.errorCode));
        }
      } catch {
        setStatus('error');
        setMessage(t('unexpected'));
      }
    }

    void confirm();
  }, [token, t, confirmSubscription]);

  return (
    <EmailActionStatus
      status={status}
      message={message}
      email={email}
      copy={{
        processingTitle: t('processingTitle'),
        processingBody: t('processingBody'),
        successTitle: t('successTitle'),
        errorTitle: t('errorTitle'),
        errorHint: t('errorHint'),
        emailLabel: t('emailLabel'),
        goHome: t('goHome'),
        backHome: t('backHome'),
      }}
    />
  );
}

export default function NewsletterConfirmPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <ConfirmContent />
    </Suspense>
  );
}
