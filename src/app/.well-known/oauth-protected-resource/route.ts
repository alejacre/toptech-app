import { generateProtectedResourceMetadata, metadataCorsOptionsRequestHandler } from 'mcp-handler';
import { publicOrigin, resourceIdentifier } from '@/lib/oauth/server';
import { SCOPES } from '@/lib/mcp/scopes';

// Node runtime + no caching: metadata is cheap and must reflect env at request time.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// RFC 9728 Protected Resource Metadata for the single MCP server (/api/mcp).
// Points MCP clients at our authorization server (this same origin) and
// advertises every scope the server can grant + bearer-in-header. Scopes are
// derived server-side from the account at consent time, never requested.
export function GET(): Response {
  const origin = publicOrigin();
  const metadata = generateProtectedResourceMetadata({
    authServerUrls: [origin],
    resourceUrl: resourceIdentifier(),
    additionalMetadata: {
      scopes_supported: [...SCOPES],
      bearer_methods_supported: ['header'],
    },
  });
  return Response.json(metadata, {
    headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
  });
}

export const OPTIONS = metadataCorsOptionsRequestHandler();
