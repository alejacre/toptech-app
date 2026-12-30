'use client';

import { useState, Suspense, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation } from 'convex/react';
import { useTranslations } from 'next-intl';
import { api } from '../../../../../convex/_generated/api';
import { FullPageSpinner } from '@/components/shared/spinner';
import { EmailActionStatus, type EmailActionState } from '../_components/email-action-status';

/**
 * Opening the link only asks for confirmation. Mail security scanners open
 * links in a real browser (and run JavaScript), so unsubscribing on load would
 * opt people out and burn their single-use token. Mail clients use the
 * RFC 8058 one-click POST to /api/unsubscribe instead.
 */
function UnsubscribeContent() {
  const t = useTranslations('pages.unsubscribe');
  const searchParams = useSearchParams();
  const token = searchParams.get('token');

  const [status, setStatus] = useState<EmailActionState>(token ? 'confirm' : 'error');
  const [message, setMessage] = useState(token ? '' : t('invalidLink'));
  const [email, setEmail] = useState('');
  const inFlight = useRef(false);

  const validateAndUnsubscribe = useMutation(api.newsletterEditions.validateAndUnsubscribe);

  async function unsubscribe() {
    if (!token || inFlight.current) return;
    inFlight.current = true;
    setStatus('loading');
    try {
      const result = await validateAndUnsubscribe({ token });

      if (result.success) {
        setStatus('success');
        setEmail(result.email || '');
        setMessage(t(result.scope === 'jobSearch' ? 'successReminders' : 'success'));
      } else {
        setStatus('error');
        setMessage(result.errorCode ? t(result.errorCode) : t('failed'));
      }
    } catch {
      setStatus('error');
      setMessage(t('unexpected'));
    }
  }

  return (
    <EmailActionStatus
      status={status}
      message={message}
      email={email}
      onConfirm={() => void unsubscribe()}
      copy={{
        confirmTitle: t('confirmTitle'),
        confirmBody: t('confirmBody'),
        confirmButton: t('confirmButton'),
        processingTitle: t('processingTitle'),
        processingBody: t('processingBody'),
        successTitle: t('successTitle'),
        errorTitle: t('errorTitle'),
        errorHint: t('errorHint'),
        emailLabel: t('emailLabel'),
        goHome: t('goHome'),
        backHome: t('backHome'),
        successHint: t('resubscribeHint'),
      }}
    />
  );
}

export default function UnsubscribePage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <UnsubscribeContent />
    </Suspense>
  );
}
