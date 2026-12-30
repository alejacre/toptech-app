'use client';

import { useId, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery } from 'convex/react';
import { Plus } from 'lucide-react';
import { api } from '../../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../../convex/_generated/dataModel';
import type { ResumeDocumentContent } from '../../../../../../../convex/lib/resumeDocumentValidators';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { getScoreColors } from '@/lib/constants/design-tokens';
import { extractOfferKeywords, matchOfferKeywords } from '@/lib/resume/offer-keywords';

const OFFER_MAX = 8000;

interface OfferPanelProps {
  documentId: Id<'resumeDocuments'>;
  content: ResumeDocumentContent;
  jobApplicationId?: Id<'jobApplications'>;
  assistDisabled: boolean;
  onAddSkill: (skill: string) => void;
  onTailor: (target: 'summary' | 'header.headline', offerText: string, instruction?: string) => void;
  onDuplicate: () => void;
}

/**
 * Tailor to one posting: paste it (or use the linked application's), see what
 * the CV already shows and what it does not, add only what is true, and ask
 * for a summary or headline that leads with the posting's requirements.
 */
export function OfferPanel({
  documentId,
  content,
  jobApplicationId,
  assistDisabled,
  onAddSkill,
  onTailor,
  onDuplicate,
}: OfferPanelProps) {
  const t = useTranslations('tools.resumeBuilder.offer');
  const fieldId = useId();
  const job = useQuery(api.jobApplications.getById, jobApplicationId ? { id: jobApplicationId } : 'skip');
  const fit = useQuery(api.jobFitResults.getByJobApplication, jobApplicationId ? { jobApplicationId } : 'skip');
  // The pasted posting stays in this tab only: it is someone else's text, not part of the CV.
  const storageKey = `resumeOffer.${documentId}`;
  const [draft, setDraft] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : sessionStorage.getItem(storageKey),
  );
  const offerText = draft ?? job?.jobDescription ?? '';
  // Only a pasted posting travels with the request (the route caps it at OFFER_MAX); the linked
  // application's description, which may be longer, is read server-side from the application.
  const pastedOffer = (draft ?? '').slice(0, OFFER_MAX);
  const setOffer = (value: string) => {
    setDraft(value);
    sessionStorage.setItem(storageKey, value);
  };

  const keywords = useMemo(() => extractOfferKeywords(offerText), [offerText]);
  const match = matchOfferKeywords(content, keywords);
  const colors = getScoreColors(match.pct);
  const gaps = fit?.gaps ?? [];
  const tailorInstruction = gaps.length > 0 ? gaps.join('\n') : undefined;

  return (
    <div className="space-y-6">
      {job && <p className="text-sm text-foreground">{t('linkedJob', { company: job.company, role: job.role })}</p>}
      <div className="space-y-1.5">
        <label htmlFor={fieldId} className="text-sm font-bold text-foreground">
          {t('pasteLabel')}
        </label>
        <Textarea
          id={fieldId}
          rows={6}
          maxLength={OFFER_MAX}
          value={offerText}
          placeholder={t('pastePlaceholder')}
          onChange={(event) => setOffer(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">{t('privacyNote')}</p>
      </div>

      {keywords.length > 0 && (
        <>
          <div className="flex items-center gap-3">
            <span className={cn('font-display text-3xl font-extrabold tabular-nums', colors.text)}>{match.pct}%</span>
            <p className="text-sm text-foreground">
              {t('coverage', { present: match.present.length, total: keywords.length })}
            </p>
          </div>

          {match.present.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-sm font-bold text-foreground">{t('present')}</p>
              <ul className="flex flex-wrap gap-1.5">
                {match.present.map((keyword) => (
                  <li key={keyword} className="rounded-lg bg-success/10 px-2.5 py-1 text-xs text-foreground">
                    {keyword}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {match.missing.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-sm font-bold text-foreground">{t('missing')}</p>
              <p className="text-xs text-muted-foreground">{t('missingHint')}</p>
              <ul className="flex flex-wrap gap-1.5">
                {match.missing.map((keyword) => (
                  <li key={keyword}>
                    <button
                      type="button"
                      onClick={() => onAddSkill(keyword)}
                      aria-label={t('addSkill', { keyword })}
                      className="flex items-center gap-1 rounded-lg border border-dashed border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-accent hover:text-foreground max-md:min-h-9"
                    >
                      <Plus className="size-3" aria-hidden />
                      {keyword}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {gaps.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-sm font-bold text-foreground">{t('fitGaps')}</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
            {gaps.map((gap, i) => (
              <li key={i}>{gap}</li>
            ))}
          </ul>
        </div>
      )}

      {offerText.trim() && (
        <div className="space-y-2 border-t border-border pt-4">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={assistDisabled}
              onClick={() => onTailor('summary', pastedOffer, tailorInstruction)}
            >
              {t('tailorSummary')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={assistDisabled}
              onClick={() => onTailor('header.headline', pastedOffer, tailorInstruction)}
            >
              {t('tailorHeadline')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('tailorNote')}</p>
          <Button type="button" variant="ghost" size="sm" onClick={onDuplicate}>
            {t('duplicate')}
          </Button>
        </div>
      )}
    </div>
  );
}
