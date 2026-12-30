import { checkFile, LINKEDIN_PDF_RULE, LINKEDIN_SCREENSHOT_RULE, type FileCheck } from '@/lib/utils/upload-rules';
import { loadPdfJs } from './pdfjs';

/** `checkFile` for Brand Boost's two inputs; the page words a refusal itself (`errors.validation.*`). */
export function validateLinkedInPDF(file: File): FileCheck {
  return checkFile(file, LINKEDIN_PDF_RULE);
}

export function validateLinkedInScreenshot(file: File): FileCheck {
  return checkFile(file, LINKEDIN_SCREENSHOT_RULE);
}

export async function parseLinkedInPDF(file: File): Promise<string> {
  if (typeof window === 'undefined') {
    throw new Error('PDF parsing only available in browser');
  }

  const pdfjsLib = await loadPdfJs();

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  try {
    const pdf = await loadingTask.promise;
    const textParts: string[] = [];

    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const text = content.items.map((item) => ('str' in item ? (item as { str: string }).str : '')).join(' ');
      textParts.push(text);
    }

    return textParts.join('\n\n');
  } finally {
    await loadingTask.destroy();
  }
}
