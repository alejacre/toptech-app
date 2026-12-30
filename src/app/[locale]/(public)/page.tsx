import dynamic from 'next/dynamic';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { FaqJsonLd, VideoJsonLd } from '@/components/seo/json-ld';
import { VSL_VIDEO_ID } from '@/lib/constants/vsl';
import LandingNavbar from '@/components/general/landing-navbar';
import { ClosedHome } from '@/components/landing/closed/closed-home';
import HeroCentered from '@/components/landing/hero/hero-centered';
import { FloatingCta } from '@/components/landing/shared/floating-cta';
import { GoogleOneTap } from '@/components/auth/google-one-tap';
import { isAppClosed } from '@/lib/app-closed/flag';
import { isCareerDiagnosticEnabled } from '@/lib/career-diagnostic/flag';
import { MAIN_CONTENT_ID, SkipToContent } from '@/components/shared/skip-to-content';

// Server component: below-the-fold sections stay code-split but are rendered
// on the server so crawlers and first paint get the full landing, not a shell.
const LandingHowItWorks = dynamic(() => import('@/components/landing/how-it-works/landing-how-it-works'));
const LandingPricingSection = dynamic(() => import('@/components/landing/pricing/landing-pricing-section'));
const LandingProofSection = dynamic(() => import('@/components/landing/proof/landing-proof-section'));
const LandingFaqSection = dynamic(() => import('@/components/landing/faq/landing-faq-section'));
const LandingCtaSection = dynamic(() => import('@/components/landing/cta/landing-cta-section'));
const Footer = dynamic(() => import('@/components/general/footer'));

type LandingMessages = {
  landing?: { faq?: { items?: unknown }; vsl?: { title?: string; subtitle?: string } };
};

export default async function Home({ params }: { params: Promise<{ locale: string }> }): Promise<React.ReactElement> {
  const { locale } = await params;
  setRequestLocale(locale);
  if (isAppClosed()) return <ClosedHome />;

  // FAQ and video structured data belong on the page where that content is
  // visible (Google's FAQPage requirement), fed from the same localized copy.
  const { landing } = (await getMessages()) as LandingMessages;
  const faqItems = Array.isArray(landing?.faq?.items)
    ? (landing.faq.items as { question: string; answer: string }[])
    : [];
  const vsl = landing?.vsl;

  return (
    <main id={MAIN_CONTENT_ID} tabIndex={-1} className="min-h-screen bg-background outline-none">
      <FaqJsonLd items={faqItems} />
      {vsl?.title && vsl?.subtitle && (
        <VideoJsonLd videoId={VSL_VIDEO_ID} name={vsl.title} description={vsl.subtitle} uploadDate="2026-06-24" />
      )}
      <SkipToContent />
      <LandingNavbar onLanding />
      <HeroCentered />
      <LandingProofSection />
      <LandingHowItWorks />
      <LandingPricingSection />
      <LandingFaqSection />
      <LandingCtaSection showDiagnosticLink={isCareerDiagnosticEnabled()} />
      <Footer />
      <FloatingCta />
      <GoogleOneTap />
    </main>
  );
}
