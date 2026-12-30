'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EMAIL_COLORS } from '@/emails/constants';
import { cn } from '@/lib/utils';
import { useReturnFocus } from '@/hooks/use-return-focus';
import type { EditionFormData } from './edition-form';
import { useNewsletterEmailCopy } from './newsletter-preview-copy';

interface NewsletterPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  edition: EditionFormData;
  editionNumber: number;
}

/** Content card of the email mock; colours mirror the sent email (EMAIL_COLORS), not the app theme. */
function EmailCard({ title, className, children }: { title: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn('rounded-lg p-6 mb-4 shadow-sm', className)} style={{ backgroundColor: EMAIL_COLORS.card }}>
      <p className="text-lg font-bold mb-3" style={{ color: EMAIL_COLORS.text }}>
        {title}
      </p>
      {children}
    </div>
  );
}

export function NewsletterPreviewModal({ isOpen, onClose, edition, editionNumber }: NewsletterPreviewModalProps) {
  const t = useTranslations('admin.newsletter.preview');
  // Email body copy follows the sent email (Spanish), not the admin UI locale.
  const tEmail = useNewsletterEmailCopy() ?? t;
  const viewResource = tEmail(`viewResource.${edition.featuredResource.type}`);
  // Opened from editor state, not a Radix Trigger: return focus to the Preview button on close.
  const returnFocus = useReturnFocus();

  return (
    <DialogPrimitive.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn(
            'fixed inset-0 z-50 bg-black/60 backdrop-blur-sm',
            'data-[state=open]:animate-in data-[state=closed]:animate-out',
            'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
          )}
        />
        {/* Radix hides the rest of the page from assistive tech; aria-modal says so explicitly. */}
        <DialogPrimitive.Content
          aria-modal="true"
          aria-describedby={undefined}
          {...returnFocus}
          className={cn(
            'fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2',
            'w-[calc(100%-2rem)] max-w-2xl max-h-[90vh] overflow-hidden flex flex-col',
            'bg-background border border-border rounded-lg shadow-lg',
            'data-[state=open]:animate-in data-[state=closed]:animate-out',
            'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
            'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
          )}
        >
          {/* Header */}
          <div className="flex items-center justify-between p-4 border-b border-border shrink-0">
            <DialogPrimitive.Title className="font-display font-bold text-lg">{t('title')}</DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label={t('close')}>
                <X className="size-5" />
              </Button>
            </DialogPrimitive.Close>
          </div>

          {/* Email Preview */}
          <div className="flex-1 overflow-y-auto p-4" style={{ backgroundColor: EMAIL_COLORS.background }}>
            <div className="max-w-lg mx-auto">
              {/* Logo */}
              <div className="text-center mb-6">
                <p className="text-2xl font-bold" style={{ color: EMAIL_COLORS.text }}>
                  TŌPTĒCH
                </p>
              </div>

              {/* Edition number and title */}
              <div className="text-center mb-6">
                <p className="text-sm" style={{ color: EMAIL_COLORS.muted }}>
                  {tEmail('editionLabel', { number: editionNumber })}
                </p>
                <p className="text-lg font-bold mt-1" style={{ color: EMAIL_COLORS.text }}>
                  {edition.title}
                </p>
              </div>

              {/* Tip de la semana */}
              <EmailCard title={tEmail('sections.tip')}>
                <p className="font-bold mb-2" style={{ color: EMAIL_COLORS.accentText }}>
                  {edition.tipOfTheWeek.title}
                </p>
                <p className="leading-relaxed" style={{ color: EMAIL_COLORS.text }}>
                  {edition.tipOfTheWeek.content}
                </p>
              </EmailCard>

              {/* Recurso destacado */}
              <EmailCard title={tEmail('sections.resource')}>
                <p className="text-lg font-bold mb-2" style={{ color: EMAIL_COLORS.text }}>
                  {edition.featuredResource.title}
                </p>
                <p className="mb-4" style={{ color: EMAIL_COLORS.muted }}>
                  {edition.featuredResource.description}
                </p>
                {/* One filled button per email: the resource gives it up to the edition's own. */}
                {edition.ctaSection?.title ? (
                  <span className="underline" style={{ color: EMAIL_COLORS.accentText }}>
                    {viewResource}
                  </span>
                ) : (
                  <div className="text-center">
                    <span
                      className="inline-block px-6 py-3 rounded-lg font-bold"
                      style={{ backgroundColor: EMAIL_COLORS.accent, color: EMAIL_COLORS.accentForeground }}
                    >
                      {viewResource}
                    </span>
                  </div>
                )}
              </EmailCard>

              {/* Frase motivadora */}
              <EmailCard title={tEmail('sections.quote')}>
                <p className="text-xl font-normal italic leading-relaxed mb-3" style={{ color: EMAIL_COLORS.text }}>
                  &ldquo;{edition.motivationalQuote.quote}&rdquo;
                </p>
                <p className="text-sm font-bold" style={{ color: EMAIL_COLORS.muted }}>
                  {edition.motivationalQuote.author}
                </p>
              </EmailCard>

              {/* Community Highlight (Optional) */}
              {edition.communityHighlight?.content && (
                <EmailCard title={tEmail('sections.community')}>
                  <p className="leading-relaxed" style={{ color: EMAIL_COLORS.text }}>
                    {edition.communityHighlight.content}
                  </p>
                </EmailCard>
              )}

              {/* CTA Section (Optional) */}
              {edition.ctaSection?.title && (
                <EmailCard title={edition.ctaSection.title} className="text-center">
                  <span
                    className="inline-block px-6 py-3 rounded-lg font-bold"
                    style={{ backgroundColor: EMAIL_COLORS.accent, color: EMAIL_COLORS.accentForeground }}
                  >
                    {edition.ctaSection.buttonText}
                  </span>
                </EmailCard>
              )}

              {/* Footer */}
              <div className="text-center pt-6 mt-6" style={{ borderTop: `1px solid ${EMAIL_COLORS.border}` }}>
                <p className="text-sm mb-2" style={{ color: EMAIL_COLORS.muted }}>
                  {tEmail('footer.share')}
                </p>
                <p className="text-xs" style={{ color: EMAIL_COLORS.muted }}>
                  {tEmail('footer.reason')}
                  <br />
                  <span className="underline">{tEmail('footer.unsubscribe')}</span>
                </p>
              </div>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
