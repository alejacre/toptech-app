'use client';

import { useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useQuery, useMutation } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../../../../convex/_generated/api';
import { Plus, Trash2 } from 'lucide-react';
import { AdminListWrapper } from './admin-list-wrapper';
import { ErrorAlert } from '@/components/shared/error-alert';
import { hasMarketingConsent } from '../../../../convex/lib/newsletterAudience';
import { Button } from '@/components/ui/button';
import { focusOnMount } from '@/lib/utils/focus-on-mount';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { getIntlLocale } from '@/lib/utils/locale';
import { MetaLine } from '../meta-line';
import { StatusPill } from '../status-pill';

/** Subscribers shown at first and added by each "Ver más". */
const ROWS_STEP = 50;

type Subscriber = FunctionReturnType<typeof api.newsletter.listSubscribers>[number];

/** Only what stops a subscriber from getting the newsletter; an active one with consent shows nothing. */
function SubscriberStatus({ subscriber }: { subscriber: Subscriber }) {
  const t = useTranslations('admin.newsletter.subscribers.status');
  if (subscriber.status === 'pending') return <StatusPill tone="warning">{t('pending')}</StatusPill>;
  if (subscriber.status !== 'active') return <StatusPill tone="neutral">{t('unsubscribed')}</StatusPill>;
  if (hasMarketingConsent(subscriber)) return null;
  return (
    <StatusPill tone="warning" title={t('noConsentHint')}>
      {t('noConsent')}
    </StatusPill>
  );
}

export function NewsletterDetail() {
  const t = useTranslations('admin.newsletter.subscribers');
  const tCommon = useTranslations('admin.common');
  const locale = useLocale();
  const subscribers = useQuery(api.newsletter.listSubscribers);
  const admins = useQuery(api.users.getAdmins);
  const setAdmin = useMutation(api.users.setAdmin);
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [pendingRemoveAdmin, setPendingRemoveAdmin] = useState<string | null>(null);
  const [addFailed, setAddFailed] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  // Cancelling the question hands focus back to the bin of that admin.
  const restoreRemoveFocus = useRef<string | null>(null);
  const [rows, setRows] = useState(ROWS_STEP);
  const [removeFailed, setRemoveFailed] = useState(false);

  const dateFormatter = new Intl.DateTimeFormat(getIntlLocale(locale), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  async function handleAddAdmin(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!newAdminEmail.trim()) return;
    setIsAdding(true);
    setAddFailed(false);
    try {
      await setAdmin({ email: newAdminEmail.trim(), isAdmin: true });
      setNewAdminEmail('');
    } catch {
      setAddFailed(true);
    } finally {
      setIsAdding(false);
    }
  }

  function handleRemoveAdmin(email: string): void {
    setRemoveFailed(false);
    setPendingRemoveAdmin(email);
  }

  async function handleConfirmRemove(): Promise<void> {
    if (!pendingRemoveAdmin || isRemoving) return;
    const email = pendingRemoveAdmin;
    setIsRemoving(true);
    setRemoveFailed(false);
    try {
      await setAdmin({ email, isAdmin: false });
      setPendingRemoveAdmin((pending) => (pending === email ? null : pending));
    } catch {
      setRemoveFailed(true);
    } finally {
      setIsRemoving(false);
    }
  }

  return (
    <div className="space-y-6">
      <AdminListWrapper data={subscribers} emptyMessage={t('empty')}>
        {(items) => (
          <>
            <p className="text-sm text-muted-foreground">
              {t('activeCount', { count: items.filter((subscriber) => subscriber.status === 'active').length })}
            </p>
            <ul className="divide-y divide-border">
              {items.slice(0, rows).map((subscriber) => (
                <li
                  key={subscriber._id}
                  className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                >
                  <span className="min-w-0 truncate text-sm text-foreground">{subscriber.email}</span>
                  <MetaLine
                    className="shrink-0"
                    items={[
                      <SubscriberStatus key="status" subscriber={subscriber} />,
                      t(`source.${subscriber.source ?? 'unknown'}`),
                      subscriber.diagnosticSegment && (
                        <span title={t('segmentHint')}>{t('segment', { segment: subscriber.diagnosticSegment })}</span>
                      ),
                      dateFormatter.format(new Date(subscriber.subscribedAt)),
                    ]}
                  />
                </li>
              ))}
            </ul>
            {items.length > rows && (
              <Button variant="outline" onClick={() => setRows((count) => count + ROWS_STEP)}>
                {tCommon('showMore')}
              </Button>
            )}
          </>
        )}
      </AdminListWrapper>
      {/* Test recipients: secondary, after the subscriber list. */}
      <section className="border-t border-border pt-4">
        <div className="mb-3 flex items-center gap-2">
          <h3 className="text-sm font-bold text-foreground">{t('admins.title')}</h3>
          <InfoTip text={t('admins.hint')} />
        </div>

        <form onSubmit={handleAddAdmin} className="flex gap-2 mb-4">
          <Input
            size="sm"
            variant="ghost"
            type="email"
            value={newAdminEmail}
            onChange={(e) => setNewAdminEmail(e.target.value)}
            placeholder={t('admins.emailPlaceholder')}
            className="flex-1"
          />
          <Button type="submit" variant="outline" disabled={isAdding || !newAdminEmail.trim()} className="gap-1">
            <Plus className="size-4" />
            {t('admins.add')}
          </Button>
        </form>

        {removeFailed && <ErrorAlert message={t('admins.errors.remove')} className="mb-4" />}
        {addFailed && <ErrorAlert message={t('admins.errors.add')} className="mb-4" />}

        {admins && admins.length > 0 ? (
          <ul className="divide-y divide-border">
            {admins.map((admin) => (
              <li key={admin._id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-1">
                {pendingRemoveAdmin !== null && pendingRemoveAdmin === admin.email ? (
                  // Confirmed in the row: a dialog here would open on top of this sheet.
                  <>
                    <span className="text-sm text-foreground">
                      {t('admins.removeDialog.description', { email: pendingRemoveAdmin })}
                    </span>
                    <span className="flex gap-2">
                      <Button variant="destructive" size="sm" disabled={isRemoving} onClick={handleConfirmRemove}>
                        {t('admins.removeDialog.confirm')}
                      </Button>
                      <Button
                        ref={focusOnMount}
                        variant="ghost"
                        size="sm"
                        disabled={isRemoving}
                        onClick={() => {
                          restoreRemoveFocus.current = pendingRemoveAdmin;
                          setPendingRemoveAdmin(null);
                        }}
                      >
                        {t('admins.removeDialog.cancel')}
                      </Button>
                    </span>
                  </>
                ) : (
                  <>
                    <span className="min-w-0 wrap-anywhere text-sm text-foreground">{admin.email}</span>
                    <Button
                      ref={(button) => {
                        if (!button || restoreRemoveFocus.current !== admin.email) return;
                        restoreRemoveFocus.current = null;
                        button.focus();
                      }}
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => admin.email && handleRemoveAdmin(admin.email)}
                      className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      title={t('admins.remove')}
                      aria-label={t('admins.removeFor', { email: admin.email ?? '' })}
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('admins.empty')}</p>
        )}
      </section>
    </div>
  );
}
