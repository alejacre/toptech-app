import { cn } from '@/lib/utils';
import LandingNavbar from './landing-navbar';
import Footer from './footer';
import { MAIN_CONTENT_ID, SkipToContent } from '@/components/shared/skip-to-content';

interface PageLayoutProps {
  children: React.ReactNode;
  className?: string;
  hideNewsletter?: boolean;
  hideFooter?: boolean;
  hideFooterMobile?: boolean;
}

export default function PageLayout({
  children,
  className,
  hideNewsletter = false,
  hideFooter = false,
  hideFooterMobile = false,
}: PageLayoutProps) {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <SkipToContent />
      <LandingNavbar />
      <main
        id={MAIN_CONTENT_ID}
        tabIndex={-1}
        className={cn('flex-1 flex flex-col justify-center min-h-[60vh] outline-none', className)}
      >
        {children}
      </main>
      {!hideFooter && (
        <div className={cn('border-t border-border', hideFooterMobile && 'hidden md:block')}>
          <Footer hideNewsletter={hideNewsletter} />
        </div>
      )}
    </div>
  );
}
