// No imports: the browser intake, the API routes, the MCP tools and Convex
// read the same bounds.

/** Fewer characters than this and a CV's text is not enough to work from (a scan, an empty export). */
export const MIN_CV_TEXT_LENGTH = 100;

/**
 * Error message of a PDF that gave text on some pages and failed on others. A
 * tool must refuse it: the text, or a page image, would be only part of the CV.
 */
export const CV_PAGE_UNREADABLE = 'PDF_PAGE_UNREADABLE';

export function isCvPageUnreadable(error: unknown): boolean {
  return error instanceof Error && error.message === CV_PAGE_UNREADABLE;
}

/** Most CV text a tool takes in one request (`/api/resume/extract`, CV Roast, the MCP tools). */
export const MAX_CV_TEXT_CHARS = 50_000;

/**
 * Most base64 a scanned CV's page image may carry (`/api/resume/extract`, CV
 * Roast): one rendered JPEG page, under Vercel's 4.5 MB request body limit.
 */
export const MAX_CV_IMAGE_BASE64_CHARS = 4_000_000;
