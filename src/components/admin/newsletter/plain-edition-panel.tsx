'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useAction, useMutation, useQuery } from 'convex/react';
import { Send } from 'lucide-react';
import { api } from '../../../../convex/_generated/api';
import type { Doc, Id } from '../../../../convex/_generated/dataModel';
import { DEFAULT_PLAIN_SENDER } from '../../../../convex/lib/plainEmail';
import { AdminPanel } from '@/components/admin/admin-panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { ErrorAlert } from '@/components/shared/error-alert';
import { EditionStats } from './edition-stats';

type Edition = Doc<'newsletterEditions'>;
type Translate = ReturnType<typeof useTranslations<'admin.newsletter.plain'>>;

interface PlainEditionPanelProps {
  edition: Edition;
}

/**
 * A plain campaign edition: the exact email recipients get (server-rendered,
 * sandboxed), who it goes to, its engagement and a test send to one address.
 * Its content and audience are written through the admin MCP
 * (`newsletter_create_plain_edition`, `newsletter_update_plain_edition`).
 */
export function PlainEditionPanel({ edition }: PlainEditionPanelProps): React.ReactNode {
  return (
    <div className="space-y-4">
      <EmailFacts edition={edition} />
      <AudienceSummary edition={edition} />
      <EditionStats editionIds={[edition._id]} />
      <EmailPreview edition={edition} />
      <TestSendForm editionId={edition._id} />
    </div>
  );
}

function EmailFacts({ edition }: { edition: Edition }): React.ReactNode {
  const t = useTranslations('admin.newsletter.plain');
  const sender = edition.plain?.sender ?? DEFAULT_PLAIN_SENDER;
  const facts = [
    { label: t('subject'), value: edition.plain?.subject ?? '', strong: true },
    { label: t('preheader'), value: edition.plain?.preheader || t('none') },
    { label: t('from'), value: `${sender.fromName} <${sender.fromAddress}>` },
    { label: t('replyTo'), value: sender.replyTo },
  ];
  const extraLine = edition.plain?.extraLine;
  if (extraLine) {
    facts.push({ label: t('extraLine'), value: extraLine.text });
    facts.push({
      label: t('extraLineFor'),
      value: [...extraLine.segments, ...(extraLine.secondBrakes ?? []).map((brake) => t(`brakes.${brake}`))].join(', '),
    });
  }
  const image = edition.plain?.image;
  if (image) {
    facts.push({ label: t('image'), value: image.alt });
    facts.push({ label: t('imageLink'), value: image.href });
  }
  return (
    <AdminPanel title={t('title')} info={t('editHint')}>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {facts.map(({ label, value, strong }) => (
          <div key={label} className="space-y-1">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className={strong ? 'font-bold text-foreground' : 'text-foreground'}>{value}</dd>
          </div>
        ))}
      </dl>
    </AdminPanel>
  );
}

/** One readable line per audience filter the edition carries. */
function audienceLines(edition: Edition, t: Translate): string[] {
  const audience = edition.audience;
  const lines: string[] = [];
  if (audience?.segments.length) lines.push(t('filters.segments', { segments: audience.segments.join(', ') }));
  if (audience?.split) lines.push(t('filters.split', { key: audience.split.key, arm: audience.split.arm }));
  if (audience?.receivedEditionIds?.length) {
    lines.push(t('filters.received', { count: audience.receivedEditionIds.length }));
  }
  if (audience?.excludeReceivedEditionIds?.length) {
    lines.push(t('filters.excluded', { count: audience.excludeReceivedEditionIds.length }));
  }
  if (audience?.withoutDiagnostic) lines.push(t('filters.withoutDiagnostic'));
  if (audience?.excludeProBuyers) lines.push(t('filters.excludeProBuyers'));
  if (audience?.excludeCampaignInactive) lines.push(t('filters.excludeCampaignInactive'));
  if (edition.automation) lines.push(t('filters.automation'));
  return lines.length ? lines : [t('filters.everyone')];
}

type CountState = { state: 'idle' | 'counting' | 'error' } | { state: 'done'; recipients: number };

function AudienceSummary({ edition }: { edition: Edition }): React.ReactNode {
  const t = useTranslations('admin.newsletter.plain');
  const [count, setCount] = useState<CountState>({ state: 'idle' });
  const previewAudience = useAction(api.newsletterCampaign.previewCampaignAudience);

  async function handleCount(): Promise<void> {
    setCount({ state: 'counting' });
    try {
      const funnel = await previewAudience({ editionId: edition._id });
      setCount({ state: 'done', recipients: funnel.recipients });
    } catch {
      setCount({ state: 'error' });
    }
  }

  const status: Record<CountState['state'], string> = {
    idle: '',
    counting: t('counting'),
    error: t('countError'),
    done: count.state === 'done' ? t('recipients', { count: count.recipients }) : '',
  };
  return (
    <AdminPanel title={t('audience')}>
      <ul className="space-y-1 text-sm text-foreground">
        {audienceLines(edition, t).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button size="sm" variant="outline" onClick={handleCount} disabled={count.state === 'counting'}>
          {t('count')}
        </Button>
        <p className="text-sm font-bold text-foreground">{status[count.state]}</p>
      </div>
    </AdminPanel>
  );
}

const PREVIEW_SEGMENTS = ['A', 'B', 'C', 'D', 'E', 'M'] as const;
const PREVIEW_BRAKES = ['money', 'english'] as const;

/** `''` (no profile), `segment:<S>` or `brake:<B>`, as the preview query's args. */
function previewProfileArgs(value: string): {
  segment?: (typeof PREVIEW_SEGMENTS)[number];
  secondBrake?: (typeof PREVIEW_BRAKES)[number];
} {
  const [kind, name] = value.split(':');
  const segment = PREVIEW_SEGMENTS.find((s) => s === name);
  if (kind === 'segment' && segment) return { segment };
  const secondBrake = PREVIEW_BRAKES.find((b) => b === name);
  if (kind === 'brake' && secondBrake) return { secondBrake };
  return {};
}

function EmailPreview({ edition }: { edition: Edition }): React.ReactNode {
  const t = useTranslations('admin.newsletter.plain');
  const selectId = useId();
  const [profile, setProfile] = useState('');
  const hasExtraLine = Boolean(edition.plain?.extraLine);
  const preview = useQuery(api.newsletterCampaign.previewEdition, {
    id: edition._id,
    ...(hasExtraLine ? previewProfileArgs(profile) : {}),
  });
  return (
    <AdminPanel title={t('preview')} padded={false}>
      {hasExtraLine && (
        <div className="flex flex-wrap items-center gap-2 p-4">
          <label htmlFor={selectId} className="text-sm font-bold text-foreground">
            {t('previewAs')}
          </label>
          <NativeSelect
            id={selectId}
            size="sm"
            wrapperClassName="w-fit"
            value={profile}
            onChange={(event) => setProfile(event.target.value)}
          >
            <option value="">{t('noProfile')}</option>
            {PREVIEW_SEGMENTS.map((segment) => (
              <option key={segment} value={`segment:${segment}`}>
                {t('segmentOption', { segment })}
              </option>
            ))}
            {PREVIEW_BRAKES.map((brake) => (
              <option key={brake} value={`brake:${brake}`}>
                {t(`brakes.${brake}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      {preview === undefined ? (
        <div
          role="status"
          aria-label={t('counting')}
          className="h-96 animate-pulse bg-muted/60 motion-reduce:animate-none"
        />
      ) : (
        <iframe title={t('preview')} sandbox="" srcDoc={preview.html} className="h-96 w-full bg-background" />
      )}
    </AdminPanel>
  );
}

function TestSendForm({ editionId }: { editionId: Id<'newsletterEditions'> }): React.ReactNode {
  const t = useTranslations('admin.newsletter.plain');
  const emailId = useId();
  const [testEmail, setTestEmail] = useState('');
  const [testState, setTestState] = useState<'idle' | 'sending' | 'queued' | 'error'>('idle');
  const sendTestTo = useMutation(api.newsletterCampaign.sendTestTo);

  async function handleTestSend(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setTestState('sending');
    try {
      // The mutation only queues the send; Resend answers in the scheduled action.
      await sendTestTo({ id: editionId, email: testEmail });
      setTestState('queued');
    } catch {
      setTestState('error');
    }
  }

  return (
    <AdminPanel title={t('testTitle')}>
      <form onSubmit={handleTestSend} className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 space-y-1.5">
          <label htmlFor={emailId} className="text-sm font-bold text-foreground">
            {t('testEmail')}
          </label>
          <Input
            size="sm"
            id={emailId}
            type="email"
            required
            value={testEmail}
            onChange={(event) => setTestEmail(event.target.value)}
          />
        </div>
        <Button type="submit" disabled={testState === 'sending' || !testEmail}>
          <Send className="size-4" />
          {t('testSend')}
        </Button>
      </form>
      {testState === 'queued' && <p className="mt-2 text-sm text-foreground">{t('testQueued')}</p>}
      {testState === 'error' && <ErrorAlert message={t('testError')} className="mt-2" />}
    </AdminPanel>
  );
}
