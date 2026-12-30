'use client';

import { useState } from 'react';
import { m } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { useMutation } from 'convex/react';
import { api } from '../../../../../../convex/_generated/api';
import { useCurrentUser } from '@/hooks/use-current-user';
import { useAdjustOnChange } from '@/hooks/use-adjust-on-change';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { fadeInUp } from '@/lib/constants/animations';
import { ProfileCardHeader } from './profile-card-header';

/** "Datos personales": name, phone and current salary; the email is read-only. */
export function PersonalInfoForm() {
  const t = useTranslations('pages.profile');
  const { user } = useCurrentUser();
  const updateProfile = useMutation(api.users.updateProfile);

  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [salary, setSalary] = useState(user?.currentSalary ? String(user.currentSalary) : '');
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  useAdjustOnChange(() => {
    if (user) {
      setName(user.name ?? '');
      setPhone(user.phone ?? '');
      setSalary(user.currentSalary ? String(user.currentSalary) : '');
    }
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus('saving');
    try {
      await updateProfile({
        name: name || undefined,
        phone: phone || undefined,
        currentSalary: salary ? Number(salary) : undefined,
      });
      setStatus('saved');
      setTimeout(() => setStatus('idle'), 2000);
    } catch {
      setStatus('error');
    }
  };

  return (
    <m.div {...fadeInUp} className="bg-card border border-border rounded-lg p-5 md:p-8">
      <ProfileCardHeader title={t('personalInfo.title')} className="mb-5" />

      <form onSubmit={handleSubmit}>
        <div className="grid md:grid-cols-2 gap-4 md:gap-5">
          <div>
            <label htmlFor="profile-name" className="block text-sm font-normal mb-2">
              {t('fields.name')}
            </label>
            <Input
              id="profile-name"
              variant="ghost"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('fields.namePlaceholder')}
            />
          </div>

          <div>
            <label htmlFor="profile-email" className="block text-sm font-normal mb-2">
              {t('fields.email')}
            </label>
            <Input id="profile-email" variant="ghost" value={user?.email ?? ''} disabled className="opacity-60" />
          </div>

          <div>
            <label htmlFor="profile-phone" className="block text-sm font-normal mb-2">
              {t('fields.phone')}
            </label>
            <Input
              id="profile-phone"
              variant="ghost"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder={t('fields.phonePlaceholder')}
            />
          </div>

          <div>
            <label htmlFor="profile-salary" className="block text-sm font-normal mb-2">
              {t('fields.salary')}
            </label>
            <Input
              id="profile-salary"
              variant="ghost"
              type="number"
              value={salary}
              onChange={(e) => setSalary(e.target.value)}
              placeholder={t('fields.salaryPlaceholder')}
            />
          </div>
        </div>

        {status === 'error' && <p className="mt-4 text-sm text-destructive">{t('error')}</p>}

        <Button type="submit" className="mt-5 max-md:w-full" disabled={status === 'saving'}>
          {t({ saving: 'saving', saved: 'saved', idle: 'save', error: 'save' }[status])}
        </Button>
      </form>
    </m.div>
  );
}
