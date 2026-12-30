'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { createTranslator } from 'next-intl';

export type NewsletterPreviewMessages = Record<string, unknown>;

const NewsletterPreviewCopyContext = createContext<NewsletterPreviewMessages | null>(null);

/**
 * The newsletter is sent in Spanish only (`convex/sendNewsletter.ts`), so the
 * email body inside the admin preview must mirror the sent copy regardless of
 * the admin's UI locale. A server layout hands the `es` catalog subset down and
 * the preview renders the body through it; modal chrome keeps the UI locale.
 */
export function NewsletterPreviewCopyProvider({
  messages,
  children,
}: {
  messages: NewsletterPreviewMessages;
  children: ReactNode;
}) {
  return <NewsletterPreviewCopyContext.Provider value={messages}>{children}</NewsletterPreviewCopyContext.Provider>;
}

const NEWSLETTER_EMAIL_LOCALE = 'es';

/** Translator bound to the sent-email locale, or null outside the provider. */
export function useNewsletterEmailCopy(): ReturnType<typeof createTranslator> | null {
  const messages = useContext(NewsletterPreviewCopyContext);
  return useMemo(
    () =>
      messages
        ? createTranslator({ locale: NEWSLETTER_EMAIL_LOCALE, messages: { preview: messages }, namespace: 'preview' })
        : null,
    [messages],
  );
}
