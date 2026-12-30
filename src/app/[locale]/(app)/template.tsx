import { ViewTransition } from 'react';
import { APP_NAV_TYPE } from '@/components/shell/utils';

const ENTER = { [APP_NAV_TYPE]: 'app-page-enter', default: 'none' };
const EXIT = { [APP_NAV_TYPE]: 'app-page-exit', default: 'none' };

/**
 * A template remounts on every navigation between app routes (the shell layout
 * does not), so this boundary enters and exits with the page. Navigations from
 * the app chrome (tagged with APP_NAV_TRANSITION) fade the old page out
 * and the new one in with a short rise (`app-page-*` in globals.css); everything
 * else, including browser back/forward and in-page updates, stays instant.
 */
export default function AppTemplate({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition enter={ENTER} exit={EXIT} default="none">
      {children}
    </ViewTransition>
  );
}
