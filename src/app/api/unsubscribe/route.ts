import { NextRequest, NextResponse } from 'next/server';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { getConvexClient } from '@/lib/convex-client';
import { api } from '../../../../convex/_generated/api';

/** One-click unsubscribe target (RFC 8058 List-Unsubscribe-Post) and form fallback. */
async function handler(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') || (await extractTokenFromBody(req));

  if (!token || token.length > 200) {
    return NextResponse.json({ error: 'Missing token' }, { status: 400 });
  }

  try {
    const result = await getConvexClient().mutation(api.newsletterEditions.validateAndUnsubscribe, { token });
    if (result.success) {
      return NextResponse.json({ success: true });
    }
    return NextResponse.json({ error: result.error, code: result.errorCode }, { status: 400 });
  } catch (error) {
    console.error('unsubscribe failed:', error);
    return NextResponse.json({ error: 'Unsubscribe failed' }, { status: 500 });
  }
}

async function extractTokenFromBody(req: NextRequest): Promise<string | null> {
  try {
    const text = await req.text();
    const params = new URLSearchParams(text);
    return params.get('token');
  } catch {
    return null;
  }
}

export const POST = withRateLimit(handler);
