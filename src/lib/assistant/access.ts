import { launchFlag } from '@/lib/utils/launch-flag';

/**
 * The assistant beta gate, checked on both sides. Kept apart from the zod
 * contract in ./shared so the shell can gate the lazy panel without loading it.
 */
function isAssistantEnabled(): boolean {
  return launchFlag(process.env.NEXT_PUBLIC_ASSISTANT_ENABLED);
}

/** The env flag AND an admin/tester account. */
export function canUseAssistant(user: { isAdmin?: boolean; isTester?: boolean } | null | undefined): boolean {
  return isAssistantEnabled() && !!user && (user.isAdmin === true || user.isTester === true);
}
