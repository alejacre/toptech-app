'use client';

import { useState } from 'react';
import { useParams, notFound } from 'next/navigation';
import { m } from 'framer-motion';
import { slideInLeftItem, staggerItemWithDelay } from '@/lib/constants/animations';
import { useQuery } from 'convex/react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '../../../../../../convex/_generated/api';

import { Download, ArrowLeft, Loader2 } from 'lucide-react';
import { analytics } from '@/lib/analytics';
import { localizeResource } from '@/lib/content/resource-translations';
import { Link } from '@/i18n/navigation';
import { StickyBottomBar } from '@/components/shared/sticky-bottom-bar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';

function scrollToEmailForm() {
  const emailForm = document.getElementById('resource-email');
  if (emailForm) {
    emailForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
    emailForm.focus();
  }
}

export default function ResourceDetailPage(): React.ReactNode {
  const tDetail = useTranslations('tools.resources.detail');
  const locale = useLocale();
  const params = useParams();
  const slug = params.id as string;

  const [email, setEmail] = useState('');
  // Unticked by default: downloading never subscribes anyone.
  const [newsletterOptIn, setNewsletterOptIn] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [confirmationEmailSent, setConfirmationEmailSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const storedResource = useQuery(api.resourceFiles.getBySlug, { slug });

  if (storedResource === undefined) {
    return (
      <div className="container mx-auto px-4 py-4 md:py-8 max-w-5xl">
        <div className="animate-pulse max-w-2xl mx-auto">
          <div className="h-4 w-32 bg-muted rounded-md mb-6" />
          <div className="h-8 w-64 bg-muted rounded-md mb-3" />
          <div className="h-12 bg-muted rounded-md mb-8" />
          <div className="h-64 bg-muted rounded-lg" />
        </div>
      </div>
    );
  }

  if (storedResource === null) {
    notFound();
  }

  const resource = localizeResource(storedResource, locale);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);

    try {
      const res = await fetch('/api/send-resource', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, email, locale, newsletterOptIn }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || tDetail('downloadError'));
        return;
      }

      // Trigger direct download
      if (data.data?.fileUrl) {
        const link = document.createElement('a');
        link.href = data.data.fileUrl;
        link.download = resource.title;
        link.target = '_blank';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }

      setConfirmationEmailSent(data.data?.confirmationEmailSent === true);
      setEmailSent(true);
      analytics.resourceDownloaded(slug, storedResource.title);
    } catch {
      setError(tDetail('connectionError'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="container mx-auto px-4 py-4 md:py-8 pb-24 md:pb-8 max-w-5xl">
      <div className="max-w-2xl mx-auto">
        {/* Back Link */}
        <m.div {...slideInLeftItem} className="mb-6">
          <Link
            href="/resources"
            className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-accent-link transition-colors group"
          >
            <ArrowLeft className="size-4 group-hover:-translate-x-0.5 transition-transform" />
            <span>{tDetail('back')}</span>
          </Link>
        </m.div>

        {/* Resource Header */}
        <m.div {...staggerItemWithDelay(0.05)} className="mb-8">
          <h1 className="font-display text-2xl md:text-3xl font-extrabold text-foreground mb-3">{resource.title}</h1>
          <p className="text-muted-foreground leading-relaxed">{resource.longDescription || resource.description}</p>
        </m.div>

        {/* Email Form */}
        <m.div {...staggerItemWithDelay(0.1)} className="bg-card border border-border rounded-lg p-6 md:p-8">
          {emailSent ? (
            <m.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="text-center py-8">
              <h2 className="font-display text-xl font-bold mb-2">{tDetail('downloadStarted')}</h2>
              <p className="text-muted-foreground">{tDetail('downloadStartedDesc')}</p>
              {confirmationEmailSent && (
                <p className="text-sm text-muted-foreground mt-3">{tDetail('newsletterConfirmHint')}</p>
              )}
            </m.div>
          ) : (
            <>
              <h2 className="font-display text-base font-bold text-foreground mb-5">{tDetail('downloadTitle')}</h2>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label htmlFor="resource-email" className="block text-sm font-normal text-foreground mb-2">
                    {tDetail('emailLabel')}
                  </label>
                  <Input
                    id="resource-email"
                    name="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={tDetail('emailPlaceholder')}
                    required
                    disabled={isSubmitting}
                  />
                </div>

                <div className="flex items-start gap-2">
                  <Checkbox
                    id="resource-newsletter"
                    checked={newsletterOptIn}
                    onCheckedChange={setNewsletterOptIn}
                    disabled={isSubmitting}
                    className="mt-0.5"
                  />
                  <label htmlFor="resource-newsletter" className="text-xs text-muted-foreground">
                    {tDetail('newsletterOptIn')}
                  </label>
                </div>

                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                )}

                <Button type="submit" disabled={isSubmitting} size="lg" className="w-full">
                  {isSubmitting ? (
                    <Loader2 className="size-5 animate-spin" />
                  ) : (
                    <>
                      <Download className="size-5" />
                      {tDetail('downloadButton')}
                    </>
                  )}
                </Button>
              </form>
            </>
          )}
        </m.div>

        {/* Features: a plain list below the form keeps the download above the fold */}
        {resource.features && resource.features.length > 0 && (
          <m.div {...staggerItemWithDelay(0.2)} className="mt-8">
            <h2 className="font-display text-base font-bold text-foreground mb-3">{tDetail('includes')}</h2>
            <ul className="list-disc space-y-2 pl-5 text-sm text-foreground">
              {resource.features.map((feature, index) => (
                <li key={index}>{feature}</li>
              ))}
            </ul>
          </m.div>
        )}
      </div>

      {/* Mobile sticky bottom bar */}
      <StickyBottomBar className="flex items-center gap-2">
        <Button asChild variant="outline" size="icon-sm" className="flex-shrink-0">
          <Link href="/resources" aria-label={tDetail('back')}>
            <ArrowLeft className="size-4" aria-hidden="true" />
          </Link>
        </Button>
        <Button onClick={scrollToEmailForm} variant="outline" size="sm" className="flex-1 min-w-0">
          <Download className="size-4 mr-1" />
          {tDetail('download')}
        </Button>
      </StickyBottomBar>
    </div>
  );
}
