import { NextResponse } from 'next/server';
import { ConvexError } from 'convex/values';
import { aiRefusalCode, aiRefusalMessage } from '@/lib/ai/refusal-copy';

/** The `code` of a `ConvexError` thrown with object data, as a string. */
export function convexErrorCode(error: unknown): string | undefined {
  if (error instanceof ConvexError && typeof error.data === 'object' && error.data && 'code' in error.data) {
    return String((error.data as { code: unknown }).code);
  }
  return undefined;
}

/**
 * Create a standardized error response for validation failures
 */
export function createValidationErrorResponse(
  errorMessage: string | undefined,
  defaultMessage = 'Datos inválidos',
): NextResponse {
  return NextResponse.json({ success: false, error: errorMessage || defaultMessage }, { status: 400 });
}

/**
 * Create a standardized error response for server errors
 */
export function createServerErrorResponse(
  error: unknown,
  defaultMessage = 'Error al procesar la solicitud',
  locale?: string,
): NextResponse {
  // An AI refusal from Convex (failed-attempt cap, usage ceiling) is not a server
  // fault: say why, in the user's language, with its code.
  const refusal = aiRefusalCode(error);
  if (refusal) {
    return NextResponse.json(
      { success: false, code: refusal, error: aiRefusalMessage(refusal, locale) },
      { status: 429 },
    );
  }
  const errorDetail = error instanceof Error ? error.message : String(error);
  console.error('API route error:', errorDetail, error);
  const isDev = process.env.NODE_ENV !== 'production';
  return NextResponse.json(
    { success: false, error: defaultMessage, ...(isDev && { debug: errorDetail }) },
    { status: 500 },
  );
}
