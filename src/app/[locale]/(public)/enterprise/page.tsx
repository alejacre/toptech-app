'use client';

import { useState } from 'react';
import { m } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { Check, Send, Loader2 } from 'lucide-react';
import PageLayout from '@/components/general/page-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader } from '@/components/shared/page-header';
import { FormField } from '@/components/shared/form-field';
import { IconCircle } from '@/components/shared/icon-circle';
import { fadeInUp } from '@/lib/constants/animations';

export default function EnterprisePage() {
  const t = useTranslations('pages.enterprise');

  const [form, setForm] = useState({ companyName: '', contactName: '', email: '', teamSize: '', message: '' });
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    const isFormValid = form.companyName && form.contactName && form.email && form.teamSize;
    if (!isFormValid) return;

    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/enterprise-lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (!res.ok) throw new Error(`enterprise-lead ${res.status}`);

      setSent(true);
    } catch {
      setError(t('form.error'));
    } finally {
      setLoading(false);
    }
  }

  const features = t.raw('features.list') as string[];
  const faqItems = t.raw('faq.items') as { q: string; a: string }[];

  return (
    <PageLayout hideNewsletter>
      <section className="py-12 md:py-20">
        <div className="container mx-auto px-4 max-w-5xl">
          {/* Hero */}
          <m.div {...fadeInUp} className="mb-12">
            <PageHeader title={t('title')} subtitle={t('subtitle')} size="lg" />
          </m.div>

          {/* Features + Form */}
          <div className="grid lg:grid-cols-2 gap-10 mb-16">
            {/* Features */}
            <m.div {...fadeInUp} transition={{ delay: 0.08 }} className="lg:pt-8">
              <h2 className="font-display text-xl font-bold text-foreground mb-6">{t('features.title')}</h2>
              <ul className="space-y-3">
                {features.map((f) => (
                  <li key={f} className="flex items-start gap-3 text-foreground">
                    <Check className="size-5 text-accent-link flex-shrink-0 mt-0.5" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </m.div>

            {/* Form */}
            <m.div
              {...fadeInUp}
              transition={{ delay: 0.16 }}
              className="bg-card border border-border rounded-lg p-6 md:p-8"
            >
              <h2 className="font-display text-xl font-bold text-foreground mb-6">{t('form.title')}</h2>

              {sent ? (
                <div className="text-center py-8">
                  <IconCircle icon={Check} tone="success" size="sm" className="mx-auto mb-4" />
                  <p className="font-bold text-foreground mb-1">{t('success.title')}</p>
                  <p className="text-sm text-muted-foreground">{t('success.subtitle')}</p>
                </div>
              ) : (
                <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
                  <FormField label={t('form.company')} htmlFor="enterprise-company" required>
                    <Input
                      id="enterprise-company"
                      value={form.companyName}
                      onChange={(e) => setForm((f) => ({ ...f, companyName: e.target.value }))}
                      required
                    />
                  </FormField>
                  <FormField label={t('form.contactName')} htmlFor="enterprise-contact" required>
                    <Input
                      id="enterprise-contact"
                      value={form.contactName}
                      onChange={(e) => setForm((f) => ({ ...f, contactName: e.target.value }))}
                      required
                    />
                  </FormField>
                  <FormField label={t('form.email')} htmlFor="enterprise-email" required>
                    <Input
                      id="enterprise-email"
                      type="email"
                      value={form.email}
                      onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                      required
                    />
                  </FormField>
                  <FormField label={t('form.teamSize')} htmlFor="enterprise-team-size" required>
                    <NativeSelect
                      id="enterprise-team-size"
                      value={form.teamSize}
                      onChange={(e) => setForm((f) => ({ ...f, teamSize: e.target.value }))}
                      required
                    >
                      <option value="">{t('form.teamSizePlaceholder')}</option>
                      <option value="2-10">{t('form.teamSizeOptions.small')}</option>
                      <option value="11-50">{t('form.teamSizeOptions.medium')}</option>
                      <option value="51-200">{t('form.teamSizeOptions.large')}</option>
                      <option value="200+">{t('form.teamSizeOptions.xlarge')}</option>
                    </NativeSelect>
                  </FormField>
                  <FormField label={t('form.message')} htmlFor="enterprise-message">
                    <Textarea
                      id="enterprise-message"
                      value={form.message}
                      onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
                      rows={3}
                    />
                  </FormField>
                  {error && (
                    <p role="alert" className="text-sm text-destructive">
                      {error}
                    </p>
                  )}
                  <Button type="submit" className="w-full min-h-11 gap-2" disabled={loading}>
                    {loading ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                    {t('form.submit')}
                  </Button>
                </form>
              )}
            </m.div>
          </div>

          {/* FAQ */}
          <m.div {...fadeInUp} transition={{ delay: 0.2 }}>
            <h2 className="font-display text-xl font-bold text-foreground mb-2">{t('faq.title')}</h2>
            <dl className="divide-y divide-border">
              {faqItems.map(({ q, a }) => (
                <div key={q} className="py-4">
                  <dt className="font-bold text-foreground">{q}</dt>
                  <dd className="mt-1 text-muted-foreground">{a}</dd>
                </div>
              ))}
            </dl>
          </m.div>
        </div>
      </section>
    </PageLayout>
  );
}
