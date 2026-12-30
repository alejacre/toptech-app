'use client';

import dynamic from 'next/dynamic';
import { useCurrentUser } from '@/hooks/use-current-user';
import { canUseAssistant } from '@/lib/assistant/access';

// Beta-only: the panel (and the zod contract it carries) loads only for users who can open it.
const AssistantPanel = dynamic(() => import('./assistant-panel').then((mod) => mod.AssistantPanel), {
  ssr: false,
});

export function AssistantLauncher() {
  const { user } = useCurrentUser();
  if (!user || !canUseAssistant(user)) return null;
  // Keyed by user: another account in the same tab gets a fresh panel and its own storage.
  return <AssistantPanel key={user._id} userId={user._id} />;
}
