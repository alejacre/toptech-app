'use client';

import { AlertTriangle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { ConsentCheckbox } from '@/components/shared/consent-checkbox';

interface ToolLaunchConsentProps {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Namespace holding the `consent.*` copy; CV Roast has its own wording. */
  consentNamespace?: 'tools.common' | 'tools.cvRoast';
}

/** Confidentiality warning plus the GDPR consent shown before running a tool. */
export function ToolLaunchConsent({
  id,
  checked,
  onChange,
  consentNamespace = 'tools.common',
}: ToolLaunchConsentProps): React.ReactNode {
  const tToolsCommon = useTranslations('tools.common');
  const tConsent = useTranslations(consentNamespace);

  return (
    <>
      <div className="bg-warning/10 rounded-lg p-3 sm:p-4 flex gap-3">
        <AlertTriangle className="size-4 text-warning shrink-0 mt-0.5" />
        <p className="text-xs text-muted-foreground leading-relaxed">
          <strong className="text-foreground">{tToolsCommon('warnings.title')}</strong>{' '}
          {tToolsCommon('warnings.confidential')}
        </p>
      </div>

      <ConsentCheckbox id={id} checked={checked} onChange={onChange}>
        {tConsent('consent.text')}{' '}
        <Link href="/privacy" target="_blank" className="text-accent-link underline underline-offset-2">
          {tConsent('consent.privacyLink')}
        </Link>
        . {tConsent('consent.understand')} {tConsent('consent.rights')}{' '}
        <a href="mailto:admin@toptech.es" className="text-accent-link underline underline-offset-2">
          admin@toptech.es
        </a>
      </ConsentCheckbox>
    </>
  );
}
