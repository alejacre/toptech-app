import type { ConvexHttpClient } from 'convex/browser';
import { buildPrincipalClient } from '../convex-client';

/** The `user`-scope tools' Convex client (the seam their tests replace). */
export function getConvexUserClient(userId: string): ConvexHttpClient {
  return buildPrincipalClient(userId, 'user');
}
