import type { ReactNode } from 'react';
import { getMessages } from 'next-intl/server';
import { areaClientMessages } from '@/i18n/client-messages';
import { AreaMessagesProvider } from './area-messages-provider';

/** Server half: reads this locale's catalogue and sends the area's namespaces only. */
export async function AreaMessages({ children }: { children: ReactNode }) {
  const messages = await getMessages();
  return <AreaMessagesProvider messages={areaClientMessages(messages)}>{children}</AreaMessagesProvider>;
}
