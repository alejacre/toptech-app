import { describe, expect, it } from 'vitest';
import { PdfCard } from '@/lib/pdf/components/pdf-card';

describe('PdfCard', () => {
  // react-pdf treats an explicit `wrap={undefined}` as false, so long cards
  // would be clipped at the page end instead of flowing onto the next page.
  it('lets content wrap across pages unless the caller opts out', () => {
    expect(PdfCard({ children: null }).props.wrap).toBe(true);
    expect(PdfCard({ wrap: false, children: null }).props.wrap).toBe(false);
  });
});
