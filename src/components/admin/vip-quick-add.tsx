'use client';

import { useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AnimatePresence } from 'framer-motion';
import { useMutation } from 'convex/react';
import { Plus } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InfoTip } from '@/components/ui/info-tip';
import { isValidEmail } from '@/lib/constants/validation';
import { AdminNotice } from './admin-notice';
import { DetailSheet } from '@/components/shared/detail-sheet';
import { Spinner } from '@/components/shared/spinner';

export function VipQuickAdd() {
  const t = useTranslations('admin.vip');
  const emailId = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const [newEmail, setNewEmail] = useState('');
  const [newNote, setNewNote] = useState('');
  const [open, setOpen] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const addEmail = useMutation(api.whitelist.add);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidEmail(newEmail)) return;

    setIsAdding(true);
    setError(null);
    setSuccess(null);

    try {
      const result = await addEmail({ email: newEmail, note: newNote || undefined });
      setSuccess(
        result.alreadyExisted
          ? t('feedback.alreadyVip', { email: newEmail })
          : t('feedback.added', { email: newEmail }),
      );
      setNewEmail('');
      setNewNote('');
    } catch (err) {
      // Convex surfaces validation reasons in err.data; keep them since admins act on them.
      const message =
        err instanceof Object && 'data' in err
          ? String(err.data)
          : err instanceof Error
            ? err.message
            : t('feedback.addFailed');
      setError(message);
    } finally {
      setIsAdding(false);
    }
  };

  return (
    <>
      <Button
        onClick={() => {
          setError(null);
          setSuccess(null);
          setOpen(true);
        }}
      >
        <Plus />
        {t('open')}
      </Button>
      <DetailSheet
        open={open}
        onOpenChange={setOpen}
        title={t('title')}
        initialFocus={emailRef}
        className="sm:mx-auto sm:max-w-lg"
      >
        <form onSubmit={handleAdd} className="grid gap-3">
          <div className="grid gap-1.5">
            <div className="flex items-center gap-2">
              <label htmlFor={emailId} className="text-sm text-foreground">
                {t('emailLabel')}
              </label>
              <InfoTip text={t('hint')} />
            </div>
            <Input
              id={emailId}
              size="sm"
              ref={emailRef}
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder={t('emailPlaceholder')}
              required
            />
          </div>
          <label className="grid gap-1.5 text-sm text-foreground">
            {t('noteLabel')}
            <Input
              size="sm"
              type="text"
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
              placeholder={t('notePlaceholder')}
            />
          </label>

          <AnimatePresence>
            {error && (
              <AdminNotice type="error" role="alert" size="xs">
                {error}
              </AdminNotice>
            )}
            {success && (
              <AdminNotice type="success" role="status" size="xs">
                {success}
              </AdminNotice>
            )}
          </AnimatePresence>

          <Button type="submit" disabled={!isValidEmail(newEmail) || isAdding} className="sm:justify-self-end">
            {isAdding ? <Spinner size="sm" tone="onAccent" /> : t('add')}
          </Button>
        </form>
      </DetailSheet>
    </>
  );
}
