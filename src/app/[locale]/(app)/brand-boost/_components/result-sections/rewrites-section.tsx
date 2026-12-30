'use client';

import { useTranslations } from 'next-intl';
import { CopyButton } from '@/components/shared/copy-button';
import type { LinkedInReviewResponse } from '@/lib/types';
import { linkedInHeadlineParts, type LinkedInHeadline } from '@/lib/ai/utils/linkedin-headline';

type RewritesSectionProps = {
  rewrites: NonNullable<LinkedInReviewResponse['rewrites']>;
};

function CopyableText({ text, children }: { text: string; children?: React.ReactNode }): React.ReactNode {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        {children}
        <p className="whitespace-pre-line break-words text-foreground">{text}</p>
      </div>
      <CopyButton text={text} />
    </div>
  );
}

function HeadlineItem({ headline }: { headline: LinkedInHeadline }): React.ReactNode {
  const t = useTranslations('tools.brandBoost.results.focus');
  // Saved reviews keep the text only, so their headlines show no focus.
  const { text, focus } = linkedInHeadlineParts(headline);

  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <CopyableText text={text}>
        {focus && <p className="mb-1 text-xs text-muted-foreground">{t(focus)}</p>}
      </CopyableText>
    </li>
  );
}

function RewriteBlock({ title, children }: { title: string; children: React.ReactNode }): React.ReactNode {
  return (
    <div>
      <h3 className="mb-3 font-bold text-foreground">{title}</h3>
      {children}
    </div>
  );
}

export function RewritesSection({ rewrites }: RewritesSectionProps): React.ReactNode {
  const t = useTranslations('tools.brandBoost.results');

  return (
    <>
      <div className="space-y-8">
        <RewriteBlock title={t('headlines')}>
          {rewrites.headlines?.length > 0 ? (
            <ul className="divide-y divide-border">
              {rewrites.headlines.map((headline, i) => (
                <HeadlineItem key={i} headline={headline} />
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">{t('noHeadlines')}</p>
          )}
        </RewriteBlock>

        {rewrites.about && (
          <RewriteBlock title={t('about')}>
            <CopyableText text={rewrites.about} />
          </RewriteBlock>
        )}

        {rewrites.experience && rewrites.experience.length > 0 && (
          <RewriteBlock title={t('experience')}>
            <ul className="divide-y divide-border">
              {rewrites.experience.map((exp, i) => (
                <li key={i} className="py-4 first:pt-0 last:pb-0">
                  <CopyableText text={exp.rewrite}>
                    <p className="mb-1 flex flex-wrap gap-x-3 text-sm">
                      <span className="font-bold text-foreground">{exp.role}</span>
                      <span className="text-muted-foreground">{exp.company}</span>
                    </p>
                  </CopyableText>
                </li>
              ))}
            </ul>
          </RewriteBlock>
        )}
      </div>
    </>
  );
}
