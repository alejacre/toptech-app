'use client';

import { useState } from 'react';
import { useMutation } from 'convex/react';
import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * After a LinkedIn search, the user writes who they found and it becomes a
 * networking contact in the tracker. The name always comes from the user.
 */
export function AddToTracker({
  selfMapId,
  roleTitle,
  company,
  contactTitle,
}: {
  selfMapId: Id<'selfMaps'>;
  roleTitle: string;
  company: string;
  contactTitle: string;
}) {
  const t = useTranslations('tools.selfMapping.tracker');
  const addContact = useMutation(api.selfMaps.addContact);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  if (state === 'saved') {
    return (
      <span className="mt-1 inline-flex items-center gap-1 text-xs text-success">
        <Check className="size-3.5" aria-hidden /> {t('saved', { name: name.trim() })}
      </span>
    );
  }
  if (!open) {
    return (
      <Button variant="link" size="sm" className="h-auto p-0 max-md:min-h-11" onClick={() => setOpen(true)}>
        {t('add')}
      </Button>
    );
  }
  return (
    <form
      className="mt-2 space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setState('saving');
        try {
          await addContact({
            selfMapId,
            roleTitle,
            company,
            contactTitle,
            name,
            linkedinUrl: linkedinUrl || undefined,
          });
          setState('saved');
        } catch {
          setState('error');
        }
      }}
    >
      <p className="text-xs text-muted-foreground">{t('hint', { title: contactTitle, company })}</p>
      <Input
        variant="ghost"
        required
        maxLength={120}
        value={name}
        aria-label={t('name')}
        placeholder={t('name')}
        onChange={(e) => setName(e.target.value)}
      />
      <Input
        variant="ghost"
        type="url"
        maxLength={2048}
        value={linkedinUrl}
        aria-label={t('linkedin')}
        placeholder={t('linkedin')}
        onChange={(e) => setLinkedinUrl(e.target.value)}
      />
      {state === 'error' && (
        <p role="alert" className="text-xs text-destructive">
          {t('error')}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="outline" disabled={!name.trim() || state === 'saving'}>
          {t('save')}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  );
}
