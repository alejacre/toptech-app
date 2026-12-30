export type AdminUiParityEntry = {
  route: string;
  capability: string;
  tool: string;
};

/**
 * Canonical contract between the operational admin UI and the admin MCP.
 *
 * The matrix maps user-visible capabilities rather than React controls. One MCP
 * tool may cover both a single-row action and its bulk UI equivalent.
 */
export const ADMIN_UI_PARITY: readonly AdminUiParityEntry[] = [
  { route: '/admin', capability: 'Read dashboard metrics', tool: 'stats_dashboard' },
  { route: '/admin', capability: 'Read pending work per section (menu badges)', tool: 'stats_pending_work' },
  { route: '/admin', capability: 'Read analytics trends', tool: 'stats_analytics' },
  { route: '/admin', capability: 'Read feature funnel', tool: 'stats_funnel' },
  { route: '/admin', capability: 'Read signups by campaign', tool: 'stats_acquisition' },
  { route: '/admin', capability: 'Build a campaign link', tool: 'create_campaign_link' },
  { route: '/admin', capability: 'Read feedback metrics', tool: 'stats_feedback' },
  { route: '/admin', capability: 'Read ASR operations metrics', tool: 'stats_asr' },
  { route: '/admin', capability: 'Read ASR evaluation results', tool: 'asr_eval_results' },
  { route: '/admin', capability: 'Run the ASR evaluation', tool: 'asr_eval_run' },

  { route: '/admin/users', capability: 'List and filter users', tool: 'users_list' },
  { route: '/admin/users', capability: 'Search every user by email', tool: 'users_search' },
  { route: '/admin/users', capability: 'Inspect billing details', tool: 'users_billing_diagnostics' },
  { route: '/admin/users', capability: 'Block or unblock a user', tool: 'users_set_blocked' },
  { route: '/admin/users', capability: 'Update feature limits', tool: 'users_update_limits' },
  { route: '/admin/users', capability: 'Grant or revoke admin', tool: 'users_set_admin' },
  { route: '/admin/users', capability: 'Grant or revoke tester', tool: 'users_set_tester' },
  { route: '/admin/users', capability: 'Whitelist a VIP email', tool: 'users_whitelist_email' },
  { route: '/admin/users', capability: 'Manage newsletter membership', tool: 'newsletter_update_subscribers' },
  { route: '/admin/users', capability: 'Export selected student progress', tool: 'users_progress_report' },
  { route: '/admin/users', capability: 'Cancel in the refund window', tool: 'billing_cancel_with_refund' },
  {
    route: '/admin/users',
    capability: 'Read withdrawal requests and refund quotes',
    tool: 'withdrawals_list_for_user',
  },
  { route: '/admin/users', capability: 'Reject a withdrawal request', tool: 'withdrawals_reject' },

  { route: '/admin/newsletter', capability: 'Read subscriber metrics', tool: 'stats_newsletter' },
  { route: '/admin/newsletter', capability: 'Read edition metrics', tool: 'stats_newsletter_editions' },
  { route: '/admin/newsletter', capability: 'List subscribers', tool: 'newsletter_list_subscribers' },
  { route: '/admin/newsletter', capability: 'List editions', tool: 'newsletter_list_editions' },
  { route: '/admin/newsletter', capability: 'Read an edition', tool: 'newsletter_get_edition' },
  {
    route: '/admin/newsletter/editor',
    capability: 'Read the next edition number',
    tool: 'newsletter_get_next_edition_number',
  },
  { route: '/admin/newsletter/editor', capability: 'Create an edition', tool: 'newsletter_create_edition' },
  { route: '/admin/newsletter/editor/[id]', capability: 'Update an edition', tool: 'newsletter_update_edition' },
  { route: '/admin/newsletter', capability: 'Delete an edition', tool: 'newsletter_delete_edition' },
  { route: '/admin/newsletter', capability: 'Schedule an edition', tool: 'newsletter_schedule' },
  { route: '/admin/newsletter', capability: 'Send an edition now', tool: 'newsletter_send_now' },
  {
    route: '/admin/newsletter/editor',
    capability: 'Preview an audience (recipients per segment)',
    tool: 'newsletter_preview_audience',
  },
  { route: '/admin/newsletter', capability: 'Send an admin test', tool: 'newsletter_send_test' },
  { route: '/admin/newsletter', capability: 'Duplicate an edition', tool: 'newsletter_duplicate_draft' },
  {
    route: '/admin/newsletter/editor/[id]',
    capability: 'Preview a plain edition as sent',
    tool: 'newsletter_preview_edition',
  },
  {
    route: '/admin/newsletter/editor/[id]',
    capability: 'Count a campaign audience per filter',
    tool: 'newsletter_preview_campaign_audience',
  },
  { route: '/admin/newsletter/editor/[id]', capability: 'Send a test to one address', tool: 'newsletter_send_test_to' },
  { route: '/admin/newsletter/editor/[id]', capability: 'Read edition engagement', tool: 'newsletter_edition_stats' },
  { route: '/admin/newsletter', capability: 'List admin recipients', tool: 'users_list_admins' },
  { route: '/admin/newsletter', capability: 'Manage admin recipients', tool: 'users_set_admin' },

  { route: '/admin/resources', capability: 'List resources', tool: 'resources_list' },
  { route: '/admin/resources', capability: 'Issue a file upload URL', tool: 'resources_get_upload_url' },
  { route: '/admin/resources', capability: 'Create a resource', tool: 'resources_create' },
  { route: '/admin/resources', capability: 'Replace a resource file', tool: 'resources_replace_file' },
  { route: '/admin/resources', capability: 'Delete a resource', tool: 'resources_delete' },
  { route: '/admin/resources', capability: 'Set a download counter', tool: 'resources_set_downloads' },
  { route: '/admin/resources', capability: 'Toggle public visibility', tool: 'resources_toggle_visibility' },

  { route: '/admin/reports', capability: 'List feedback', tool: 'feedback_list' },
  { route: '/admin/reports', capability: 'Update feedback status', tool: 'feedback_update_status' },
  { route: '/admin/reports', capability: 'Delete feedback', tool: 'feedback_delete' },
  { route: '/admin/reports/errors', capability: 'List error logs', tool: 'errors_list' },
  { route: '/admin/reports/errors', capability: 'Update error status', tool: 'errors_update_status' },
  { route: '/admin/reports/errors', capability: 'Delete an error log', tool: 'errors_delete' },

  { route: '/admin/enterprise', capability: 'List enterprise leads', tool: 'leads_list' },
  { route: '/admin/enterprise', capability: 'Update lead status', tool: 'leads_update_status' },
  { route: '/admin/enterprise', capability: 'Delete a lead', tool: 'leads_delete' },

  { route: '/admin/leads', capability: 'List career diagnostic leads', tool: 'diagnostic_leads_list' },
  { route: '/admin/leads', capability: 'Update lead status and notes', tool: 'diagnostic_leads_update' },
  { route: '/admin/leads', capability: 'Erase all answers for an email', tool: 'diagnostic_leads_delete' },
  { route: '/admin/leads', capability: 'Read the funnel by source', tool: 'diagnostic_funnel' },

  { route: '/admin/organizations', capability: 'List organizations', tool: 'organizations_list' },
  { route: '/admin/organizations', capability: 'Create an organization', tool: 'organizations_create' },

  { route: '/admin/staff', capability: 'List testimonials', tool: 'staff_list' },
  { route: '/admin/staff', capability: 'Create a testimonial', tool: 'staff_create' },
  { route: '/admin/staff', capability: 'Update or toggle a testimonial', tool: 'staff_update' },
  { route: '/admin/staff', capability: 'Delete a testimonial', tool: 'staff_delete' },

  { route: '/admin/licenses', capability: 'List timed licences', tool: 'licenses_list' },
  { route: '/admin/licenses', capability: 'Create a timed licence', tool: 'licenses_create' },
  { route: '/admin/licenses', capability: 'Cancel a timed licence', tool: 'licenses_revoke' },
] as const;

export const ADMIN_UI_PARITY_TOOL_NAMES = new Set(ADMIN_UI_PARITY.map(({ tool }) => tool));

/**
 * Admin tools with no admin page. The settings page went away with coaching
 * (24/11/2026): its only fields were Laura's booking and call links, and the
 * remaining runtime settings were never editable there.
 */
export const ADMIN_MCP_ONLY_TOOLS = [
  'settings_get_all',
  'settings_set',
  'settings_set_many',
  'settings_reset',
] as const;
