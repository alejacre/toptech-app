import { NextResponse } from 'next/server';
import type { AuthContext } from '@/lib/api/with-auth';
import { api } from '../../../convex/_generated/api';
import { canUseAssistant } from './access';

/**
 * The beta gate shared by both assistant routes: the env flag plus an admin or
 * tester account, re-checked server-side whatever the client shows. Returns the
 * user id, or the response to send.
 */
export async function requireAssistantUser(auth: AuthContext): Promise<{ userId: string } | { response: Response }> {
  const user = await auth.convex.query(api.users.currentUser, {});
  if (!canUseAssistant(user)) {
    return { response: NextResponse.json({ success: false, error: 'Not available' }, { status: 404 }) };
  }
  return { userId: user!._id };
}
