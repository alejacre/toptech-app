import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/pdf/server-assets', () => ({ PDF_LOGO_PATH: '/logo.png' }));

import { PdfHeader } from '@/lib/pdf/components/pdf-header';

/** Every string rendered anywhere in the react-pdf element tree. */
function texts(node: ReactNode): string[] {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(texts);
  if (node && typeof node === 'object' && 'props' in node) {
    return texts((node as ReactElement<{ children?: ReactNode }>).props.children);
  }
  return [];
}

describe('PdfHeader', () => {
  it('names the resume tool "Mi CV" in the reader’s language, never "Resume Builder"', () => {
    const labels = (['es', 'en', 'fr', 'it'] as const).map((locale) =>
      texts(PdfHeader({ featureKey: 'resume', locale })),
    );
    expect(labels[0]).toContain('MI CV');
    expect(labels[1]).toContain('MY CV');
    expect(labels[2]).toContain('MON CV');
    expect(labels[3]).toContain('IL MIO CV');
    expect(labels.flat().join(' ')).not.toMatch(/RESUME BUILDER/i);
  });

  it('keeps the English tool brands for the other tools', () => {
    expect(texts(PdfHeader({ featureKey: 'cv', locale: 'fr' }))).toContain('CV ROAST');
  });
});
