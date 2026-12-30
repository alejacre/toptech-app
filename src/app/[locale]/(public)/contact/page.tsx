'use client';

import { useState } from 'react';
import { m } from 'framer-motion';
import { useTranslations } from 'next-intl';
import PageLayout from '@/components/general/page-layout';
import { Send } from 'lucide-react';
import { ConsentCheckbox } from '@/components/shared/consent-checkbox';
import { StickyBottomBar } from '@/components/shared/sticky-bottom-bar';
import { PageHeader } from '@/components/shared/page-header';
import { Textarea } from '@/components/ui/textarea';
import { Link } from '@/i18n/navigation';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { fadeInUp } from '@/lib/constants/animations';

export default function ContactPage() {
  const t = useTranslations('pages.contact');
  const [form, setForm] = useState({ name: '', email: '', message: '' });
  const [privacyConsent, setPrivacyConsent] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const subject = encodeURIComponent(t('form.mailSubject', { name: form.name }));
    const body = encodeURIComponent(t('form.mailBody', { name: form.name, email: form.email, message: form.message }));
    window.location.href = `mailto:admin@toptech.es?subject=${subject}&body=${body}`;
  };

  return (
    <PageLayout>
      <section className="py-12 md:py-20">
        <div className="container mx-auto px-4 max-w-2xl">
          <m.div {...fadeInUp} className="mb-10">
            <PageHeader title={t('title')} subtitle={t('subtitle')} />
          </m.div>

          <m.div
            {...fadeInUp}
            transition={{ delay: 0.1 }}
            className="bg-card border border-border rounded-lg p-6 md:p-8"
          >
            <form id="contact-form" onSubmit={handleSubmit} className="space-y-5 pb-20 md:pb-0">
              <div>
                <label htmlFor="contact-name" className="block text-sm font-normal mb-2">
                  {t('form.labels.name')}
                </label>
                <Input
                  id="contact-name"
                  name="name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                />
              </div>
              <div>
                <label htmlFor="contact-email" className="block text-sm font-normal mb-2">
                  {t('form.labels.email')}
                </label>
                <Input
                  id="contact-email"
                  name="email"
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                  placeholder={t('form.placeholders.email')}
                />
              </div>
              <div>
                <label htmlFor="contact-message" className="block text-sm font-normal mb-2">
                  {t('form.labels.message')}
                </label>
                <Textarea
                  id="contact-message"
                  name="message"
                  required
                  rows={4}
                  value={form.message}
                  onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
                  className="min-h-0 resize-none"
                />
              </div>
              <ConsentCheckbox id="contact-consent" checked={privacyConsent} onChange={setPrivacyConsent}>
                {t('form.consent')}{' '}
                <Link href="/privacy" target="_blank" className="text-accent-link underline underline-offset-2">
                  {t('form.privacyLink')}
                </Link>
              </ConsentCheckbox>
              {/* Desktop button */}
              <Button type="submit" disabled={!privacyConsent} className="hidden md:inline-flex w-full min-h-11">
                <Send className="size-4" /> {t('form.submit')}
              </Button>
            </form>
            {/* Mobile sticky button */}
            <StickyBottomBar>
              <Button type="submit" form="contact-form" disabled={!privacyConsent} className="w-full min-h-11">
                <Send className="size-4" /> {t('form.submit')}
              </Button>
            </StickyBottomBar>
          </m.div>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            {t('direct')}{' '}
            <a
              href="mailto:admin@toptech.es"
              className="-my-3 inline-block py-3 text-accent-link underline underline-offset-2"
            >
              admin@toptech.es
            </a>
          </p>
        </div>
      </section>
    </PageLayout>
  );
}
