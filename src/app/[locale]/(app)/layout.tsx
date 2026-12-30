import { AreaMessages } from '@/components/i18n/area-messages';
import { ServerSessionProviders } from '@/components/session/server-session-providers';
import { AuthenticatedShell } from '@/components/shell/authenticated-shell';

/**
 * Everything behind sign-in shows career data (CVs, transcripts, salaries), so
 * session replays mask its text whatever the Clarity project mode is.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="contents ph-mask" data-clarity-mask="true">
      <ServerSessionProviders>
        <AreaMessages>
          <AuthenticatedShell>{children}</AuthenticatedShell>
        </AreaMessages>
      </ServerSessionProviders>
    </div>
  );
}
