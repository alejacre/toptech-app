'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ConsentCheckbox } from '@/components/shared/consent-checkbox';
import { FormField } from '@/components/shared/form-field';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';
import { CONSENT_VERSION, type DiagnosticCopy } from '@/lib/career-diagnostic/copy';
import type { DiagnosticAnswer, Segment } from '@/lib/career-diagnostic/engine';
import { currentDiagnosticOrigin } from '@/lib/career-diagnostic/funnel-beacon';

type FieldError = 'name' | 'email' | 'linkedinUrl' | 'generic' | 'rateLimited';

interface DiagnosticCaptureProps {
  copy: DiagnosticCopy;
  formVersion: string;
  answers: readonly DiagnosticAnswer[];
  /** Long form P12; never sent to analytics. */
  freeText?: string;
  /** The segment already on screen, for analytics only. */
  segment: Segment;
}

/**
 * The optional lead form under the result ("¿te lo mando por email?"): name,
 * email, optional LinkedIn, an optional unticked marketing opt-in and the
 * privacy notice under the submit button. The result is already visible; this
 * only stores the lead and sends the report email.
 */
export function DiagnosticCapture({ copy, formVersion, answers, freeText, segment }: DiagnosticCaptureProps) {
  const locale = useLocale();
  const { captureEvent } = usePostHogCapture();
  const [form, setForm] = useState({ name: '', email: '', linkedinUrl: '', website: '' });
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<FieldError | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const sentRef = useRef<HTMLElement>(null);

  // The form unmounts on success: move focus to the confirmation so it is read out.
  useEffect(() => {
    if (sentTo) sentRef.current?.focus();
  }, [sentTo]);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    // Read at submit time: same page load, so the URL still holds the campaign.
    const visitOrigin = currentDiagnosticOrigin();
    try {
      const res = await fetch('/api/career-diagnostic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          formVersion,
          answers,
          ...(freeText?.trim() ? { freeText } : {}),
          consentVersion: CONSENT_VERSION,
          marketingOptIn,
          locale,
          origin: visitOrigin,
        }),
      });
      if (!res.ok) {
        const failure = (await res.json().catch(() => ({}))) as { field?: FieldError };
        setError(res.status === 429 ? 'rateLimited' : (failure.field ?? 'generic'));
        return;
      }
      // The stored segment is the server's: it scores again with the same engine (a rule change bumps formVersion).
      const stored = ((await res.json().catch(() => ({}))) as { segment?: Segment }).segment;
      captureEvent('career_diagnostic_submitted', { form_version: formVersion, segment: stored ?? segment });
      setSentTo(form.email.trim());
    } catch {
      setError('generic');
    } finally {
      setSubmitting(false);
    }
  }

  if (sentTo) {
    return (
      <section
        ref={sentRef}
        tabIndex={-1}
        role="status"
        className="mt-8 flex gap-3 focus:outline-none rounded-lg border border-success/40 bg-success/10 p-5"
      >
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
        <p className="font-bold leading-snug text-foreground">{copy.capture.sent(sentTo)}</p>
      </section>
    );
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-labelledby="diagnostic-capture"
      className="mt-8 rounded-lg border border-border bg-card p-5 md:p-6"
    >
      <h2 id="diagnostic-capture" className="font-display font-extrabold text-2xl leading-tight text-foreground">
        {copy.capture.title}
      </h2>

      <div className="mt-6 space-y-4">
        <FormField label={copy.capture.name} required>
          {(id) => (
            <Input
              id={id}
              autoComplete="given-name"
              required
              maxLength={100}
              value={form.name}
              aria-invalid={error === 'name'}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          )}
        </FormField>
        <FormField label={copy.capture.email} required>
          {(id) => (
            <Input
              id={id}
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={form.email}
              aria-invalid={error === 'email'}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          )}
        </FormField>
        <FormField label={copy.capture.linkedin}>
          {(id) => (
            <Input
              id={id}
              type="url"
              inputMode="url"
              placeholder="linkedin.com/in/..."
              maxLength={300}
              value={form.linkedinUrl}
              aria-invalid={error === 'linkedinUrl'}
              onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })}
            />
          )}
        </FormField>
        {/* Honeypot: hidden from people and assistive tech; bots fill it. */}
        <div aria-hidden="true" className="sr-only">
          <label htmlFor="diagnostic-website">Website</label>
          <input
            id="diagnostic-website"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={form.website}
            onChange={(e) => setForm({ ...form, website: e.target.value })}
          />
        </div>
        <ConsentCheckbox id="diagnostic-marketing" checked={marketingOptIn} onChange={setMarketingOptIn}>
          {copy.capture.marketingOptIn}
        </ConsentCheckbox>
      </div>

      {error && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {copy.capture.errors[error]}
        </p>
      )}

      <Button
        type="submit"
        variant="outline"
        size="lg"
        disabled={submitting || !form.name.trim() || !form.email.trim()}
        className="mt-6 w-full md:w-auto"
      >
        {submitting ? (
          <>
            <Loader2 className="animate-spin" aria-hidden="true" />
            {copy.capture.submitting}
          </>
        ) : (
          copy.capture.submit
        )}
      </Button>
      <p className="mt-3 text-xs text-muted-foreground leading-relaxed">
        {copy.capture.notice}{' '}
        <Link href="/privacy" target="_blank" className="text-accent-link underline underline-offset-2">
          {copy.capture.privacyLink}
        </Link>
        .
      </p>
    </form>
  );
}
