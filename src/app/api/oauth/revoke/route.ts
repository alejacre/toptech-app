import { NextRequest } from 'next/server';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { RATE_LIMITS } from '@/lib/constants/api';
import { callInternalMutation } from '@/lib/oauth/server';
import { sha256Base64url } from '@/lib/oauth/crypto';
import { OAUTH_CORS, oauthPreflight, readOAuthForm } from '@/lib/oauth/http';
import { internal } from '../../../../../convex/_generated/api';

export const runtime = 'nodejs';

// RFC 7009 token revocation. Accepts an access or refresh token and revokes its
// row. Per spec, always returns 200 even for unknown tokens (no info leak).
async function handler(req: NextRequest): Promise<Response> {
  const token = (await readOAuthForm(req))?.token;
  if (token) {
    await callInternalMutation(internal.oauth.revokeToken, { tokenHash: await sha256Base64url(token) });
  }
  return new Response(null, { status: 200, headers: OAUTH_CORS });
}

export const POST = withRateLimit(handler, RATE_LIMITS.oauthRevoke);

export const OPTIONS = oauthPreflight;
