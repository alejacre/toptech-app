'use client';

import { ArrowDown } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { FeatureKey } from '@/lib/constants/design-tokens';
import { ScoreCircle } from '@/components/shared/score-circle';
import { SalaryDistributionChart } from '@/components/shared/salary-distribution-chart';
import { SALARY_LOCALES, type SalaryLocale } from '@/lib/salary/config';

/** What sets each tool's result apart, shown above its sample insights. */
type SignatureShape = 'score-ring' | 'market-curve' | 'headline-rewrite' | 'transcript' | 'letter-excerpt';

interface PreviewCardProps {
  featureKey: FeatureKey;
  title: string;
  signature: { shape: SignatureShape; content: React.ReactNode };
  insights: string[];
}

/**
 * Sample result shown to guests above the sign-up prompt. The card frame is
 * shared; the signature block is the one element of each tool's real result
 * (score ring, market curve, rewritten headline, interview exchange, letter),
 * so the five previews do not read as one template.
 */
function PreviewCard({ featureKey, title, signature, insights }: PreviewCardProps) {
  const t = useTranslations('auth.guestPreview');

  return (
    <div className="bg-card border rounded-lg p-6 space-y-5 border-border">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display font-bold text-foreground">{title}</h2>
        <span className="shrink-0 rounded-full border border-border px-2.5 py-0.5 text-xs font-bold text-muted-foreground">
          {t('sampleBadge')}
        </span>
      </div>
      <div data-signature={featureKey} data-shape={signature.shape}>
        {signature.content}
      </div>
      <ul className="space-y-2">
        {insights.map((insight) => (
          <li key={insight} className="flex items-start gap-2">
            <span aria-hidden="true" className="size-1.5 rounded-full mt-2 shrink-0 bg-accent" />
            <p className="text-base text-foreground/80 md:text-sm">{insight}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

const CV_SAMPLE_SCORE = 42;

export function CvRoastSample() {
  const t = useTranslations('auth.guestPreview.samples');
  const [verdict, ...insights] = t.raw('cv.insights') as string[];
  return (
    <PreviewCard
      featureKey="cv"
      title={t('cv.title')}
      signature={{
        shape: 'score-ring',
        content: (
          <div className="flex items-center gap-4">
            <ScoreCircle score={CV_SAMPLE_SCORE} size="lg" showRing animate={false} />
            <p className="font-bold text-foreground">{verdict}</p>
          </div>
        ),
      }}
      insights={insights}
    />
  );
}

export function SalarySample() {
  const t = useTranslations('auth.guestPreview.samples');
  const locale = useLocale();
  const salaryLocale: SalaryLocale = (SALARY_LOCALES as readonly string[]).includes(locale)
    ? (locale as SalaryLocale)
    : 'es';
  return (
    <PreviewCard
      featureKey="salary"
      title={t('salary.title')}
      signature={{
        shape: 'market-curve',
        // Same figures as the insights: 35-52k range, 43.5k median, the guest at P45.
        content: (
          <div className="-mt-6">
            <SalaryDistributionChart
              low={35000}
              median={43500}
              high={52000}
              userSalary={42000}
              countryCode="ES"
              currencyCode="EUR"
              payPeriod="annual"
              locale={salaryLocale}
            />
          </div>
        ),
      }}
      insights={t.raw('salary.insights') as string[]}
    />
  );
}

export function BrandBoostSample() {
  const t = useTranslations('auth.guestPreview.samples');
  return (
    <PreviewCard
      featureKey="linkedin"
      title={t('linkedin.title')}
      signature={{
        shape: 'headline-rewrite',
        content: (
          <div className="space-y-2">
            <div>
              <p className="text-xs font-bold text-muted-foreground">{t('linkedin.visual.beforeLabel')}</p>
              <p className="text-muted-foreground">{t('linkedin.visual.before')}</p>
            </div>
            <ArrowDown className="size-4 text-muted-foreground" aria-hidden="true" />
            <div>
              <p className="text-xs font-bold text-success">{t('linkedin.visual.afterLabel')}</p>
              <p className="font-bold text-foreground">{t('linkedin.visual.after')}</p>
            </div>
          </div>
        ),
      }}
      insights={t.raw('linkedin.insights') as string[]}
    />
  );
}

export function MockInterviewSample() {
  const t = useTranslations('auth.guestPreview.samples');
  return (
    <PreviewCard
      featureKey="interview"
      title={t('interview.title')}
      signature={{
        shape: 'transcript',
        content: (
          <div className="space-y-2">
            <div className="mr-8 rounded-lg bg-muted p-3">
              <p className="text-xs font-bold text-muted-foreground">{t('interview.visual.questionLabel')}</p>
              <p className="text-foreground">{t('interview.visual.question')}</p>
            </div>
            <div className="ml-8 rounded-lg bg-accent/10 p-3">
              <p className="text-xs font-bold text-accent-link">{t('interview.visual.answerLabel')}</p>
              <p className="text-foreground">{t('interview.visual.answer')}</p>
            </div>
          </div>
        ),
      }}
      insights={t.raw('interview.insights') as string[]}
    />
  );
}

export function CoverLetterSample() {
  const t = useTranslations('auth.guestPreview.samples');
  return (
    <PreviewCard
      featureKey="coverLetter"
      title={t('coverLetter.title')}
      signature={{
        shape: 'letter-excerpt',
        content: (
          <blockquote className="space-y-2">
            <p className="text-foreground">{t('coverLetter.visual.greeting')}</p>
            <p className="text-muted-foreground">{t('coverLetter.visual.body')}</p>
            <p className="text-foreground">{t('coverLetter.visual.highlight')}</p>
          </blockquote>
        ),
      }}
      insights={t.raw('coverLetter.insights') as string[]}
    />
  );
}
