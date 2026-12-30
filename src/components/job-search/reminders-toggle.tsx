'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { Bell, BellOff } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';

/** Weekly plan, follow-up and interview reminder emails on or off (each email also has a one-click link). */
export function RemindersToggle() {
  const t = useTranslations('jobSearch.reminders');
  const settings = useQuery(api.jobSearch.getReminderSettings);
  const setOn = useMutation(api.jobSearch.setRemindersOn);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!settings) return null;

  async function toggle(on: boolean) {
    setSaving(true);
    setFailed(false);
    try {
      await setOn({ on });
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  // Resend refuses this address: say why instead of "on", and offer only turning them off
  // (that choice still counts if the address is ever lifted).
  const suppressed = settings.addressSuppressed === true;
  const Icon = settings.remindersOn && !suppressed ? Bell : BellOff;
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <Icon className="size-3.5" aria-hidden="true" />
      {suppressed ? t('suppressed') : settings.remindersOn ? t('on') : t('off')}
      {(!suppressed || settings.remindersOn) && (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto min-h-11 p-0 text-accent-link sm:min-h-0"
          disabled={saving}
          onClick={() => void toggle(!settings.remindersOn)}
        >
          {settings.remindersOn ? t('turnOff') : t('turnOn')}
        </Button>
      )}
      {failed && (
        <span role="alert" className="text-destructive">
          {t('saveError')}
        </span>
      )}
    </p>
  );
}

/**
 * "Tu búsqueda" says the reminder emails are coming before the first Monday
 * plan lands, with a link to the switch on the plan page. Gone once that
 * first plan went out or the reminders are off.
 */
export function RemindersNotice() {
  const t = useTranslations('jobSearch.reminders');
  const settings = useQuery(api.jobSearch.getReminderSettings);
  if (!settings?.firstPlanPending) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <Bell className="size-3.5" aria-hidden="true" />
      {t('notice')}
      <Link href="/job-search/plan" className="inline-flex min-h-11 items-center font-bold text-accent-link sm:min-h-0">
        {t('noticeLink')}
      </Link>
    </p>
  );
}
