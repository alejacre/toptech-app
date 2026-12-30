import { publicOrigin } from '@/lib/oauth/server';
import { SCOPES } from '@/lib/mcp/scopes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// RFC 8414 Authorization Server Metadata. Advertises the endpoints and the
// OAuth 2.1 subset we implement (authorization_code + refresh_token, PKCE S256,
// public + client_secret_post clients, dynamic registration).
export function GET(): Response {
  const origin = publicOrigin();
  const metadata = {
    issuer: origin,
    authorization_endpoint: `${origin}/api/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
    scopes_supported: [...SCOPES],
  };
  return Response.json(metadata, {
    headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
  });
}
