import type { NextRequest } from 'next/server';

const ALLOWED_AUTH_ACTIONS = new Set(['signin', 'callback']);
const AUTH_SEGMENT_PATTERN = /^[a-z0-9-]+$/;

type AuthProxyContext = {
  params: Promise<{ path: string[] }>;
};

function getConvexAuthTarget(request: NextRequest, path: string[]): URL | null {
  if (path.length !== 2 || !ALLOWED_AUTH_ACTIONS.has(path[0]) || !AUTH_SEGMENT_PATTERN.test(path[1])) {
    return null;
  }

  const convexSiteUrl = process.env.CONVEX_SITE_URL;
  if (!convexSiteUrl) {
    throw new Error('CONVEX_SITE_URL is not configured');
  }

  const target = new URL(`/api/auth/${path.join('/')}`, convexSiteUrl);
  target.search = request.nextUrl.search;
  return target;
}

async function proxyConvexAuth(request: NextRequest, context: AuthProxyContext): Promise<Response> {
  const { path } = await context.params;

  let target: URL | null;
  try {
    target = getConvexAuthTarget(request, path);
  } catch {
    return new Response('Authentication service is not configured', { status: 503 });
  }

  if (!target) {
    return new Response('Not found', { status: 404 });
  }

  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('content-length');

  const upstreamRequest = new Request(target, {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
    duplex: 'half',
  } as RequestInit & { duplex: 'half' });
  return fetch(upstreamRequest, {
    cache: 'no-store',
    redirect: 'manual',
  });
}

export const GET = proxyConvexAuth;
export const POST = proxyConvexAuth;
