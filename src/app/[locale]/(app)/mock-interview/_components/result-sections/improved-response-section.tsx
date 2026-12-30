'use client';

import { Copy, Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { useCopyFeedback } from '@/hooks/use-copy-feedback';
import { ResultSectionHeader } from './result-section-header';

interface ImprovedResponseSectionProps {
  improvedResponse: string;
}

export function ImprovedResponseSection({ improvedResponse }: ImprovedResponseSectionProps) {
  const t = useTranslations('tools.mockInterview.results');
  const { copied, copy } = useCopyFeedback<true>();

  const handleCopy = () => copy(improvedResponse, true);

  return (
    <div className="space-y-4">
      <ResultSectionHeader title={t('improvedResponseTitle')}>
        <Button onClick={handleCopy} variant="outline" size="sm" className="gap-2">
          {copied !== null ? (
            <>
              <Check className="size-4" />
              {t('copied')}
            </>
          ) : (
            <>
              <Copy className="size-4" />
              {t('copyButton')}
            </>
          )}
        </Button>
      </ResultSectionHeader>

      <p className="whitespace-pre-wrap break-words leading-relaxed text-foreground">{improvedResponse}</p>
    </div>
  );
}
