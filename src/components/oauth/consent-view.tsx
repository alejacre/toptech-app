'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useConvex } from 'convex/react';
import { useLocale, useTranslations } from 'next-intl';
import { useCurrentUser } from '@/hooks/use-current-user';
import { getPathname, useRouter } from '@/i18n/navigation';
import PageLayout from '@/components/general/page-layout';
import { Button } from '@/components/ui/button';
import { SectionSpinner } from '@/components/shared/spinner';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { STATUS_COLORS } from '@/lib/constants/design-tokens';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../../../convex/_generated/api';
import { OAUTH_SCOPE_MESSAGE_KEY, isOAuthScope } from '@/lib/mcp/scopes';

type ReqInfo = FunctionReturnType<typeof api.oauth.getAuthRequestPublic>;

/**
 * OAuth consent screen. Reuses the existing toptech.es login: when the visitor
 * has no session we bounce to /auth/login?redirect=<this page>, which returns
 * here after sign-in. Once authenticated we show the app, the host the code will
 * be sent to (the client name is self-declared, the host is not), a warning when
 * that host is not a known connector, and the exact scopes the account will be
 * granted. Approve and Deny both POST to the decision endpoint (which derives
 * the scopes server-side and mints the code, or consumes the request on deny)
 * then follow the returned redirect back to the OAuth client (`code` or
 * `error=access_denied`).
 */
export function ConsentView() {
  const router = useRouter();
  const params = useSearchParams();
  const requestId = params.get('req');
  const { isLoading, isAuthenticated, user } = useCurrentUser();
  const t = useTranslations('pages.oauthConsent');
  const locale = useLocale();
  const convex = useConvex();

  const [info, setInfo] = useState<ReqInfo | 'loading'>('loading');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Not signed in -> go to the existing login and come back here afterwards.
  useEffect(() => {
    if (isLoading || !requestId) return;
    if (!isAuthenticated) {
      // Both paths keep the visitor's locale; the login page follows `redirect` as given.
      const returnTo = getPathname({ href: `/oauth/authorize?req=${encodeURIComponent(requestId)}`, locale });
      router.replace(`/auth/login?redirect=${encodeURIComponent(returnTo)}`);
    }
  }, [isLoading, isAuthenticated, requestId, router, locale]);

  // Signed in -> load the request details (client name + derived scopes).
  useEffect(() => {
    if (!isAuthenticated || user === null || !requestId) return;
    let active = true;
    convex
      .query(api.oauth.getAuthRequestPublic, { requestId })
      .then((r) => {
        if (active) setInfo(r);
      })
      .catch(() => active && setInfo(null));
    return () => {
      active = false;
    };
  }, [isAuthenticated, user, requestId, convex]);

  if (!requestId) {
    return (
      <PageLayout hideFooter>
        <p className="text-center py-12 text-muted-foreground">{t('invalidRequest')}</p>
      </PageLayout>
    );
  }

  if (isLoading || !isAuthenticated || info === 'loading') {
    return (
      <PageLayout hideFooter>
        <SectionSpinner />
      </PageLayout>
    );
  }

  if (info === null || info.expired) {
    return (
      <PageLayout hideFooter>
        <p className="text-center py-12 text-muted-foreground">{t('expired')}</p>
      </PageLayout>
    );
  }

  if (info.scopes.length === 0) {
    return (
      <PageLayout hideFooter>
        <div className="max-w-md mx-auto px-4 py-12 text-center">
          <h1 className="font-display font-extrabold text-2xl mb-3">{t('noAccessTitle')}</h1>
          <p className="text-muted-foreground">{t('noAccess', { email: user?.email ?? '' })}</p>
        </div>
      </PageLayout>
    );
  }

  const appName = info.clientName || t('defaultAppName');

  async function decide(approve: boolean) {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/oauth/authorize/decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, approve }),
      });
      const data = (await res.json()) as { redirect?: string; error?: string };
      if (!res.ok || !data.redirect) {
        setError(data.error || t('failed'));
        setSubmitting(false);
        return;
      }
      // Follow the redirect back to the OAuth client (Claude), with the code or the denial.
      window.location.href = data.redirect;
    } catch {
      setError(t('networkError'));
      setSubmitting(false);
    }
  }

  return (
    <PageLayout hideNewsletter hideFooterMobile>
      <div className="max-w-md mx-auto px-4 py-12">
        <h1 className="font-display font-extrabold text-2xl mb-2">{t('title')}</h1>
        <p className="text-muted-foreground mb-4">
          {t.rich('intro', {
            email: user?.email ?? '',
            app: () => <strong>{appName}</strong>,
          })}
        </p>
        <ul className="list-disc pl-5 space-y-2 text-muted-foreground mb-6">
          {info.scopes.filter(isOAuthScope).map((scope) => (
            <li key={scope}>{t(OAUTH_SCOPE_MESSAGE_KEY[scope])}</li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground mb-4">
          {t.rich(info.redirectKind === 'loopback' ? 'redirectLoopback' : 'redirectHost', {
            host: () => <strong className="break-all text-foreground">{info.redirectHost}</strong>,
          })}
        </p>
        {info.redirectKind === 'unverified' && (
          <div
            role="note"
            className={cn(
              'mb-6 flex items-start gap-3 rounded-lg border p-4',
              STATUS_COLORS.warning.border,
              STATUS_COLORS.warning.bgSubtle,
            )}
          >
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
            <div>
              <p className="font-bold text-foreground">{t('unverifiedTitle')}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t('unverifiedBody', { app: appName })}</p>
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive mb-4">
            {error}
          </p>
        )}
        <div className="flex gap-3">
          <Button onClick={() => decide(true)} disabled={submitting} className="flex-1">
            {submitting ? t('authorizing') : t('authorize')}
          </Button>
          <Button variant="outline" onClick={() => decide(false)} disabled={submitting} className="flex-1">
            {t('deny')}
          </Button>
        </div>
      </div>
    </PageLayout>
  );
}
