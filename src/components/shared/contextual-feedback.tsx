'use client';

import { useState, useEffect, useRef } from 'react';
import { m, AnimatePresence } from 'framer-motion';
import { staggerItem } from '@/lib/constants/animations';
import { AlertCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

type FeedbackFeature = 'cvRoast' | 'salaryRadar' | 'brandBoost' | 'resumeBuilder';
type FeedbackStatus = 'idle' | 'submitting' | 'success' | 'error';

interface ContextualFeedbackProps {
  feature: FeedbackFeature;
  analysisId?: string;
  className?: string;
  onSubmitted?: () => void;
}

export function ContextualFeedback({
  feature,
  analysisId,
  className,
  onSubmitted,
}: ContextualFeedbackProps): React.ReactNode {
  const tFeedback = useTranslations('shared.feedback');
  const tAria = useTranslations('common.aria');
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<FeedbackStatus>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [isVisible, setIsVisible] = useState(true);
  const [hideAfterSuccess, setHideAfterSuccess] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!hideAfterSuccess) return;
    const id = setTimeout(() => setIsVisible(false), 3000);
    return () => clearTimeout(id);
  }, [hideAfterSuccess]);

  useEffect(() => {
    if (!textareaRef.current) return;
    textareaRef.current.style.height = 'auto';
    textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 96)}px`;
  }, [message]);

  async function handleSubmit(): Promise<void> {
    if (message.trim().length < 10) {
      setStatus('error');
      setErrorMessage(tFeedback('minLengthError'));
      return;
    }

    setStatus('submitting');
    setErrorMessage('');

    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: message.trim(),
          feature,
          pageUrl: typeof window !== 'undefined' ? window.location.href : '',
          analysisId: analysisId || undefined,
        }),
      });
      if (!res.ok) throw new Error('feedback_failed');

      setStatus('success');
      onSubmitted?.();
      setHideAfterSuccess(true);
    } catch {
      setStatus('error');
      setErrorMessage(tFeedback('sendError'));
    }
  }

  function handleKeyDown(e: React.KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  }

  const canSubmit = message.trim().length >= 10 && status !== 'submitting';

  if (!isVisible) return null;

  return (
    <AnimatePresence>
      <m.div
        {...staggerItem}
        exit={{ opacity: 0, y: -10 }}
        transition={{ ease: [0.16, 1, 0.3, 1], duration: 0.4 }}
        className={cn('rounded-lg border border-border bg-card p-5', className)}
      >
        {status === 'success' ? (
          <p role="status" className="text-sm text-foreground">
            {tFeedback('success')}
          </p>
        ) : (
          <div className="space-y-3">
            <p className="font-display text-base font-bold text-foreground">{tFeedback('title')}</p>
            <textarea
              aria-label={tAria('feedback')}
              ref={textareaRef}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                if (status === 'error') setStatus('idle');
              }}
              onKeyDown={handleKeyDown}
              placeholder={tFeedback('placeholder')}
              rows={2}
              disabled={status === 'submitting'}
              className={cn(
                'block w-full min-h-[64px] max-h-[120px] resize-none overflow-y-auto scrollbar-hide',
                'rounded-lg border border-border bg-background px-4 py-2.5',
                'focus:border-accent/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                'text-foreground placeholder:text-muted-foreground transition-colors',
                status === 'submitting' && 'opacity-50',
              )}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
                {status === 'error' && errorMessage && (
                  <>
                    <AlertCircle className="size-4 flex-shrink-0" aria-hidden="true" />
                    {errorMessage}
                  </>
                )}
              </p>
              <Button onClick={handleSubmit} disabled={!canSubmit} variant="outline">
                {tFeedback('send')}
              </Button>
            </div>
          </div>
        )}
      </m.div>
    </AnimatePresence>
  );
}
