import { AdminDashboard } from '@/components/admin/admin-dashboard';
import { enabledCampaignLinkPaths } from '@/lib/admin/campaign-link-paths';

/**
 * Server shell of the dashboard: reads the launch flags the browser cannot
 * see (the diagnostic flag is server-only), so the campaign link maker offers
 * only the landing pages live here.
 */
export default function AdminDashboardPage() {
  return <AdminDashboard campaignLinkPaths={enabledCampaignLinkPaths()} />;
}
