import { useLocale, useTranslations } from 'next-intl';
import { Github } from 'lucide-react';
import PageLayout from '@/components/general/page-layout';
import { Button } from '@/components/ui/button';
import { localizedPath, resolveLocale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { getAuthNavigationHref } from '@/lib/auth/redirect';

const PUBLIC_CODE_URL = 'https://github.com/alejacre/toptech-app';

/** The home page once the tools are closed: a goodbye, the public code and the way back to one's data. */
export function ClosedHome(): React.ReactElement {
  const t = useTranslations('landing.closed');
  const accountPath = localizedPath(resolveLocale(useLocale()), '/profile/account');

  return (
    <PageLayout hideNewsletter>
      <section aria-labelledby="closed-title" className="container mx-auto max-w-2xl px-4 py-16 text-center md:py-24">
        <h1
          id="closed-title"
          className="font-display text-4xl font-extrabold leading-tight tracking-tight text-foreground text-balance md:text-5xl"
        >
          {t('title')}
        </h1>
        <p className="mt-5 text-lg text-muted-foreground">{t('body')}</p>
        <Button size="xl" className="mt-8 w-full gap-2 sm:w-auto" asChild>
          <a href={PUBLIC_CODE_URL}>
            <Github aria-hidden="true" className="size-5" />
            {t('cta')}
          </a>
        </Button>
        <div className="mt-14 border-t border-border pt-8">
          <h2 className="font-display text-lg font-bold text-foreground">{t('accountTitle')}</h2>
          <p className="mt-1 text-muted-foreground">{t('accountBody')}</p>
          <Link
            href={getAuthNavigationHref('/auth/login', { redirect: accountPath })}
            className="mt-2 inline-flex min-h-11 items-center font-bold text-accent-link underline-offset-4 hover:underline"
          >
            {t('accountCta')}
          </Link>
        </div>
      </section>
    </PageLayout>
  );
}
