import { NextRequest, NextResponse } from 'next/server';
import { api } from '../../../../convex/_generated/api';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { createSafePdfFilename, readPdfJsonBody } from '@/lib/pdf/request';
import { renderPdfToBuffer } from '@/lib/pdf/renderer';
import { validatePdfRenderRequest } from '@/lib/pdf/validation';
import { pdfKindOf } from '@/lib/pdf/kinds';
import type { PdfErrorCode } from '@/lib/pdf/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

function errorResponse(errorCode: PdfErrorCode, status: number): NextResponse {
  return NextResponse.json({ success: false, errorCode }, { status });
}

function classifyPdfGenerationError(error: unknown): {
  category: 'asset' | 'font' | 'image' | 'memory' | 'runtime' | 'unknown';
  errorCode: string | null;
  errorName: string;
  stackFrame: string | null;
} {
  const errorName = error instanceof Error ? error.name : typeof error;
  const rawCode =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : null;
  const errorCode = rawCode && /^[A-Z0-9_]{1,64}$/u.test(rawCode) ? rawCode : null;
  const message = error instanceof Error ? error.message : '';
  const category = /ENOENT|no such file|not found/iu.test(message)
    ? ('asset' as const)
    : /font|woff|ttf|glyph/iu.test(message)
      ? ('font' as const)
      : /image|png|jpe?g/iu.test(message)
        ? ('image' as const)
        : /memory|heap|allocation/iu.test(message)
          ? ('memory' as const)
          : /Node specific API|browser build|renderToBuffer/iu.test(message)
            ? ('runtime' as const)
            : ('unknown' as const);
  const rawStackFrame =
    error instanceof Error
      ? error.stack
          ?.split('\n')
          .slice(1)
          .find((frame) => frame.trim())
      : null;
  const stackFrame = rawStackFrame
    ? rawStackFrame
        .replace(process.cwd(), '<cwd>')
        .replace(/[^A-Za-z0-9_./:()[\]<> -]+/gu, '?')
        .trim()
        .slice(0, 240)
    : null;

  return { category, errorCode, errorName, stackFrame };
}

async function handler(request: NextRequest, auth: AuthContext): Promise<Response> {
  let entitlements;
  try {
    entitlements = await auth.convex.query(api.billing.getMyEntitlements, {});
  } catch {
    return errorResponse('entitlementUnavailable', 503);
  }

  if ('blocked' in entitlements && entitlements.blocked) {
    return errorResponse('blocked', 403);
  }

  if (!entitlements.isAuthenticated) {
    return errorResponse('upgradeRequired', 403);
  }

  const body = await readPdfJsonBody(request);
  if (!body.success) {
    return errorResponse(body.errorCode, body.status);
  }

  const validated = validatePdfRenderRequest(body.value);
  if (!validated.success) {
    return errorResponse(validated.reason, 400);
  }

  if (entitlements.planCode === 'free' && !pdfKindOf(validated.data.kind).free) {
    return errorResponse('upgradeRequired', 403);
  }

  let reservation;
  try {
    reservation = await auth.convex.mutation(api.aiUsageReservations.reservePdfRender, {});
  } catch {
    return errorResponse('serviceUnavailable', 503);
  }
  if (reservation.status === 'denied') {
    return errorResponse('renderLimitReached', 429);
  }

  try {
    const buffer = await renderPdfToBuffer(validated.data);
    const filename = createSafePdfFilename(validated.data.filename, validated.data.kind);

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(buffer.byteLength),
      },
    });
  } catch (error) {
    // Never log the renderer message or full stack: both may contain
    // user-provided PDF text. Keep only one sanitized frame for triage.
    console.error('[pdf] generation failed', classifyPdfGenerationError(error));
    return errorResponse('generationFailed', 500);
  } finally {
    try {
      await auth.convex.mutation(api.aiUsageReservations.releasePdfRender, {
        reservationId: reservation.reservationId,
      });
    } catch {
      // The short reservation TTL is the crash/release-failure recovery path.
    }
  }
}

const protectedPost = withRateLimit(withAuth(handler));

function addPdfSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store, max-age=0, must-revalidate');
  headers.set('Pragma', 'no-cache');
  headers.set('Expires', '0');
  headers.set('X-Content-Type-Options', 'nosniff');

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function POST(request: NextRequest): Promise<Response> {
  return addPdfSecurityHeaders(await protectedPost(request));
}
