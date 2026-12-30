'use client';

import { Copy, Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { useCopyFeedback } from '@/hooks/use-copy-feedback';

interface CopyButtonProps {
  text: string;
}

export function CopyButton({ text }: CopyButtonProps): React.ReactNode {
  const tAria = useTranslations('common.aria');
  const { copied, copy } = useCopyFeedback<true>();

  function handleCopy(): Promise<boolean> {
    return copy(text, true);
  }

  return (
    <Button variant="ghost" size="icon" onClick={handleCopy} aria-label={tAria('copy')}>
      {copied !== null ? <Check className="size-4 text-success" /> : <Copy className="size-4 text-muted-foreground" />}
    </Button>
  );
}
