import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import PageLayout from '@/components/general/page-layout';
import { CareerDiagnostic } from '@/components/career-diagnostic/career-diagnostic';
import { getDiagnosticCopy } from '@/lib/career-diagnostic/copy';
import { isCareerDiagnosticEnabled } from '@/lib/career-diagnostic/flag';
import { buildLocalizedMetadata } from '@/lib/seo/localized-metadata';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const { intro } = getDiagnosticCopy(locale);
  return buildLocalizedMetadata(locale, { title: intro.metaTitle, description: intro.metaDescription }, '/diagnostico');
}

/** Public lead magnet; 404 until `isCareerDiagnosticEnabled` (off in production by default). */
export default async function DiagnosticoPage({ params }: { params: Promise<{ locale: string }> }) {
  if (!isCareerDiagnosticEnabled()) notFound();
  const { locale } = await params;
  setRequestLocale(locale);

  return (
    <PageLayout hideNewsletter>
      {/* Answers are career data: kept out of session replays and autocapture. */}
      <section className="container mx-auto px-4 py-12 md:py-20 ph-no-capture ph-mask" data-clarity-mask="true">
        <CareerDiagnostic />
      </section>
    </PageLayout>
  );
}
