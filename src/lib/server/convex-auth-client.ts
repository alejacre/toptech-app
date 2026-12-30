import { convexAuthNextjsToken } from '@convex-dev/auth/nextjs/server';
import { ConvexHttpClient } from 'convex/browser';

/**
 * A Convex client acting as the holder of a Convex Auth JWT (the web session
 * cookie, or `Authorization: Bearer` from the native app). Convex verifies the
 * token on every call; nothing is trusted from it here.
 */
export function getBearerConvexClient(token: string): ConvexHttpClient {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!convexUrl) {
    throw new Error('NEXT_PUBLIC_CONVEX_URL environment variable is not set');
  }

  const client = new ConvexHttpClient(convexUrl);
  client.setAuth(token);
  return client;
}

/** A Convex client acting as the user of the web session cookie, or null without one. */
export async function getAuthedConvexClient(): Promise<ConvexHttpClient | null> {
  const token = await convexAuthNextjsToken();
  if (!token) return null;
  return getBearerConvexClient(token);
}
